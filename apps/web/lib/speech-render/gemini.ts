import { GoogleGenAI } from '@google/genai';
import { NonRetriableError } from 'inngest';

import { extractInlineAudio } from '@/lib/ai';
import { parseSampleRate } from '@/lib/pcm-wav';
import { buildGeminiTtsConfig } from '@/lib/tts/gemini-config';
import {
  buildGeminiTtsContents,
  buildGeminiTtsPrompt,
  resolveGeminiTtsModel,
} from '@/lib/tts/gemini-prompt';
import { classifyGeminiTtsResponse } from '@/lib/tts/gemini-response';
import { parseGoogleApiError } from '@/utils/google-errors';
import { getGoogleApiErrorStatus } from '@/utils/google-rpc-status';

export async function renderSpeechSegment({
  model,
  style,
  text,
  voiceName,
}: {
  model: string;
  style?: string;
  text: string;
  voiceName: string;
}): Promise<Buffer> {
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) throw new NonRetriableError('Gemini speech is not configured');
  const ai = new GoogleGenAI({ apiKey });
  const prompt = buildGeminiTtsPrompt({ model, styleVariant: style, text });
  const response = await ai.models
    .generateContent({
      config: buildGeminiTtsConfig({
        abortSignal: AbortSignal.timeout(90_000),
        model,
        voiceName,
      }),
      contents: buildGeminiTtsContents({ model, text: prompt }),
      model: resolveGeminiTtsModel({ model, userHasPaid: true }),
    })
    .catch((error: unknown) => {
      const status =
        error instanceof Error &&
        'status' in error &&
        typeof error.status === 'number'
          ? error.status
          : parseGoogleApiError(error)?.code;

      // Provider error bodies can contain text from the submitted script.
      if (typeof status === 'number') {
        const rpcStatus = getGoogleApiErrorStatus({ code: status });
        const message = `Gemini speech request failed: ${rpcStatus} (HTTP ${status})`;
        if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
          throw new NonRetriableError(message);
        }
        throw new Error(message);
      }
      if (
        error instanceof Error &&
        (error.name === 'TimeoutError' || error.name === 'AbortError')
      ) {
        throw new Error('Gemini speech request timed out');
      }
      throw new Error('Gemini speech request failed');
    });

  const { data, mimeType } = extractInlineAudio(response);
  const outcome = classifyGeminiTtsResponse({
    blockReason: response.promptFeedback?.blockReason,
    finishReason: response.candidates?.[0]?.finishReason,
    hasAudio: Boolean(data),
  });
  if (outcome === 'output_limit' || outcome === 'content_blocked') {
    throw new NonRetriableError(`Gemini speech failed: ${outcome}`);
  }
  if (!data || outcome !== 'success')
    throw new Error('Gemini returned no complete audio');
  if (
    !(mimeType && /^audio\/L16(?:\s*;|$)/i.test(mimeType)) ||
    parseSampleRate(mimeType.toLowerCase()) !== 24_000
  ) {
    throw new NonRetriableError('Gemini returned an unsupported audio format');
  }
  const pcm = Buffer.from(data, 'base64');
  if (!pcm.length || pcm.length % 2 !== 0) {
    throw new Error('Gemini returned incomplete PCM');
  }
  return pcm;
}
