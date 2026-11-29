import { FinishReason } from '@google/genai';
import { NonRetriableError } from 'inngest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderSpeechSegment } from '@/lib/speech-render/gemini';
import {
  resetMockGoogleGenAIFactory,
  setMockGoogleGenAIFactory,
} from './setup';

const generateContent = vi.fn();
const input = { model: 'gpro31', text: 'A short script.', voiceName: 'kore' };

beforeEach(() => {
  generateContent.mockReset();
  setMockGoogleGenAIFactory(() => ({ models: { generateContent } }));
});

afterEach(() => resetMockGoogleGenAIFactory());

describe('Gemini speech render', () => {
  it.each([
    [400, 'INVALID_ARGUMENT'],
    [401, 'UNAUTHENTICATED'],
    [403, 'PERMISSION_DENIED'],
  ])(
    'stops on HTTP %i and omits the provider message',
    async (code, rpcStatus) => {
      generateContent.mockRejectedValue(
        new Error(
          JSON.stringify({ error: { code, message: 'Private script' } }),
        ),
      );

      const error = await renderSpeechSegment(input).catch(
        (failure) => failure,
      );
      expect(error).toBeInstanceOf(NonRetriableError);
      expect(error).toMatchObject({
        message: `Gemini speech request failed: ${rpcStatus} (HTTP ${code})`,
        cause: undefined,
      });
    },
  );

  it.each([
    [408, 'DEADLINE_EXCEEDED'],
    [429, 'RESOURCE_EXHAUSTED'],
    [503, 'UNAVAILABLE'],
  ])('allows retry on HTTP %i', async (status, rpcStatus) => {
    generateContent.mockRejectedValue(
      Object.assign(new Error('Private provider details'), { status }),
    );

    const error = await renderSpeechSegment(input).catch((failure) => failure);
    expect(error).not.toBeInstanceOf(NonRetriableError);
    expect(error).toMatchObject({
      message: `Gemini speech request failed: ${rpcStatus} (HTTP ${status})`,
    });
  });

  it('reports an aborted request as a timeout', async () => {
    generateContent.mockRejectedValue(
      new DOMException('Late response', 'AbortError'),
    );

    await expect(renderSpeechSegment(input)).rejects.toThrow(
      'Gemini speech request timed out',
    );
  });

  it('reads the PCM after a text part', async () => {
    generateContent.mockResolvedValue({
      candidates: [
        {
          finishReason: FinishReason.STOP,
          content: {
            parts: [
              { text: 'Note' },
              {
                inlineData: { data: 'AQI=', mimeType: 'audio/L16;rate=24000' },
              },
            ],
          },
        },
      ],
    });

    await expect(renderSpeechSegment(input)).resolves.toEqual(
      Buffer.from([1, 2]),
    );
  });

  it('rejects inline data without a declared format', async () => {
    generateContent.mockResolvedValue({
      candidates: [
        {
          finishReason: FinishReason.STOP,
          content: { parts: [{ inlineData: { data: 'AQI=' } }] },
        },
      ],
    });

    await expect(renderSpeechSegment(input)).rejects.toBeInstanceOf(
      NonRetriableError,
    );
  });
});
