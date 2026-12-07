import { GoogleGenAI } from '@google/genai';
import { NonRetriableError } from 'inngest';

import {
  formatProviderDisplayName,
  getProviderStatusCode,
} from '@/lib/provider-errors';
import { buildGeminiTtsConfig } from '@/lib/tts/gemini-config';
import {
  buildGeminiTtsContents,
  buildGeminiTtsPrompt,
  resolveGeminiTtsModel,
} from '@/lib/tts/gemini-prompt';
import { readGeminiTtsResponse } from '@/lib/tts/gemini-response';
import {
  TTS_MODEL_CATALOG,
  type TtsCatalogModel,
} from '@/lib/tts/model-catalog';
import { requestReplicateTts } from '@/lib/tts/replicate';
import { generateXaiTts } from '@/lib/tts/xai';
import { parseGoogleApiError } from '@/utils/google-errors';
import { getGoogleApiErrorStatus } from '@/utils/google-rpc-status';
import { normalizeSpeechAudio } from './normalize-audio';

interface SpeechSegment {
  catalogModel: TtsCatalogModel;
  language: string;
  model: string;
  style?: string;
  text: string;
  voiceName: string;
}

type SegmentProvider = (typeof TTS_MODEL_CATALOG)[TtsCatalogModel]['provider'];

const SEGMENT_TIMEOUT_SECONDS = 90;

function throwProviderError(provider: SegmentProvider, error: unknown): never {
  if (error instanceof NonRetriableError) throw error;

  const providerName = formatProviderDisplayName(provider);
  const status =
    getProviderStatusCode(error) ??
    (provider === 'gemini' ? parseGoogleApiError(error)?.code : undefined) ??
    (error instanceof Error &&
    'response' in error &&
    error.response instanceof Response
      ? error.response.status
      : undefined);

  // Provider errors can contain the submitted script or prediction URL.
  if (status !== undefined) {
    const rpcStatus =
      provider === 'gemini'
        ? `${getGoogleApiErrorStatus({ code: status })} `
        : '';
    const message = `${providerName} speech request failed: ${rpcStatus}(HTTP ${status})`;
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
      throw new NonRetriableError(message);
    }
    throw new Error(message);
  }
  if (
    error instanceof Error &&
    ['TimeoutError', 'AbortError'].includes(error.name)
  ) {
    throw new Error(`${providerName} speech request timed out`);
  }
  throw new Error(`${providerName} speech request failed`);
}

async function requestGeminiSegment(
  { model, style, text, voiceName }: SpeechSegment,
  signal: AbortSignal,
) {
  const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) throw new NonRetriableError('Gemini speech is not configured');

  const ai = new GoogleGenAI({ apiKey });
  const prompt = buildGeminiTtsPrompt({ model, styleVariant: style, text });
  const response = await ai.models
    .generateContent({
      config: buildGeminiTtsConfig({
        abortSignal: signal,
        model,
        text: prompt,
        voiceName,
      }),
      contents: buildGeminiTtsContents({
        model,
        styleVariant: style,
        text: prompt,
      }),
      model: resolveGeminiTtsModel({ model, userHasPaid: true }),
    })
    .catch((error: unknown) => throwProviderError('gemini', error));
  const { data, mimeType, outcome } = readGeminiTtsResponse(response);
  if (outcome === 'output_limit' || outcome === 'content_blocked') {
    throw new NonRetriableError(`Gemini speech failed: ${outcome}`);
  }
  if (data && !mimeType) {
    throw new NonRetriableError('Gemini returned audio without a MIME type');
  }
  if (!(data && mimeType) || outcome !== 'success') {
    throw new Error('Gemini returned no complete audio');
  }
  return { audioBuffer: Buffer.from(data, 'base64'), contentType: mimeType };
}

async function requestSpeechSegment(segment: SpeechSegment) {
  const provider = TTS_MODEL_CATALOG[segment.catalogModel].provider;
  if (provider === 'gemini') {
    return requestGeminiSegment(
      segment,
      AbortSignal.timeout(SEGMENT_TIMEOUT_SECONDS * 1000),
    );
  }

  try {
    switch (provider) {
      case 'grok':
        if (!process.env.XAI_API_KEY) {
          throw new NonRetriableError('Grok speech is not configured');
        }
        return await generateXaiTts({
          codec: 'wav',
          language: segment.language,
          signal: AbortSignal.timeout(SEGMENT_TIMEOUT_SECONDS * 1000),
          text: segment.text,
          voiceId: segment.voiceName,
        });
      case 'replicate': {
        if (!process.env.REPLICATE_API_TOKEN) {
          throw new NonRetriableError('Replicate speech is not configured');
        }
        const output = await requestReplicateTts({
          model: segment.model,
          text: segment.text,
          voiceName: segment.voiceName,
          maxNewTokens: 2000,
          timeoutSeconds: SEGMENT_TIMEOUT_SECONDS,
        });
        return {
          audioBuffer: Buffer.from(await new Response(output).arrayBuffer()),
          contentType: 'audio/mpeg',
        };
      }
      default:
        throw new NonRetriableError('Unsupported speech generation provider');
    }
  } catch (error) {
    throwProviderError(provider, error);
  }
}

export async function generateSpeechSegment(
  segment: SpeechSegment,
): Promise<Buffer> {
  const { audioBuffer, contentType } = await requestSpeechSegment(segment);
  return normalizeSpeechAudio(audioBuffer, contentType);
}
