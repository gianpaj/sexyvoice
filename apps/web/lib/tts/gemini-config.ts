import {
  type GenerateContentConfig,
  HarmBlockThreshold,
  HarmCategory,
} from '@google/genai';

import {
  estimateGeminiTtsTokens,
  GEMINI_AUDIO_TOKENS_PER_SECOND,
} from '@/lib/utils';
import { buildGeminiVoiceConfig } from './gemini-prompt';

// Gemini 3.8 sometimes keeps generating for minutes after the text ends. A
// third of inputs under 5 characters do it. Allow 20 seconds plus 4× the
// request's estimated tokens: replayed over every Gemini 3.8 generation from
// launch to December 2026, that cap cut none at a normal pace and stopped 185
// of 216 runaways. A capped response finishes with MAX_TOKENS, which the
// routes refund as GEMINI_OUTPUT_LIMIT.
const GEMINI_38_EXTRA_AUDIO_SECONDS = 20;
const GEMINI_38_ESTIMATE_MULTIPLE = 4;

export function getGeminiMaxOutputTokens(
  text: string,
  model?: string,
): number | undefined {
  if (model !== 'gpro38') {
    return;
  }

  return (
    GEMINI_38_EXTRA_AUDIO_SECONDS * GEMINI_AUDIO_TOKENS_PER_SECOND +
    GEMINI_38_ESTIMATE_MULTIPLE * estimateGeminiTtsTokens(text, model)
  );
}

export function buildGeminiTtsConfig({
  voiceName,
  model,
  text,
  seed,
  temperature,
  abortSignal,
}: {
  voiceName: string;
  model?: string;
  /** The prompt sent to Gemini; sizes the Gemini 3.8 output cap. */
  text: string;
  seed?: number;
  temperature?: number;
  abortSignal?: AbortSignal;
}): GenerateContentConfig {
  const maxOutputTokens = getGeminiMaxOutputTokens(text, model);

  return {
    ...(abortSignal === undefined ? {} : { abortSignal }),
    // The SDK resends the request on a CONTINUATION finish by default, and
    // Google bills each resend. Credits are reserved for one request.
    automaticContinuation: false,
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    responseModalities: ['AUDIO'],
    ...(seed === undefined ? {} : { seed }),
    ...(temperature === undefined ? {} : { temperature }),
    safetySettings: [
      {
        category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
        threshold: HarmBlockThreshold.BLOCK_NONE,
      },
    ],
    speechConfig: {
      voiceConfig: buildGeminiVoiceConfig(voiceName, model),
    },
  };
}
