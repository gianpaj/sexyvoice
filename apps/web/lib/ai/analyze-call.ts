import { xai } from '@ai-sdk/xai';
import { generateObject } from 'ai';
import { z } from 'zod';

// `Json` is a global ambient type from lib/supabase/types.d.ts.
//
// This module is shared with the operational scripts in `scripts/` (imported
// via Node's native type stripping), so it must only import npm packages and
// use explicit `.ts` extensions for any relative imports.

// Only calls at least this long are worth analysing; shared by the webhook,
// the batch drain job and the scripts so every path agrees on what counts as
// analysable.
export const MIN_ANALYSIS_CALL_DURATION_SECONDS = 120;
export const NO_TRANSCRIPT_MESSAGES = 'No messages in transcript';

// xAI flagship; supports structured outputs (generateObject). Override via env.
const DEFAULT_MODEL = 'grok-4.3';
const MAX_CONVERSATION_CHARS = 4000;

const ASSISTANT_ONLY_NOTE =
  'No user transcription detected; analysis based on assistant transcript only.';

export const CALL_ANALYSIS_SYSTEM_PROMPT =
  'You analyse transcripts of AI voice calls between a user and an AI voice ' +
  'agent. Produce an accurate, structured analysis. Do not invent details ' +
  'not present in the transcript. When user transcription is missing, infer ' +
  'from context and mention it in notable_patterns.';

export function getAnalysisModelId(): string {
  return process.env.XAI_SUMMARY_MODEL || DEFAULT_MODEL;
}

// LLM-facing schema. `toAnalysisRow` maps the keys onto the
// call_session_analysis columns. The batch path embeds the derived JSON Schema
// in the prompt and validates responses against this same schema.
export const callAnalysisSchema = z.object({
  language: z
    .string()
    .describe(
      'ISO 639-1 two-letter code of the primary language used by the USER when ' +
        'user messages are available; otherwise infer from the overall context',
    ),
  topic_category: z.enum([
    'roleplay_intimate',
    'roleplay_fantasy',
    'casual_chat',
    'emotional_support',
    'asmr_relaxation',
    'fetish_content',
    'other',
  ]),
  topic_subcategory: z
    .string()
    .describe(
      "More specific topic (e.g. 'daddy_dom', 'girlfriend_experience', 'meditation')",
    ),
  user_engagement_level: z.enum(['high', 'medium', 'low', 'minimal']),
  conversation_quality: z.enum(['flowing', 'choppy', 'one_sided', 'dying']),
  where_conversation_died: z
    .string()
    .nullable()
    .describe(
      'What caused disengagement, or null if the conversation flowed well',
    ),
  user_sentiment: z.enum([
    'satisfied',
    'frustrated',
    'bored',
    'engaged',
    'confused',
  ]),
  key_user_requests: z
    .array(z.string())
    .describe('Main things the user asked for or wanted'),
  ai_compliance_issues: z
    .string()
    .nullable()
    .describe(
      'Any issues with AI responses (too loud, wrong tone, etc.) or null',
    ),
  notable_patterns: z
    .string()
    .nullable()
    .describe(
      'Notable patterns or insights, including missing user transcription',
    ),
});

export type CallAnalysis = z.infer<typeof callAnalysisSchema>;

export interface CallSessionForAnalysis {
  duration_seconds?: number | null;
  end_reason?: string | null;
  id: string;
  started_at?: string | null;
  transcript: Json | null;
  user_id?: string | null;
}

export interface ConversationMessage {
  content: string;
  role: 'user' | 'assistant';
  timestamp: string | null;
}

interface TranscriptTurn {
  content?: unknown;
  created_at?: unknown;
  role?: unknown;
  text?: unknown;
  time?: unknown;
  timestamp?: unknown;
  transcript?: unknown;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Strip NUL bytes (Postgres rejects them in text/jsonb) and trim. */
function cleanContent(value: string): string {
  return value.replaceAll('\u0000', '').trim();
}

function pickTimestamp(turn: TranscriptTurn): string | null {
  const ts = turn.timestamp ?? turn.created_at ?? turn.time;
  return typeof ts === 'string' ? ts : null;
}

const transcriptTimestamp = z.iso.datetime({ offset: true });

function userTurnKey({ content, role, timestamp }: ConversationMessage) {
  return role === 'user' && transcriptTimestamp.safeParse(timestamp).success
    ? JSON.stringify([timestamp, content])
    : null;
}

/**
 * Normalize and sort one call's transcript. Accept a bare array or an object
 * with `messages`, `user_transcriptions`, or both.
 */
export function extractMessages(
  transcript: Json | null,
): ConversationMessage[] {
  if (!transcript) {
    return [];
  }

  const root = transcript as {
    messages?: unknown;
    user_transcriptions?: unknown;
  };

  let messageTurns: TranscriptTurn[] = [];
  if (Array.isArray(transcript)) {
    messageTurns = transcript as TranscriptTurn[];
  } else if (Array.isArray(root.messages)) {
    messageTurns = root.messages as TranscriptTurn[];
  }

  const userTurns: TranscriptTurn[] = Array.isArray(root.user_transcriptions)
    ? (root.user_transcriptions as TranscriptTurn[])
    : [];

  const messages = messageTurns
    .filter(
      (turn): turn is TranscriptTurn => !!turn && typeof turn === 'object',
    )
    .map((turn) => ({
      content: cleanContent(asString(turn.content) || asString(turn.text)),
      role: (asString(turn.role) || 'assistant') as 'user' | 'assistant',
      timestamp: pickTimestamp(turn),
    }))
    .filter((msg) => msg.content);

  const normalizedUser = userTurns
    .filter(
      (turn): turn is TranscriptTurn => !!turn && typeof turn === 'object',
    )
    .map((turn) => ({
      content: cleanContent(
        asString(turn.content) ||
          asString(turn.text) ||
          asString(turn.transcript),
      ),
      role: 'user' as const,
      timestamp: pickTimestamp(turn),
    }))
    .filter((msg) => msg.content);

  // The worker writes the same text and full timestamp to both arrays.
  // https://github.com/gianpaj/sexycall/blob/5fc2a1ee3dc740c1668dee57c0dfd0b8cd389abd/src/transcript_collector.py#L103-L129
  const userMessageCounts = new Map<string, number>();
  for (const message of messages) {
    const key = userTurnKey(message);
    if (key !== null) {
      userMessageCounts.set(key, (userMessageCounts.get(key) ?? 0) + 1);
    }
  }

  for (const message of normalizedUser) {
    const key = userTurnKey(message);
    const count = key === null ? 0 : (userMessageCounts.get(key) ?? 0);
    if (key !== null && count > 0) {
      userMessageCounts.set(key, count - 1);
    } else {
      messages.push(message);
    }
  }

  return messages.sort((a, b) => toEpoch(a.timestamp) - toEpoch(b.timestamp));
}

/** Parse a timestamp to epoch ms; missing/invalid values sort first (0). */
function toEpoch(timestamp: string | null): number {
  if (!timestamp) {
    return 0;
  }
  const parsed = Date.parse(timestamp);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Condense the conversation into a USER:/AI: transcript for the LLM prompt. */
export function buildConversationSummary(
  messages: ConversationMessage[],
  maxLength = MAX_CONVERSATION_CHARS,
): string {
  let summary = '';
  for (const msg of messages) {
    const prefix = msg.role === 'user' ? 'USER: ' : 'AI: ';
    const line = `${prefix}${msg.content}\n`;
    if (summary.length + line.length > maxLength) {
      summary += '\n[... conversation truncated ...]';
      break;
    }
    summary += line;
  }
  return summary;
}

export interface CallAnalysisPrompt {
  /** Set when the transcript has no user turns; appended to notable_patterns. */
  assistantOnlyNote: string | null;
  messageCount: number;
  prompt: string;
  userMessageCount: number;
}

/**
 * Build the user prompt for a session, or null when the transcript yields no
 * messages. Shared by the realtime (`generateObject`) and Batch API paths so
 * both engines see the same conversation and context.
 */
export function buildCallAnalysisPrompt(
  session: CallSessionForAnalysis,
): CallAnalysisPrompt | null {
  const messages = extractMessages(session.transcript);
  if (messages.length === 0) {
    return null;
  }

  const conversationSummary = buildConversationSummary(messages);
  const userMessageCount = messages.filter((m) => m.role === 'user').length;
  const assistantOnlyNote = userMessageCount === 0 ? ASSISTANT_ONLY_NOTE : null;

  const prompt = `Analyze this AI voice call conversation.

CONVERSATION:
${conversationSummary}

CONTEXT:
- Call duration: ${session.duration_seconds ?? 'unknown'} seconds
- End reason: ${session.end_reason || 'unknown'}
- Total messages: ${messages.length}
${assistantOnlyNote ? `- Note: ${assistantOnlyNote}` : ''}`;

  return {
    assistantOnlyNote,
    messageCount: messages.length,
    prompt,
    userMessageCount,
  };
}

/**
 * Append the assistant-only note to `notable_patterns` so downstream readers
 * know the user side of the call was never transcribed.
 */
export function finalizeCallAnalysis(
  analysis: CallAnalysis,
  assistantOnlyNote: string | null,
): CallAnalysis {
  if (!assistantOnlyNote) {
    return analysis;
  }
  return {
    ...analysis,
    notable_patterns: analysis.notable_patterns
      ? `${analysis.notable_patterns} ${assistantOnlyNote}`
      : assistantOnlyNote,
  };
}

/**
 * Parse a raw model response (plain JSON, optionally wrapped in a Markdown
 * code fence) and validate it against `callAnalysisSchema`. Throws on invalid
 * JSON or a schema mismatch so callers never persist a partial row.
 */
export function parseCallAnalysisResponse(responseText: string): CallAnalysis {
  let cleaned = responseText.trim();
  if (cleaned.startsWith('```json')) {
    cleaned = cleaned.slice(7);
  } else if (cleaned.startsWith('```')) {
    cleaned = cleaned.slice(3);
  }
  if (cleaned.endsWith('```')) {
    cleaned = cleaned.slice(0, -3);
  }

  const parsed = JSON.parse(cleaned.trim());
  const result = callAnalysisSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `Analysis response failed schema validation: ${result.error.message}`,
    );
  }
  return result.data;
}

/**
 * Analyse a call transcript with Grok synchronously and return the structured
 * analysis. Used by the `CALL_ANALYSIS_REALTIME` webhook bypass and the
 * scripts' `--realtime` flag; the default engine is the xAI Batch API (see
 * call-analysis-batch.ts). Throws if the transcript yields no messages or the
 * model fails.
 */
export async function analyzeTranscript(
  session: CallSessionForAnalysis,
): Promise<CallAnalysis> {
  const input = buildCallAnalysisPrompt(session);
  if (!input) {
    throw new Error(NO_TRANSCRIPT_MESSAGES);
  }

  const { object } = await generateObject({
    // Disable AI-SDK telemetry for this call: the prompt embeds the verbatim
    // (intimate/adult) transcript, and the global Sentry vercelAIIntegration is
    // configured with recordInputs/recordOutputs = true. Emitting no telemetry
    // span here guarantees the conversation is never shipped to Sentry.
    experimental_telemetry: {
      isEnabled: false,
      recordInputs: false,
      recordOutputs: false,
    },
    model: xai(getAnalysisModelId()),
    prompt: input.prompt,
    schema: callAnalysisSchema,
    system: CALL_ANALYSIS_SYSTEM_PROMPT,
  });

  return finalizeCallAnalysis(object, input.assistantOnlyNote);
}

/** Map the LLM analysis onto a call_session_analysis insert row. */
export function toAnalysisRow(
  session: CallSessionForAnalysis,
  analysis: CallAnalysis,
) {
  return {
    ai_issues: analysis.ai_compliance_issues,
    analyzed_at: new Date().toISOString(),
    conversation_quality: analysis.conversation_quality,
    duration_seconds: session.duration_seconds ?? null,
    end_reason: session.end_reason ?? null,
    engagement_level: analysis.user_engagement_level,
    error: null,
    key_requests: analysis.key_user_requests,
    language: analysis.language,
    notable_patterns: analysis.notable_patterns,
    session_id: session.id,
    started_at: session.started_at ?? null,
    topic_category: analysis.topic_category,
    topic_subcategory: analysis.topic_subcategory,
    user_id: session.user_id ?? null,
    user_sentiment: analysis.user_sentiment,
    where_died: analysis.where_conversation_died,
  };
}
