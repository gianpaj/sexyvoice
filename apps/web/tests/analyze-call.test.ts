import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  analyzeTranscript,
  buildCallAnalysisPrompt,
  buildConversationSummary,
  callAnalysisSchema,
  extractMessages,
  parseCallAnalysisResponse,
  toAnalysisRow,
} from '@/lib/ai/analyze-call';

const generateObjectMock = vi.fn();

vi.mock('ai', () => ({
  generateObject: (...args: unknown[]) => generateObjectMock(...args),
}));

vi.mock('@ai-sdk/xai', () => ({
  xai: (modelId: string) => ({ modelId }),
}));

describe('callAnalysisSchema', () => {
  it('defines the complete analysis field set', () => {
    expect(Object.keys(callAnalysisSchema.shape).toSorted()).toEqual([
      'ai_compliance_issues',
      'conversation_quality',
      'key_user_requests',
      'language',
      'notable_patterns',
      'topic_category',
      'topic_subcategory',
      'user_engagement_level',
      'user_sentiment',
      'where_conversation_died',
    ]);
  });
});

describe('extractMessages()', () => {
  it('returns an empty array for null/empty transcripts', () => {
    expect(extractMessages(null)).toEqual([]);
    expect(extractMessages([])).toEqual([]);
  });

  it('handles a bare array of { role, content }', () => {
    const messages = extractMessages([
      { content: 'hi', role: 'assistant', timestamp: '2026-01-01T00:00:01Z' },
      { content: 'hello', role: 'user', timestamp: '2026-01-01T00:00:00Z' },
    ]);
    // sorted chronologically
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(messages[0].content).toBe('hello');
  });

  it('merges { messages } and { user_transcriptions } shapes', () => {
    const messages = extractMessages({
      messages: [
        {
          role: 'assistant',
          text: 'welcome',
          timestamp: '2026-01-01T00:00:02Z',
        },
      ],
      user_transcriptions: [
        { timestamp: '2026-01-01T00:00:01Z', transcript: 'I need help' },
      ],
    } as never);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({ content: 'I need help', role: 'user' });
    expect(messages[1]).toMatchObject({
      content: 'welcome',
      role: 'assistant',
    });
  });

  it('keeps unmatched turns and only matches user copies across arrays', () => {
    const timestamp = '2026-01-01T00:00:01.123456+00:00';
    const messages = extractMessages({
      messages: [
        { content: 'Ready', role: 'assistant', timestamp },
        { content: 'Ready', role: 'user', timestamp },
      ],
      user_transcriptions: [
        { created_at: timestamp, transcript: 'Ready' },
        { created_at: timestamp, transcript: 'Ready' },
        { time: timestamp, transcript: 'Continue' },
      ],
    });

    expect(messages.map((message) => message.role)).toEqual([
      'assistant',
      'user',
      'user',
      'user',
    ]);
    expect(messages.at(-1)?.content === 'Continue').toBe(true);
  });

  it('keeps same-text turns at distinct timestamps in the same millisecond', () => {
    const first = '2026-01-01T00:00:01.123456+00:00';
    const second = '2026-01-01T00:00:01.123789+00:00';
    const messages = extractMessages({
      messages: [{ content: 'Ready', role: 'user', timestamp: first }],
      user_transcriptions: [{ timestamp: second, transcript: 'Ready' }],
    });

    expect(messages.map((message) => message.timestamp)).toEqual([
      first,
      second,
    ]);
  });

  it.each([null, 'invalid', '2026-02-30T00:00:00Z'])(
    'keeps turns with timestamp %s',
    (timestamp) => {
      const messages = extractMessages({
        messages: [{ content: 'Ready', role: 'user', timestamp }],
        user_transcriptions: [{ timestamp, transcript: 'Ready' }],
      });

      expect(messages.length).toBe(2);
    },
  );

  it('drops empty content', () => {
    const messages = extractMessages([
      { role: 'user' },
      { content: 'ok', role: 'assistant' },
    ]);
    expect(messages).toHaveLength(1);
    expect(messages[0].content).toBe('ok');
  });

  it('strips NUL bytes that Postgres would reject', () => {
    const messages = extractMessages([
      { content: 'he\u0000llo ', role: 'assistant' },
    ]);
    expect(messages[0].content).toBe('hello');
  });
});

describe('buildCallAnalysisPrompt()', () => {
  it('returns null for an empty transcript', () => {
    expect(buildCallAnalysisPrompt({ id: 's1', transcript: null })).toBeNull();
  });

  it('includes each typed and spoken turn once in chronological order', () => {
    const spoken = '2026-01-01T00:00:15.012345+00:00';
    const typed = '2026-01-01T00:01:03.123456+00:00';
    const repeated = '2026-01-01T00:01:03.123789+00:00';
    const reply = '2026-01-01T00:00:18.000001+00:00';
    const input = buildCallAnalysisPrompt({
      duration_seconds: 150,
      id: 'mixed-call',
      transcript: {
        messages: [
          { content: 'Ready', role: 'user', timestamp: typed },
          { content: 'Begin', role: 'user', timestamp: spoken },
          { content: 'Go ahead', role: 'assistant', timestamp: reply },
          { content: 'Ready', role: 'user', timestamp: repeated },
        ],
        user_transcriptions: [
          {
            is_final: true,
            language: 'en',
            timestamp: repeated,
            transcript: 'Ready',
          },
          {
            is_final: true,
            language: 'en',
            timestamp: spoken,
            transcript: 'Begin',
          },
          {
            is_final: true,
            language: 'en',
            timestamp: typed,
            transcript: 'Ready',
          },
        ],
      },
    });

    expect(input?.messageCount).toBe(4);
    expect(input?.userMessageCount).toBe(3);
    expect(input?.assistantOnlyNote).toBeNull();
    expect(
      input?.prompt.includes(
        'USER: Begin\nAI: Go ahead\nUSER: Ready\nUSER: Ready\n',
      ),
    ).toBe(true);
  });

  it('embeds the conversation, context and assistant-only note', () => {
    const input = buildCallAnalysisPrompt({
      duration_seconds: 150,
      end_reason: 'timeout',
      id: 's1',
      transcript: [{ content: 'hello', role: 'assistant' }],
    });
    expect(input).toMatchObject({ messageCount: 1, userMessageCount: 0 });
    expect(input?.assistantOnlyNote).toMatch(/No user transcription/);
    expect(input?.prompt).toContain('AI: hello');
    expect(input?.prompt).toContain('Call duration: 150 seconds');
    expect(input?.prompt).toContain('End reason: timeout');
    expect(input?.prompt).toContain('- Note: No user transcription');
  });
});

describe('parseCallAnalysisResponse()', () => {
  const valid = {
    ai_compliance_issues: null,
    conversation_quality: 'flowing',
    key_user_requests: [],
    language: 'en',
    notable_patterns: null,
    topic_category: 'casual_chat',
    topic_subcategory: 'smalltalk',
    user_engagement_level: 'medium',
    user_sentiment: 'engaged',
    where_conversation_died: null,
  };

  it('accepts plain and fenced JSON', () => {
    expect(parseCallAnalysisResponse(JSON.stringify(valid))).toEqual(valid);
    expect(
      parseCallAnalysisResponse(`\`\`\`json\n${JSON.stringify(valid)}\n\`\`\``),
    ).toEqual(valid);
  });

  it('rejects invalid JSON and schema mismatches', () => {
    expect(() => parseCallAnalysisResponse('nope')).toThrow();
    expect(() =>
      parseCallAnalysisResponse(
        JSON.stringify({ ...valid, topic_category: 'unknown' }),
      ),
    ).toThrow(/schema validation/);
  });
});

describe('buildConversationSummary()', () => {
  it('formats USER:/AI: lines and truncates', () => {
    const summary = buildConversationSummary([
      { content: 'hi', role: 'user', timestamp: null },
      { content: 'hello', role: 'assistant', timestamp: null },
    ]);
    expect(summary).toBe('USER: hi\nAI: hello\n');

    const truncated = buildConversationSummary(
      [{ content: 'x'.repeat(100), role: 'user', timestamp: null }],
      20,
    );
    expect(truncated).toContain('[... conversation truncated ...]');
  });
});

describe('toAnalysisRow()', () => {
  it('maps LLM keys to call_session_analysis columns', () => {
    const row = toAnalysisRow(
      {
        duration_seconds: 200,
        end_reason: 'user_disconnect',
        id: 's1',
        started_at: 't',
        transcript: [],
        user_id: 'u1',
      },
      {
        ai_compliance_issues: null,
        conversation_quality: 'flowing',
        key_user_requests: ['tell a joke'],
        language: 'en',
        notable_patterns: null,
        topic_category: 'casual_chat',
        topic_subcategory: 'smalltalk',
        user_engagement_level: 'high',
        user_sentiment: 'engaged',
        where_conversation_died: null,
      },
    );
    expect(row).toMatchObject({
      ai_issues: null,
      engagement_level: 'high',
      error: null,
      key_requests: ['tell a joke'],
      session_id: 's1',
      user_id: 'u1',
      where_died: null,
    });
    expect(typeof row.analyzed_at).toBe('string');
  });
});

describe('analyzeTranscript()', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('throws when the transcript has no messages', async () => {
    await expect(
      analyzeTranscript({ id: 's1', transcript: [] }),
    ).rejects.toThrow('No messages');
    expect(generateObjectMock).not.toHaveBeenCalled();
  });

  it('returns the model object and notes missing user transcription', async () => {
    generateObjectMock.mockResolvedValue({
      object: {
        ai_compliance_issues: null,
        conversation_quality: 'flowing',
        key_user_requests: [],
        language: 'en',
        notable_patterns: null,
        topic_category: 'casual_chat',
        topic_subcategory: 'smalltalk',
        user_engagement_level: 'medium',
        user_sentiment: 'engaged',
        where_conversation_died: null,
      },
    });

    // assistant-only transcript → notable_patterns should be backfilled
    const result = await analyzeTranscript({
      duration_seconds: 200,
      id: 's1',
      transcript: [{ content: 'hello there', role: 'assistant' }],
    });

    expect(result.language).toBe('en');
    expect(result.notable_patterns).toContain('No user transcription');
    expect(generateObjectMock).toHaveBeenCalledOnce();
  });
});
