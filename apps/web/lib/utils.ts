import type { GenerateContentResponse } from '@google/genai';
import { customAlphabet } from 'nanoid';
import { redirect } from 'next/navigation';
import type { Prediction } from 'replicate';

export { cn } from 'cn';

import type { CloneProvider } from '@/lib/clone/constants';
import { getVoxtralDollarCost, type VoxtralModel } from '@/lib/clone/voxtral';
import { estimateTokenCount } from '@/lib/token-count';
import { GEMINI_TTS_31, GEMINI_TTS_38 } from '@/lib/tts/gemini-prompt';
import {
  resolveTtsCatalogModel,
  TTS_MODEL_CATALOG,
} from '@/lib/tts/model-catalog';

export const nanoid = customAlphabet(
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  7,
); // 7-character random string

export function formatDate(
  input: string | number | Date,
  { withTime = false }: { withTime?: boolean } = {},
): string {
  const date = new Date(input);
  return date.toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    ...(withTime && {
      hour: '2-digit',
      minute: '2-digit',
    }),
  });
}

export type TtsProvider = 'gemini' | 'grok' | 'replicate';

const DEFAULT_CREDIT_MULTIPLIER = 4;
const GROK_CHAR_BUCKET = 100;
const GROK_CREDITS_PER_BUCKET = 100;
const GROK_TTS_DOLLARS_PER_MILLION_CHARS = 4.2;

// Gemini 3.1 (`gpro31`) voices always run on the full Gemini 3.1 model, which
// costs the provider twice as much per token ($1/$20 per 1M in/out) as the
// Gemini 2.5 Flash model ($0.5/$10) that free users are downgraded to for
// `gpro` (2.5) voices. Our base credit rates are calibrated to that 2.5 cost,
// so free users get 3.1 audio for the price of 2.5. Charge them double for 3.1
// voices to compensate. Paid users run 2.5 Pro for `gpro` (same cost as 3.1),
// so they are not affected.
// Gemini 3.8 (`gpro38`) has no free-tier surcharge, including after Google's
// promotional rate ends on 2027-01-01. That is a product decision, not a gap.
const GEMINI_31_FREE_CREDIT_MULTIPLIER = 2;

// `model` may be the stored voice token (`gpro31`), used by the estimate and the
// upfront reservation, or the resolved provider model id, used when billing the
// actual generation. Keying on both means the surcharge follows the audio that
// was really produced: a free 3.1 request that errors out and falls back to
// 2.5 Flash bills at 1×, not 2×.
function getGemini31FreeMultiplier(
  model?: string,
  userHasPaid?: boolean,
): number {
  const isGemini31 = model === 'gpro31' || model === GEMINI_TTS_31;
  return isGemini31 && userHasPaid === false
    ? GEMINI_31_FREE_CREDIT_MULTIPLIER
    : 1;
}

export function getTtsProvider(model?: string): TtsProvider {
  const catalogModel = model && resolveTtsCatalogModel(model);
  return catalogModel ? TTS_MODEL_CATALOG[catalogModel].provider : 'replicate';
}

export function countWords(text: string): number {
  const trimmedText = text.trim();

  if (!trimmedText) {
    return 0;
  }

  return trimmedText.split(/\s+/).length;
}

export function calculateReadingTime(
  wordCount: number,
  wordsPerMinute = 200,
): number {
  if (wordCount <= 0) {
    return 0;
  }

  if (!(wordsPerMinute > 0)) {
    throw new RangeError('wordsPerMinute must be greater than 0');
  }

  return Math.ceil(wordCount / wordsPerMinute);
}

function getCreditMultiplier(voice: string): number {
  switch (voice) {
    case 'pietro':
    case 'giulia':
    case 'carlo':
    case 'javi':
    case 'sergio':
    case 'maria':
      return 8;
    case 'clone':
      return 11;
    default:
      return DEFAULT_CREDIT_MULTIPLIER;
  }
}

function calculateCredits(words: number, voice: string): number {
  if (!voice) {
    throw new Error('Voice is required');
  }

  if (words <= 0) {
    return 0;
  }

  // Using average speaking rate of 100 words per minute (middle of 120-150 range)
  const wordsPerSecond = 100 / 60; // 2.25 words per second
  const multiplier = getCreditMultiplier(voice);

  return Math.ceil((words / wordsPerSecond) * 10 * multiplier);
}

// $4.20 / 1M characters
// ~1 credit per character (~1,000 credits per minute of audio)
export function estimateGrokCredits(text: string): number {
  if (!text.trim()) {
    return 0;
  }

  return Math.ceil(text.length / GROK_CHAR_BUCKET) * GROK_CREDITS_PER_BUCKET;
}

export function calculateGrokTtsDollarAmount(text: string): number {
  const normalizedLength = Math.max(0, text.length);
  const rawAmount =
    (normalizedLength / 1_000_000) * GROK_TTS_DOLLARS_PER_MILLION_CHARS;

  return Number.parseFloat(rawAmount.toFixed(6));
}

const GEMINI_TTS_FLASH_INPUT_DOLLARS_PER_MILLION_TOKENS = 0.5;
const GEMINI_TTS_FLASH_OUTPUT_DOLLARS_PER_MILLION_TOKENS = 10;
const GEMINI_TTS_PRO_INPUT_DOLLARS_PER_MILLION_TOKENS = 1;
const GEMINI_TTS_PRO_OUTPUT_DOLLARS_PER_MILLION_TOKENS = 20;

function normalizeTokenCount(tokenCount: number | string): number {
  const parsedCount =
    typeof tokenCount === 'number' ? tokenCount : Number.parseFloat(tokenCount);

  if (!Number.isFinite(parsedCount)) {
    return 0;
  }

  return Math.max(0, parsedCount);
}

export function calculateGeminiTtsDollarAmount({
  model,
  promptTokenCount,
  candidatesTokenCount,
}: {
  candidatesTokenCount: number | string;
  model: string;
  promptTokenCount: number | string;
}): number {
  const isFlashModel = model.startsWith('gemini-2.5-flash');
  const inputRate = isFlashModel
    ? GEMINI_TTS_FLASH_INPUT_DOLLARS_PER_MILLION_TOKENS
    : GEMINI_TTS_PRO_INPUT_DOLLARS_PER_MILLION_TOKENS;
  const outputRate = isFlashModel
    ? GEMINI_TTS_FLASH_OUTPUT_DOLLARS_PER_MILLION_TOKENS
    : GEMINI_TTS_PRO_OUTPUT_DOLLARS_PER_MILLION_TOKENS;
  const inputCost = normalizeTokenCount(promptTokenCount) * inputRate;
  const outputCost = normalizeTokenCount(candidatesTokenCount) * outputRate;
  const microDollarAmount = Math.round(inputCost + outputCost);

  return Number.parseFloat((microDollarAmount / 1_000_000).toFixed(6));
}

export function estimateCredits(
  text: string,
  voice: string,
  model?: string,
  userHasPaid?: boolean,
): number {
  const words = countWords(text);

  if (words === 0) {
    return 0;
  }

  const provider = getTtsProvider(model);

  if (provider === 'grok') {
    return estimateGrokCredits(text);
  }

  if (provider === 'gemini') {
    return calculateCreditsFromTokens(estimateGeminiTtsTokens(text, model), {
      model,
      userHasPaid,
    });
  }

  return calculateCredits(words, voice);
}

// Every Gemini TTS model returns 25 audio tokens per second of speech. Gemini
// 2.5 and 3.1 voices speak about 30 prompt characters per second (median of
// production generations, November 2026).
export const GEMINI_AUDIO_TOKENS_PER_SECOND = 25;
const GEMINI_CHARS_PER_AUDIO_SECOND = 30;
// Gemini 3.8 voices perform tags and interjections at length. Their billed
// tokens fit a fixed overhead per request (pauses and prompt formatting) plus a
// per-character rate: a line through the decile medians of 8,800 production
// generations, November 2026 (R² 0.99).
const GEMINI_38_TOKENS_PER_REQUEST = 23;
const GEMINI_38_TOKENS_PER_CHAR = 2.5;

/**
 * Estimate the tokens a Gemini TTS request bills, from the prompt sent to the
 * model. Pricing it with `calculateCreditsFromTokens` keeps the upfront
 * reservation and the UI estimate on the same scale as the final charge.
 */
export function estimateGeminiTtsTokens(
  prompt: string,
  model?: string,
): number {
  if (model === 'gpro38' || model === GEMINI_TTS_38) {
    return (
      GEMINI_38_TOKENS_PER_REQUEST +
      Math.ceil(prompt.length * GEMINI_38_TOKENS_PER_CHAR)
    );
  }

  const audioTokens = Math.ceil(
    (prompt.length / GEMINI_CHARS_PER_AUDIO_SECOND) *
      GEMINI_AUDIO_TOKENS_PER_SECOND,
  );

  return estimateTokenCount(prompt) + audioTokens;
}

// Credit calculation constants for gpro voices
const CREDITS_PER_TOKEN = 1.1;

export function calculateCreditsFromTokens(
  tokenCount: number,
  options?: { model?: string; userHasPaid?: boolean },
): number {
  const normalizedTokens = Math.max(0, tokenCount);

  // Calculate estimated credits based on tokens
  // Using a ratio that approximates the actual credit consumption. Free users
  // on a Gemini 3.1 voice pay double (see GEMINI_31_FREE_CREDIT_MULTIPLIER).
  const multiplier = getGemini31FreeMultiplier(
    options?.model,
    options?.userHasPaid,
  );

  return Math.ceil(normalizedTokens * CREDITS_PER_TOKEN * multiplier);
}

/**
 * Redirects to a specified path with an encoded message as a query parameter.
 * @param {('error' | 'success')} type - The type of message, either 'error' or 'success'.
 * @param {string} path - The path to redirect to.
 * @param {string} message - The message to be encoded and added as a query parameter.
 * @returns {never} This function doesn't return as it triggers a redirect.
 */
export function encodedRedirect(
  type: 'error' | 'success',
  path: string,
  message: string,
): never {
  return redirect(`${path}?${type}=${encodeURIComponent(message)}`);
}

interface GeminiMetadata extends Record<string, string> {
  readonly candidatesTokenCount: string;
  readonly promptTokenCount: string;
  readonly totalTokenCount: string;
}

interface ReplicateMetadata extends Record<string, string> {
  readonly predict_time: string;
  readonly total_time: string;
}

export function extractMetadata(
  isGeminiVoice: boolean,
  genAIResponse: GenerateContentResponse | null,
  replicateResponse?: Prediction,
): GeminiMetadata | ReplicateMetadata | undefined {
  if (isGeminiVoice) {
    const metadata = genAIResponse?.usageMetadata;
    if (
      !(
        metadata?.promptTokenCount &&
        metadata.candidatesTokenCount &&
        metadata.totalTokenCount
      )
    ) {
      return;
    }
    return {
      candidatesTokenCount: metadata.candidatesTokenCount.toString(),
      promptTokenCount: metadata.promptTokenCount.toString(),
      totalTokenCount: metadata.totalTokenCount.toString(),
    } as const;
  }
  const metrics = replicateResponse?.metrics;
  if (!(metrics?.predict_time && metrics?.total_time)) {
    return;
  }
  return {
    predict_time: metrics.predict_time.toString(),
    total_time: metrics.total_time.toString(),
  } as const;
}

export const ERROR_CODES = {
  FREE_QUOTA_EXCEEDED: 'FREE_QUOTA_EXCEEDED',
  GEMINI_INPUT_TOO_LONG: 'GEMINI_INPUT_TOO_LONG',
  GEMINI_OUTPUT_LIMIT: 'GEMINI_OUTPUT_LIMIT',
  INTERNAL_SERVER_ERROR: 'INTERNAL_SERVER_ERROR',
  NO_AUDIO_DATA: 'NO_AUDIO_DATA',
  OTHER_GEMINI_BLOCK: 'OTHER_GEMINI_BLOCK',
  PROHIBITED_CONTENT: 'PROHIBITED_CONTENT',
  PROVIDER_UNAVAILABLE: 'PROVIDER_UNAVAILABLE',
  REPLICATE_ERROR: 'REPLICATE_ERROR',
  THIRD_P_QUOTA_EXCEEDED: 'THIRD_P_QUOTA_EXCEEDED',
  XAI_TTS_ERROR: 'XAI_TTS_ERROR',
} as const;

/**
 * Maps error codes to appropriate HTTP status codes.
 * - 422: Content policy violations or output limits
 * - 500: Server/upstream errors (third-party API failures)
 * - 503: Service temporarily unavailable (quota exceeded / transient upstream)
 */
const ERROR_STATUS_CODES: Record<keyof typeof ERROR_CODES, number> = {
  FREE_QUOTA_EXCEEDED: 503,
  GEMINI_INPUT_TOO_LONG: 400,
  GEMINI_OUTPUT_LIMIT: 422,
  INTERNAL_SERVER_ERROR: 500,
  NO_AUDIO_DATA: 503,
  OTHER_GEMINI_BLOCK: 500,
  PROHIBITED_CONTENT: 422,
  PROVIDER_UNAVAILABLE: 503,
  REPLICATE_ERROR: 500,
  THIRD_P_QUOTA_EXCEEDED: 503,
  XAI_TTS_ERROR: 500,
};

export const getErrorStatusCode = (
  errorCode: keyof typeof ERROR_CODES | unknown,
): number => {
  if (typeof errorCode === 'string' && errorCode in ERROR_STATUS_CODES) {
    return ERROR_STATUS_CODES[errorCode as keyof typeof ERROR_CODES];
  }
  return 500;
};

export const getErrorMessage = (
  errorCode: keyof typeof ERROR_CODES | unknown,
  service: string,
) => {
  // PROVIDER_UNAVAILABLE is intentionally absent because its message requires
  // provider interpolation. Server routes use getProviderUnavailableMessage().
  const errorMessages: Partial<
    Record<keyof typeof ERROR_CODES, { [key: string]: string }>
  > = {
    FREE_QUOTA_EXCEEDED: {
      default:
        'Free users have exceeded the quota. Please try tomorrow or upgrade your account to continue',
    },
    GEMINI_INPUT_TOO_LONG: {
      default:
        'Your text is too long for this voice. Please shorten it or use Split mode.',
    },
    GEMINI_OUTPUT_LIMIT: {
      default:
        'The voice reached its audio output limit and was stopped. Credits were refunded. Try again, rephrase, or shorten the text.',
    },
    INTERNAL_SERVER_ERROR: {
      default: 'An internal server error occurred. Please try again later.',
    },
    NO_AUDIO_DATA: {
      default: 'Voice generation returned no audio, please retry',
    },
    OTHER_GEMINI_BLOCK: {
      default: 'Voice generation failed, please retry',
    },
    // UNAUTHORIZED: {
    //   default: 'You are not authorized to perform this action.',
    //   'voice-generation': 'You are not authorized to generate voice content.',
    // },
    // NOT_FOUND: {
    //   default: 'The requested resource was not found.',
    //   'voice-generation': 'The requested voice resource was not found.',
    // },
    PROHIBITED_CONTENT: {
      default:
        'Content generation prohibited. Please modify your text input and try again',
    },
    REPLICATE_ERROR: {
      default: 'Voice generation failed, please retry',
    },
    // INVALID_API_KEY: {
    //   default: 'The provided API key is invalid.',
    //   'voice-generation': 'The voice generation API key is invalid.',
    // },
    THIRD_P_QUOTA_EXCEEDED: {
      default:
        'We have exceeded our third-party API current quota, please try later or tomorrow',
    },
    XAI_TTS_ERROR: {
      default: 'Voice generation failed, please retry',
    },
  };

  const serviceMessages = errorMessages[errorCode as keyof typeof ERROR_CODES];
  if (!serviceMessages) {
    return 'An unknown error occurred.';
  }

  return serviceMessages[service] || serviceMessages.default;
};

// Inworld TTS-2 on the Builder plan.
const INWORLD_DOLLARS_PER_CHARACTER = 17.5 / 1_000_000;

export const getDollarCost = (
  provider: CloneProvider | 'inworld',
  credits?: number,
  text?: string,
  model: VoxtralModel = 'voxtral-mini-tts-2603',
) => {
  if (provider === 'mistral') {
    return text ? getVoxtralDollarCost(model, text) : -1;
  }
  if (provider === 'inworld') {
    return text ? text.length * INWORLD_DOLLARS_PER_CHARACTER : -1;
  }
  if (provider === 'replicate') {
    // resemble-ai/chatterbox-multilingual - model costs approximately $0.0046 to run on Replicate
    // 0.012 is the average of 11 last predictions - https://replicate.com/predictions
    return credits ? 0.0121 : -1;
  }
  return -1;
};
