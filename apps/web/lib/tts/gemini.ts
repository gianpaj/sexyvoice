import type { GoogleGenAI } from '@google/genai';

import { getProviderUnavailableMessage } from '@/lib/errors/provider-unavailable-message';
import { ERROR_CODES, getErrorMessage } from '@/lib/utils';
import { parseGoogleApiError } from '@/utils/google-errors';
import {
  getGoogleApiErrorStatus,
  isGoogleQuotaError,
  isGoogleTransientProviderError,
} from '@/utils/google-rpc-status';
import { buildGeminiTtsConfig } from './gemini-config';
import { buildGeminiTtsContents, resolveGeminiTtsModel } from './gemini-prompt';

/** Recognize native aborts and the Google SDK's wrapped abort messages. */
export function isAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError') return true;
  const msg = error.message.toLowerCase();
  return /\babort(?:ed| ?error)\b/.test(msg);
}

/** Generate once with the selected catalog's config and speech metadata. */
export async function generateGeminiAudio({
  ai,
  model,
  voiceName,
  text,
  styleVariant,
  seed,
  temperature,
  abortSignal,
}: {
  ai: GoogleGenAI;
  model: string;
  voiceName: string;
  text: string;
  styleVariant?: string;
  seed?: number;
  temperature?: number;
  abortSignal?: AbortSignal;
}) {
  const modelUsed = resolveGeminiTtsModel({ model });
  const response = await ai.models.generateContent({
    model: modelUsed,
    contents: buildGeminiTtsContents({ model, text, styleVariant }),
    config: buildGeminiTtsConfig({
      model,
      voiceName,
      text,
      seed,
      temperature,
      abortSignal,
    }),
  });
  return { response, modelUsed };
}

export interface GeminiProviderFailure {
  googleCode?: number;
  googleStatus?: string;
  key: 'provider_quota_exceeded' | 'provider_unavailable';
  message: string;
}

export function getGeminiProviderFailure(
  error: unknown,
): GeminiProviderFailure | null {
  const finalGoogleError = parseGoogleApiError(error);

  if (finalGoogleError && isGoogleQuotaError(finalGoogleError)) {
    return {
      googleCode: finalGoogleError.code,
      googleStatus: getGoogleApiErrorStatus(finalGoogleError),
      key: 'provider_quota_exceeded',
      message: getErrorMessage(
        ERROR_CODES.THIRD_P_QUOTA_EXCEEDED,
        'voice-generation',
      ),
    };
  }

  if (finalGoogleError && isGoogleTransientProviderError(finalGoogleError)) {
    return {
      googleCode: finalGoogleError.code,
      googleStatus: getGoogleApiErrorStatus(finalGoogleError),
      key: 'provider_unavailable',
      message: getProviderUnavailableMessage('gemini'),
    };
  }

  return null;
}
