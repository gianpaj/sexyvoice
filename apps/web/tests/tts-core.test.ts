import { FinishReason, type GoogleGenAI } from '@google/genai';
import { describe, expect, it, vi } from 'vitest';

import {
  generateGeminiAudio,
  getGeminiProviderFailure,
  isAbortError,
} from '@/lib/tts/gemini';
import { getGeminiMaxOutputTokens } from '@/lib/tts/gemini-config';

const makeAi = (generateContent: ReturnType<typeof vi.fn>) =>
  ({ models: { generateContent } }) as unknown as GoogleGenAI;

const generation = {
  model: 'gpro38',
  text: 'Hola',
  voiceName: 'es-es-tutor-12',
  styleVariant: 'Paciente',
};

describe('generateGeminiAudio', () => {
  it('keeps speech metadata, extended voices, output limits and cancellation', async () => {
    const response = { candidates: [{ finishReason: FinishReason.STOP }] };
    const generateContent = vi.fn().mockResolvedValue(response);
    const controller = new AbortController();
    const result = await generateGeminiAudio({
      ...generation,
      ai: makeAi(generateContent),
      abortSignal: controller.signal,
      seed: 42,
      temperature: 0.8,
    });

    expect(result).toEqual({ response, modelUsed: 'gemini-3.8-flash-tts' });
    expect(generateContent).toHaveBeenCalledExactlyOnceWith({
      model: 'gemini-3.8-flash-tts',
      contents: [
        {
          role: 'user',
          parts: [{ text: 'Hola', speechMetadata: { style: 'Paciente' } }],
        },
      ],
      config: expect.objectContaining({
        abortSignal: controller.signal,
        maxOutputTokens: getGeminiMaxOutputTokens('Hola'),
        seed: 42,
        temperature: 0.8,
        speechConfig: { voiceConfig: { voice: 'es-es-tutor-12' } },
      }),
    });
  });

  it.each([
    new Error('provider unavailable'),
    new DOMException('aborted', 'AbortError'),
  ])('propagates %s without retrying on a different model', async (error) => {
    const generateContent = vi.fn().mockRejectedValue(error);
    await expect(
      generateGeminiAudio({
        ...generation,
        ai: makeAi(generateContent),
      }),
    ).rejects.toBe(error);
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it.each(['gpro', 'gpro31'])(
    'rejects retired %s before calling Google',
    async (model) => {
      const generateContent = vi.fn();
      await expect(
        generateGeminiAudio({
          ...generation,
          model,
          ai: makeAi(generateContent),
        }),
      ).rejects.toThrow('Unsupported Gemini TTS model');
      expect(generateContent).not.toHaveBeenCalled();
    },
  );
});

describe('isAbortError', () => {
  it('detects native and SDK-wrapped aborts', () => {
    expect(isAbortError(new DOMException('stopped', 'AbortError'))).toBe(true);
    expect(isAbortError(new Error('The request was aborted'))).toBe(true);
  });

  it('ignores unrelated errors', () => {
    expect(isAbortError(new Error('boom'))).toBe(false);
    expect(isAbortError('boom')).toBe(false);
  });
});

describe('getGeminiProviderFailure', () => {
  it('leaves non-provider errors to the route', () => {
    expect(getGeminiProviderFailure(new Error('boom'))).toBeNull();
  });

  it.each([
    [429, 'RESOURCE_EXHAUSTED', 'provider_quota_exceeded'],
    [503, 'UNAVAILABLE', 'provider_unavailable'],
  ])('classifies Google status %s', (code, status, key) => {
    const error = new Error(
      JSON.stringify({ error: { code, status, message: 'Unavailable' } }),
    );
    expect(getGeminiProviderFailure(error)).toMatchObject({
      key,
      googleCode: code,
      googleStatus: status,
    });
  });
});
