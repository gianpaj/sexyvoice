import { FinishReason } from '@google/genai';
import { NonRetriableError } from 'inngest';
import { HttpResponse, http } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { convertToWav } from '@/lib/audio';
import { encodeSpeechMp3 } from '@/lib/speech-generation/encode';
import { generateSpeechSegment } from '@/lib/speech-generation/generate-segment';
import { splitSpeechGenerationScript } from '@/lib/speech-generation/preview';
import { resolveDbModelIds } from '@/lib/tts/model-catalog';
import {
  mockReplicateRun,
  resetMockGoogleGenAIFactory,
  server,
  setMockGoogleGenAIFactory,
} from './setup';

const generateContent = vi.fn();
const input = {
  catalogModel: 'gpro38' as const,
  language: 'en',
  model: 'gpro38',
  text: 'A short script.',
  voiceName: 'kore',
};

beforeEach(() => {
  generateContent.mockReset();
  vi.stubEnv('GOOGLE_GENERATIVE_AI_API_KEY', 'unit-test-key');
  setMockGoogleGenAIFactory(() => ({ models: { generateContent } }));
});

afterEach(() => {
  resetMockGoogleGenAIFactory();
  vi.unstubAllEnvs();
});

describe('Gemini speech generation', () => {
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

      const error = await generateSpeechSegment(input).catch(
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

    const error = await generateSpeechSegment(input).catch(
      (failure) => failure,
    );
    expect(error).not.toBeInstanceOf(NonRetriableError);
    expect(error).toMatchObject({
      message: `Gemini speech request failed: ${rpcStatus} (HTTP ${status})`,
    });
  });

  it('reports an aborted request as a timeout', async () => {
    generateContent.mockRejectedValue(
      new DOMException('Late response', 'AbortError'),
    );

    await expect(generateSpeechSegment(input)).rejects.toThrow(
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

    await expect(generateSpeechSegment(input)).resolves.toEqual(
      Buffer.from([1, 2]),
    );
  });

  it('passes Gemini 3.8 style and accepts its WAV output', async () => {
    generateContent.mockResolvedValue({
      candidates: [
        {
          finishReason: FinishReason.STOP,
          content: {
            parts: [
              {
                inlineData: {
                  data: asWav(Buffer.from([1, 2])).toString('base64'),
                  mimeType: 'audio/wav',
                },
              },
            ],
          },
        },
      ],
    });
    await expect(
      generateSpeechSegment({
        ...input,
        catalogModel: 'gpro38',
        model: 'gpro38',
        style: 'Read it as a briefing',
        voiceName: 'es-es-advisor-8',
      }),
    ).resolves.toEqual(Buffer.from([1, 2]));
    expect(generateContent).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        config: expect.objectContaining({
          maxOutputTokens: expect.any(Number),
          speechConfig: { voiceConfig: { voice: 'es-es-advisor-8' } },
        }),
        contents: [
          {
            parts: [
              {
                text: input.text,
                speechMetadata: { style: 'Read it as a briefing' },
              },
            ],
            role: 'user',
          },
        ],
        model: 'gemini-3.8-flash-tts',
      }),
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

    await expect(generateSpeechSegment(input)).rejects.toBeInstanceOf(
      NonRetriableError,
    );
  });
});

function asWav(pcm: Buffer, sampleRate = 24_000): Buffer {
  return convertToWav(pcm.toString('base64'), `audio/L16;rate=${sampleRate}`);
}

describe('Grok speech generation', () => {
  const part = {
    ...input,
    catalogModel: 'xai' as const,
    language: 'es-MX',
    model: 'xai',
    voiceName: 'eve',
    text: '<whisper>Hola.</whisper>',
  };

  beforeEach(() => vi.stubEnv('XAI_API_KEY', 'unit-test-key'));

  it('keeps wrapped delivery cues intact across the usual split boundary', () => {
    const whisper = `<whisper>${'Hola. '.repeat(100)}</whisper>`;
    expect(splitSpeechGenerationScript(`A. ${whisper} B.`, 'xai')).toEqual([
      'A.',
      whisper,
      'B.',
    ]);
  });

  it('passes the requested locale and strips the WAV header and metadata', async () => {
    const pcm = Buffer.from([1, 2, 3, 4]);
    const wav = Buffer.concat([asWav(pcm), Buffer.from('LIST\x04\0\0\0INFO')]);
    wav.writeUInt32LE(wav.length - 8, 4);
    server.use(
      http.post('https://api.x.ai/v1/tts', async ({ request }) => {
        expect(await request.json()).toEqual({
          language: 'es-MX',
          text: part.text,
          voice_id: 'eve',
          output_format: { codec: 'wav' },
        });
        return HttpResponse.arrayBuffer(Uint8Array.from(wav).buffer, {
          headers: { 'Content-Type': 'audio/wav' },
        });
      }),
    );
    await expect(generateSpeechSegment(part)).resolves.toEqual(pcm);
  });

  it.each([
    [400, true],
    [429, false],
  ])(
    'reports HTTP %i without the script and uses the right retry policy',
    async (status, terminal) => {
      server.use(
        http.post('https://api.x.ai/v1/tts', () =>
          HttpResponse.text(part.text, { status }),
        ),
      );
      const error = await generateSpeechSegment(part).catch(
        (failure) => failure,
      );
      expect(error instanceof NonRetriableError).toBe(terminal);
      expect(error.message).toBe(
        `Grok speech request failed: (HTTP ${status})`,
      );
    },
  );
});

describe('Orpheus speech generation', () => {
  beforeEach(() => vi.stubEnv('REPLICATE_API_TOKEN', 'unit-test-key'));

  it('leaves room for audio tokens without reducing the script limit', () => {
    const script = 'One opening paragraph. '.repeat(240).trim();
    const segments = splitSpeechGenerationScript(script, 'orpheus');
    expect(segments?.length).toBeGreaterThan(16);
    expect(segments?.join(' ')).toBe(script);
    expect(segments?.every((segment) => segment.length <= 240)).toBe(true);
  });

  it.each(resolveDbModelIds('orpheus'))(
    'generates WAV from %s',
    async (model) => {
      const pcm = Buffer.from([0, 0, 0, 64]);
      mockReplicateRun.mockResolvedValueOnce(
        new Response(Uint8Array.from(asWav(pcm, 12_000))).body,
      );
      await expect(
        generateSpeechSegment({
          ...input,
          catalogModel: 'orpheus',
          model,
          voiceName: 'tara',
        }),
      ).resolves.toEqual(Buffer.from([0, 0, 0, 32, 0, 64, 0, 64]));
      expect(mockReplicateRun).toHaveBeenLastCalledWith(
        model,
        {
          input: { text: input.text, voice: 'tara', max_new_tokens: 2000 },
        },
        undefined,
      );
    },
  );

  it('decodes an MP3 variant before assembly', async () => {
    async function* samples() {
      const pcm = Buffer.alloc(2400 * 2);
      for (let frame = 0; frame < 2400; frame++) {
        pcm.writeInt16LE(Math.round(12_000 * Math.sin(frame / 10)), frame * 2);
      }
      yield pcm;
    }
    const { mp3 } = await encodeSpeechMp3(samples());
    mockReplicateRun.mockResolvedValueOnce(
      new Response(Uint8Array.from(mp3)).body,
    );
    const pcm = await generateSpeechSegment({
      ...input,
      catalogModel: 'orpheus',
      model: resolveDbModelIds('orpheus')[0],
      voiceName: 'tara',
    });
    expect(pcm.length).toBeGreaterThanOrEqual(2400 * 2);
    expect(pcm.some((sample) => sample !== 0)).toBe(true);
  });
});
