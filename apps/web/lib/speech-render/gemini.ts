import { GoogleGenAI } from '@google/genai';
import { NonRetriableError } from 'inngest';

import {
  buildGeminiTtsConfig,
  extractGeminiStreamAudioChunk,
} from '@/app/api/generate-voice/gemini-tts';
import { parseSampleRate } from '@/lib/pcm-wav';
import {
  buildGeminiTtsContents,
  buildGeminiTtsPrompt,
  resolveGeminiTtsModel,
} from '@/lib/tts/gemini-prompt';
import { classifyGeminiTtsResponse } from '@/lib/tts/gemini-response';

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
    .catch(() => {
      throw new Error('Gemini speech request failed');
    });

  const audio = extractGeminiStreamAudioChunk(response);
  const outcome = classifyGeminiTtsResponse({
    blockReason: response.promptFeedback?.blockReason,
    finishReason: response.candidates?.[0]?.finishReason,
    hasAudio: Boolean(audio),
  });
  if (outcome === 'output_limit' || outcome === 'content_blocked') {
    throw new NonRetriableError(`Gemini speech failed: ${outcome}`);
  }
  if (!audio || outcome !== 'success')
    throw new Error('Gemini returned no complete audio');
  if (
    !/^audio\/L16(?:\s*;|$)/i.test(audio.mimeType) ||
    parseSampleRate(audio.mimeType.toLowerCase()) !== 24_000
  ) {
    throw new NonRetriableError('Gemini returned an unsupported audio format');
  }
  const pcm = Buffer.from(audio.data, 'base64');
  if (!pcm.length || pcm.length % 2 !== 0) {
    throw new Error('Gemini returned incomplete PCM');
  }
  return pcm;
}
