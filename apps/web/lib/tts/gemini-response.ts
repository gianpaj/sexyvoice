import { FinishReason, type GenerateContentResponse } from '@google/genai';

export type GeminiTtsResponseOutcome =
  | 'content_blocked'
  | 'no_audio'
  | 'output_limit'
  | 'success'
  | 'unexpected';

export type GeminiTtsErrorCode =
  | 'GEMINI_OUTPUT_LIMIT'
  | 'NO_AUDIO_DATA'
  | 'OTHER_GEMINI_BLOCK'
  | 'PROHIBITED_CONTENT';

const GEMINI_OUTCOME_ERROR_CODES: Record<
  GeminiTtsResponseOutcome,
  GeminiTtsErrorCode | undefined
> = {
  content_blocked: 'PROHIBITED_CONTENT',
  no_audio: 'NO_AUDIO_DATA',
  output_limit: 'GEMINI_OUTPUT_LIMIT',
  success: undefined,
  unexpected: 'OTHER_GEMINI_BLOCK',
};

export function geminiOutcomeToErrorCode(
  outcome: GeminiTtsResponseOutcome,
): GeminiTtsErrorCode | undefined {
  return GEMINI_OUTCOME_ERROR_CODES[outcome];
}

export function classifyGeminiTtsResponse({
  blockReason,
  finishReason,
  hasAudio,
}: {
  blockReason?: string;
  finishReason?: FinishReason;
  hasAudio: boolean;
}): GeminiTtsResponseOutcome {
  if (
    finishReason === FinishReason.SAFETY ||
    finishReason === FinishReason.PROHIBITED_CONTENT ||
    finishReason === FinishReason.BLOCKLIST ||
    finishReason === FinishReason.SPII ||
    blockReason === 'SAFETY' ||
    blockReason === 'PROHIBITED_CONTENT' ||
    blockReason === 'BLOCKLIST'
  ) {
    return 'content_blocked';
  }

  if (finishReason === FinishReason.MAX_TOKENS) {
    return 'output_limit';
  }

  if (finishReason === FinishReason.STOP && hasAudio) {
    return 'success';
  }

  if (
    !hasAudio &&
    (finishReason === FinishReason.STOP || finishReason === FinishReason.OTHER)
  ) {
    return 'no_audio';
  }

  return 'unexpected';
}

export function readGeminiTtsResponse(
  response: GenerateContentResponse | null,
) {
  const blockReason = response?.promptFeedback?.blockReason;
  const finishReason = response?.candidates?.[0]?.finishReason;
  // A candidate can have a text part before its audio.
  const part = response?.candidates
    ?.flatMap((candidate) => candidate.content?.parts ?? [])
    .find((part) => part.inlineData?.data);
  const { data, mimeType } = part?.inlineData ?? {};
  const outcome = classifyGeminiTtsResponse({
    blockReason,
    finishReason,
    hasAudio: Boolean(data && mimeType),
  });
  return { blockReason, data, finishReason, mimeType, outcome };
}
