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
