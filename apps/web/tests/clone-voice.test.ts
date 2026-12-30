import { HttpResponse, http } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/clone-voice/route';
import { InworldRequestError } from '@/lib/clone/inworld';
import PostHogClient from '@/lib/posthog';
import { createAdminClient } from '@/lib/supabase/admin';
import { CLONING_FILE_MAX_SIZE } from '@/lib/supabase/constants';
// biome-ignore lint/performance/noNamespaceImport: tests mock several query exports as one module
import * as queries from '@/lib/supabase/queries';
import {
  flushPromises,
  mockFalSubscribe,
  mockMistralSpeechComplete,
  mockRedisGet,
  mockRedisSet,
  mockReplicateRun,
  mockSupabaseUnauthenticatedClaimsOnce,
  mockUploadFileToR2,
  server,
} from './setup';

const {
  mockCountSavedCallVoices,
  mockGetOwnedCallVoice,
  mockSaveInworldVoice,
  mockSynthesizeInworldSpeech,
} = vi.hoisted(() => ({
  mockCountSavedCallVoices: vi.fn().mockResolvedValue(0),
  mockGetOwnedCallVoice: vi.fn(),
  mockSaveInworldVoice: vi.fn(),
  mockSynthesizeInworldSpeech: vi.fn(),
}));
vi.mock('@/lib/clone/inworld', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/clone/inworld')>()),
  saveInworldVoice: mockSaveInworldVoice,
  synthesizeInworldSpeech: mockSynthesizeInworldSpeech,
}));
vi.mock('@/lib/supabase/call-voices', () => ({
  countSavedCallVoices: mockCountSavedCallVoices,
  getOwnedCallVoice: mockGetOwnedCallVoice,
}));

// Helper function to create a minimal valid WAV header
const createWavHeader = (dataSize: number): Uint8Array => {
  const buffer = new ArrayBuffer(44);
  const view = new DataView(buffer);
  const writeString = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 44_100, true);
  view.setUint32(28, 88_200, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  return new Uint8Array(buffer);
};

// Helper function to create a mock audio file
const createMockAudioFile = (
  name = 'test-audio.wav',
  type = 'audio/wav',
  size = 1024 * 1024, // 1MB
) => {
  // Create a minimal valid WAV buffer
  // WAV files must start with "RIFF" and have "WAVE" at byte 8
  const headerSize = 44;
  const dataSize = Math.max(0, size - headerSize);

  // Create header
  const wavHeader = createWavHeader(dataSize);

  // Create padding data
  const padding = new Uint8Array(dataSize);

  // Combine header and padding
  const wavBuffer = new Uint8Array(headerSize + dataSize);
  wavBuffer.set(wavHeader, 0);
  wavBuffer.set(padding, headerSize);

  return new File([wavBuffer], name, { type });
};

// Helper function to create FormData with audio file
const createFormDataWithAudio = (
  text: string,
  audioFile: File = createMockAudioFile(),
  locale = 'en',
  enhanceReferenceAudio = false,
) => {
  const formData = new FormData();
  formData.append('text', text);
  formData.append('file', audioFile);
  formData.append('locale', locale);
  formData.append('enhanceReferenceAudio', String(enhanceReferenceAudio));
  return formData;
};

describe('Clone Voice API Route', () => {
  it('refuses to save an 11th voice before contacting a provider', async () => {
    vi.mocked(queries.hasUserPaid).mockResolvedValueOnce(true);
    mockCountSavedCallVoices.mockResolvedValueOnce(10);
    const form = createFormDataWithAudio('', createMockAudioFile(), 'en');
    form.set('saveVoiceName', 'My voice');
    form.set('voiceConsent', 'true');
    const response = await POST(
      new Request('http://localhost/api/clone-voice', {
        method: 'POST',
        body: form,
      }),
    );
    const json = await response.json();
    expect(response.status).toBe(403);
    expect(json.code).toBe('errors.savedVoiceLimitReached');
    expect(json.details).toEqual({ MAX: 10 });
    expect(mockCountSavedCallVoices).toHaveBeenCalledWith('test-user-id');
    expect(mockSaveInworldVoice).not.toHaveBeenCalled();
  });

  it.each(['en', 'pl', 'da', 'pt-PT'])(
    'creates a new Inworld call clone for %s when configured',
    async (locale) => {
      vi.mocked(queries.hasUserPaid).mockResolvedValueOnce(true);
      mockSaveInworldVoice.mockResolvedValueOnce({ id: 'reference' });
      const form = createFormDataWithAudio('', createMockAudioFile(), locale);
      form.set('saveVoiceName', 'My voice');
      form.set('voiceConsent', 'true');
      const response = await POST(
        new Request('http://localhost/api/clone-voice', {
          method: 'POST',
          body: form,
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        audioReferenceId: 'reference',
        provider: 'inworld',
      });
      expect(mockSaveInworldVoice).toHaveBeenCalledWith(
        expect.any(Buffer),
        'My voice',
        locale,
        expect.any(String),
        { removeBackgroundNoise: false },
      );
      expect(mockMistralSpeechComplete).not.toHaveBeenCalled();
      expect(mockReplicateRun).not.toHaveBeenCalled();
      expect(queries.reduceCredits).not.toHaveBeenCalled();
    },
  );

  it('asks Inworld to remove background noise when cleanup is on', async () => {
    vi.mocked(queries.hasUserPaid).mockResolvedValueOnce(true);
    mockSaveInworldVoice.mockResolvedValueOnce({ id: 'reference' });
    const form = createFormDataWithAudio('', createMockAudioFile(), 'en', true);
    form.set('saveVoiceName', 'My voice');
    form.set('voiceConsent', 'true');
    const response = await POST(
      new Request('http://localhost/api/clone-voice', {
        method: 'POST',
        body: form,
      }),
    );
    expect(response.status).toBe(200);
    expect(mockSaveInworldVoice.mock.lastCall?.[4]).toEqual({
      removeBackgroundNoise: true,
    });
    expect(mockReplicateRun).not.toHaveBeenCalled();
    expect(queries.reduceCredits).not.toHaveBeenCalled();
  });

  it('returns 503 without retrying or saving when Inworld returns a null voice', async () => {
    const { captureException, logger } = await import('@sentry/nextjs');
    vi.stubEnv('CALL_CLONE_PROVIDER', 'inworld');
    vi.stubEnv('INWORLD_API_KEY', 'test-key');
    vi.mocked(queries.hasUserPaid).mockResolvedValueOnce(true);
    const { saveInworldVoice } = await vi.importActual<
      typeof import('@/lib/clone/inworld')
    >('@/lib/clone/inworld');
    mockSaveInworldVoice.mockImplementationOnce(saveInworldVoice);
    const clone = vi.fn(() => HttpResponse.json({ voice: null }));
    server.use(
      http.post('https://api.inworld.ai/voices/v1/voices:clone', clone),
    );
    const form = createFormDataWithAudio('');
    form.set('saveVoiceName', 'My voice');
    form.set('voiceConsent', 'true');
    const response = await POST(
      new Request('http://localhost/api/clone-voice', {
        method: 'POST',
        body: form,
      }),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      details: { provider: 'Inworld' },
    });
    expect(clone).toHaveBeenCalledTimes(1);
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(mockUploadFileToR2).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('Inworld voice request failed', {
      extra: {
        errorMessage: 'Inworld returned an invalid clone response',
        status: 200,
      },
    });
  });

  it('asks for a different recording when Inworld rejects the sample', async () => {
    vi.mocked(queries.hasUserPaid).mockResolvedValueOnce(true);
    mockSaveInworldVoice.mockRejectedValueOnce(
      new InworldRequestError('Inworld voice request failed (400)', 400),
    );
    const form = createFormDataWithAudio('', createMockAudioFile(), 'en');
    form.set('saveVoiceName', 'My voice');
    form.set('voiceConsent', 'true');
    const response = await POST(
      new Request('http://localhost/api/clone-voice', {
        method: 'POST',
        body: form,
      }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('errors.providerRequestRejected');
  });

  it('rejects saving the Chatterbox English option as a call voice', async () => {
    vi.mocked(queries.hasUserPaid).mockResolvedValueOnce(true);
    const form = createFormDataWithAudio('', createMockAudioFile(), 'en-multi');
    form.set('saveVoiceName', 'My voice');
    form.set('voiceConsent', 'true');
    const response = await POST(
      new Request('http://localhost/api/clone-voice', {
        method: 'POST',
        body: form,
      }),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe(
      'errors.savedVoiceLocaleUnsupported',
    );
    expect(mockSaveInworldVoice).not.toHaveBeenCalled();
  });

  it.each([
    { paid: true, locale: 'en-multi', consent: 'true', status: 400 },
    {
      paid: false,
      locale: 'en',
      consent: 'true',
      status: 403,
    },
    {
      paid: true,
      locale: 'en',
      consent: 'false',
      status: 400,
    },
  ])(
    'rejects invalid saved voice requests: $paid $locale $consent',
    async ({ paid, locale, consent, status }) => {
      vi.mocked(queries.hasUserPaid).mockResolvedValueOnce(paid);
      const form = createFormDataWithAudio('', createMockAudioFile(), locale);
      form.set('saveVoiceName', 'My voice');
      form.set('voiceConsent', consent);
      const response = await POST(
        new Request('http://localhost/api/clone-voice', {
          method: 'POST',
          body: form,
        }),
      );
      expect(response.status).toBe(status);
      expect(mockSaveInworldVoice).not.toHaveBeenCalled();
    },
  );

  it('trims an Inworld call clone to 30 seconds rather than the speech-cloning limit', async () => {
    vi.mocked(queries.hasUserPaid).mockResolvedValueOnce(true);
    mockSaveInworldVoice.mockResolvedValueOnce({ id: 'reference' });
    const metadata = await import('music-metadata');
    vi.mocked(metadata.parseBuffer)
      .mockResolvedValueOnce({ format: { duration: 35 } } as any)
      .mockResolvedValueOnce({ format: { duration: 35 } } as any)
      .mockResolvedValueOnce({ format: { duration: 30 } } as any);
    const form = createFormDataWithAudio(
      '',
      createMockAudioFile('long.wav', 'audio/wav', 44 + 35 * 44_100 * 2),
    );
    form.set('saveVoiceName', 'My voice');
    form.set('voiceConsent', 'true');
    const response = await POST(
      new Request('http://localhost/api/clone-voice', {
        method: 'POST',
        body: form,
      }),
    );
    expect(response.status).toBe(200);
    expect(mockSaveInworldVoice.mock.calls[0][0].length).toBe(
      44 + 30 * 44_100 * 2,
    );
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(queries.hasUserPaid).mockReset().mockResolvedValue(false);

    const musicMetadata = await import('music-metadata');
    vi.spyOn(musicMetadata, 'parseBuffer').mockResolvedValue({
      format: { duration: 12 }, // Default valid duration for Voxtral
    } as any);
  });

  describe('Input Validation', () => {
    it('should return 400 when content-type is not multipart/form-data', async () => {
      const request = new Request('http://localhost/api/clone-voice', {
        body: JSON.stringify({ text: 'Hello world' }),
        headers: {
          'content-type': 'application/json',
        },
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);

      expect(json.serverMessage).toBe(
        'Content-Type must be multipart/form-data',
      );
      expect(json.code).toBe('errors.invalidContentType');
    });

    it('should return 400 when text is missing', async () => {
      const formData = new FormData();
      formData.append('file', createMockAudioFile());
      formData.append('locale', 'en');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.serverMessage).toBe(
        'Missing required parameters: text and audio file',
      );
      expect(json.code).toBe('errors.missingRequiredParameters');
    });

    it('should return 400 when audio file is missing', async () => {
      const formData = new FormData();
      formData.append('text', 'Hello world');
      formData.append('locale', 'en');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.serverMessage).toBe(
        'Missing required parameters: text and audio file',
      );
    });

    it('should return 400 when free Voxtral text exceeds 1000 characters', async () => {
      const longText = 'a'.repeat(1001);
      const formData = createFormDataWithAudio(
        longText,
        createMockAudioFile(),
        'en',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.serverMessage).toContain(
        'Text exceeds the maximum length of 1000 characters',
      );
      expect(json.code).toBe('errors.textTooLong');
      expect(json.details).toEqual({ MAX: 1000 });
    });

    it('should return 400 when paid Voxtral text exceeds 4000 characters', async () => {
      vi.mocked(queries.hasUserPaid).mockResolvedValueOnce(true);

      const longText = 'a'.repeat(4001);
      const formData = createFormDataWithAudio(
        longText,
        createMockAudioFile(),
        'en',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.serverMessage).toContain(
        'Text exceeds the maximum length of 4000 characters',
      );
      expect(json.code).toBe('errors.textTooLong');
      expect(json.details).toEqual({ MAX: 4000 });
    });

    it('should return 400 when non-Voxtral text exceeds 300 characters', async () => {
      const longText = 'a'.repeat(301);
      const formData = createFormDataWithAudio(
        longText,
        createMockAudioFile(),
        'he',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.serverMessage).toContain(
        'Text exceeds the maximum length of 300 characters',
      );
      expect(json.code).toBe('errors.textTooLong');
      expect(json.details).toEqual({ MAX: 300 });
    });

    it('should keep non-Voxtral text capped at 300 characters for paid users', async () => {
      vi.mocked(queries.hasUserPaid).mockResolvedValueOnce(true);

      const longText = 'a'.repeat(301);
      const formData = createFormDataWithAudio(
        longText,
        createMockAudioFile(),
        'he',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.serverMessage).toContain(
        'Text exceeds the maximum length of 300 characters',
      );
      expect(json.code).toBe('errors.textTooLong');
      expect(json.details).toEqual({ MAX: 300 });
    });

    it('should accept text up to 300 chars for non-Voxtral locales', async () => {
      const validText = 'a'.repeat(300); // Exactly 300 chars - at the limit
      const formData = createFormDataWithAudio(
        validText,
        createMockAudioFile(),
        'he',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      // Should not return 400 for text length validation
      // Text validation should pass; other status codes (402, 500, etc.) are acceptable
      if (response.status === 400) {
        const json = await response.json();
        expect(json.serverMessage).not.toContain(
          'Text exceeds the maximum length of 300 characters',
        );
      }
    });

    it('should accept text up to 1000 chars for free Voxtral locales', async () => {
      const validText = 'a'.repeat(1000);
      const formData = createFormDataWithAudio(
        validText,
        createMockAudioFile(),
        'en',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      // Should not return 400 for text length validation
      // Text validation should pass; other status codes (402, 500, etc.) are acceptable
      if (response.status === 400) {
        const json = await response.json();
        expect(json.serverMessage).not.toContain(
          'Text exceeds the maximum length of 1000 characters',
        );
      }
    });

    it('should accept text up to 4000 chars for paid Voxtral locales', async () => {
      vi.mocked(queries.hasUserPaid).mockResolvedValueOnce(true);

      const validText = 'a'.repeat(4000);
      const formData = createFormDataWithAudio(
        validText,
        createMockAudioFile(),
        'en',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      if (response.status === 400) {
        const json = await response.json();
        expect(json.serverMessage).not.toContain(
          'Text exceeds the maximum length of 4000 characters',
        );
      }
    });

    it('should return 400 when file type is invalid', async () => {
      const invalidFile = new File(['test'], 'test.txt', {
        type: 'text/plain',
      });
      const formData = createFormDataWithAudio(
        'Hello world',
        invalidFile,
        'en',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.serverMessage).toContain('Invalid file type.');
      expect(json.code).toBe('errors.invalidFileType');
    });

    it('should return 400 when file size exceeds limit', async () => {
      const largeFile = createMockAudioFile(
        'large.mp3',
        'audio/mpeg',
        4.5 * 1024 * 1024 + 1, // Just over 4.5MB
      );
      const formData = createFormDataWithAudio('Hello world', largeFile, 'en');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(413);
      const maxMb = (CLONING_FILE_MAX_SIZE / 1024 / 1024).toFixed(1);
      const errorMessage = `File too large. Max ${maxMb}MB allowed.`;
      expect(json.serverMessage).toBe(errorMessage);
      expect(json.code).toBe('errors.fileTooLarge');
      expect(json.details).toMatchObject({
        MAX_BYTES: CLONING_FILE_MAX_SIZE,
        MAX_MB: maxMb,
      });
    });

    it('should return 400 when Voxtral reference audio duration is too short', async () => {
      const musicMetadata = await import('music-metadata');
      vi.spyOn(musicMetadata, 'parseBuffer').mockResolvedValue({
        format: { duration: 9 }, // Less than 10 seconds
      } as any);

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.serverMessage).toBe(
        'Reference audio must be at least 10 seconds for voice cloning.',
      );
      expect(json.code).toBe('errors.audioDurationInvalidVoxtral');
      expect(json.details).toMatchObject({
        MIN: 10,
      });
    });

    it('should trim Voxtral reference audio when duration is too long', async () => {
      const musicMetadata = await import('music-metadata');
      vi.mocked(musicMetadata.parseBuffer)
        .mockResolvedValueOnce({
          format: { duration: 26 },
        } as any)
        .mockResolvedValueOnce({
          format: { duration: 26 },
        } as any)
        .mockResolvedValueOnce({
          format: { duration: 25 },
        } as any);

      const longAudioFile = createMockAudioFile(
        'long-reference.wav',
        'audio/wav',
        44 + 26 * 44_100 * 2,
      );
      const formData = createFormDataWithAudio(
        'Hello world',
        longAudioFile,
        'en',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();
      const trimmedBuffer = vi.mocked(musicMetadata.parseBuffer).mock
        .calls[2]?.[0] as Buffer;

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(trimmedBuffer.length).toBe(44 + 25 * 44_100 * 2);
    });

    it('should return 400 when audio duration cannot be determined', async () => {
      const musicMetadata = await import('music-metadata');
      vi.spyOn(musicMetadata, 'parseBuffer').mockResolvedValue({
        format: { duration: null },
      } as any);

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.serverMessage).toBe('Could not determine audio duration.');
      expect(json.code).toBe('errors.audioDurationUnknown');
    });

    it('should accept valid OGG audio when duration is available via format options', async () => {
      const musicMetadata = await import('music-metadata');
      const convertToWavModule = await import('@/lib/audio-converter');
      vi.spyOn(convertToWavModule, 'convertToWav').mockResolvedValueOnce(
        Buffer.from(await createMockAudioFile().arrayBuffer()),
      );
      vi.spyOn(musicMetadata, 'parseBuffer').mockResolvedValue({
        common: {},
        format: {
          codec: 'Opus',
          container: 'Ogg',
          duration: 12,
          hasAudio: true,
          hasVideo: false,
          numberOfChannels: 1,
          sampleRate: 48_000,
        },
        native: { vorbis: [] },
        quality: { warnings: [] },
      } as any);

      const oggFile = new File(['test'], 'normal-opus-12s.ogg', {
        type: 'audio/ogg',
      });
      const formData = createFormDataWithAudio('Hello world', oggFile, 'en');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      expect(response.status).not.toBe(400);
    });

    it('should return 400 when locale is missing', async () => {
      const formData = new FormData();
      formData.append('text', 'Hello world');
      formData.append('file', createMockAudioFile());
      // Note: locale is not appended

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.serverMessage).toBe('Missing required parameter: locale');
      expect(json.code).toBe('errors.missingLocale');
    });

    it('should return 400 when locale is unsupported for Replicate (non-English)', async () => {
      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'xyz',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.serverMessage).toContain(
        'Unsupported language for voice cloning: xyz',
      );
      expect(json.serverMessage).toContain('Supported languages are:');
      expect(json.code).toBe('errors.unsupportedLocale');
      expect(json.details).toEqual({ locale: 'xyz' });
    });

    it('should not reject valid supported locales (Spanish)', async () => {
      const formData = createFormDataWithAudio(
        'Hola mundo',
        createMockAudioFile(),
        'es',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      // Spanish is a supported locale - locale validation should pass
      // Response may be non-200 for other reasons (credits, mocking), but not 400 for locale
      if (response.status === 400) {
        const json = await response.json();
        expect(json.serverMessage).not.toContain(
          'Unsupported language for voice cloning',
        );
      }
    });

    it('should not reject valid supported locales (German)', async () => {
      const formData = createFormDataWithAudio(
        'Hallo Welt',
        createMockAudioFile(),
        'de',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      // German is a supported locale - locale validation should pass
      if (response.status === 400) {
        const json = await response.json();
        expect(json.serverMessage).not.toContain(
          'Unsupported language for voice cloning',
        );
      }
    });

    it('should not reject valid supported locales (Danish)', async () => {
      const formData = createFormDataWithAudio(
        'Hej verden',
        createMockAudioFile(),
        'da',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      // Japanese is a supported locale - locale validation should pass
      if (response.status === 400) {
        const json = await response.json();
        expect(json.serverMessage).not.toContain(
          'Unsupported language for voice cloning',
        );
      }
    });
  });

  describe('Authentication', () => {
    it('should return 401 when user is not authenticated', async () => {
      mockSupabaseUnauthenticatedClaimsOnce();

      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(401);
      expect(json.serverMessage).toBe('User not found');
    });
  });

  describe('Credit System', () => {
    it('should return 402 when user has insufficient credits', async () => {
      // Override the getCredits mock for this specific test
      vi.mocked(queries.getCredits).mockResolvedValueOnce(10);

      const formData = createFormDataWithAudio('Hello world this is a test');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(json.error).toContain('Insufficient credits');
      expect(response.status).toBe(402);
      expect(json.code).toBe('errors.insufficientCredits');
      expect(json.details).toMatchObject({
        currentCredits: 10,
      });
    });

    it('should include reference audio enhancement credits in the credit check', async () => {
      vi.mocked(queries.getCredits).mockResolvedValueOnce(200);

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(402);
      expect(json.error).toContain(
        'Insufficient credits. You need 252 credits',
      );
      expect(json.code).toBe('errors.insufficientCredits');
      expect(json.details).toEqual({
        CREDITS: 252,
        currentCredits: 200,
      });
      expect(mockFalSubscribe).not.toHaveBeenCalled();
      expect(queries.reduceCredits).not.toHaveBeenCalled();
    });

    it('should return 402 when atomic credit reservation fails after precheck', async () => {
      vi.mocked(queries.reduceCredits).mockRejectedValueOnce(
        new Error('Insufficient credits', {
          cause: queries.INSUFFICIENT_CREDITS_ERROR_CODE,
        }),
      );

      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(402);
      expect(json.code).toBe('errors.insufficientCredits');
      expect(mockMistralSpeechComplete).not.toHaveBeenCalled();
      expect(queries.restoreCredits).not.toHaveBeenCalled();
    });

    it('should allow voice cloning when user has sufficient credits', async () => {
      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.url).toBeDefined();
      expect(json.creditsUsed).toBeGreaterThan(0);
      expect(json.creditsRemaining).toBeDefined();
    });

    it('should use higher credits for voice cloning than regular generation', async () => {
      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      // Voice cloning should use 'clone' type which has higher credits
      // For 11 characters, estimate should be higher than regular voice
      expect(json.creditsUsed).toBeGreaterThanOrEqual(48); // Min credits for clone
    });
  });

  describe('Caching', () => {
    it('should return cached result without consuming credits', async () => {
      const cachedOutputUrl = 'https://files.sexyvoice.ai/cached-output.wav';

      // Mock Redis.get to return cached generated output URL for this test
      const expiresAt = Date.now() + 60_000;
      mockRedisGet.mockResolvedValueOnce({ expiresAt, url: cachedOutputUrl });

      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        creditsRemaining: 1000,
        creditsUsed: 0,
        expiresAt,
        url: cachedOutputUrl,
      });
      expect(mockUploadFileToR2).not.toHaveBeenCalled();
      expect(queries.reduceCredits).not.toHaveBeenCalled();
      expect(queries.saveAudioFile).not.toHaveBeenCalled();
    });

    it.each([
      null,
      'https://files.sexyvoice.ai/expired.wav',
      { url: 'legacy.wav' },
      { url: 'expired.wav', expiresAt: 1 },
    ])(
      'generates audio for a missing or legacy cache entry (%s)',
      async (entry) => {
        const startedAt = Date.now();
        mockRedisGet.mockResolvedValueOnce(entry);

        const formData = createFormDataWithAudio('Hello world');

        const request = new Request('http://localhost/api/clone-voice', {
          body: formData,
          method: 'POST',
        });

        const response = await POST(request);
        const json = await response.json();

        expect(response.status).toBe(200);
        expect(json.audioFileId).toBe('test-audio-file-id');
        expect(json.url).toContain('files.sexyvoice.ai');

        // Verify audio was generated and saved
        expect(queries.reduceCredits).toHaveBeenCalled();
        expect(queries.saveAudioFile).toHaveBeenCalled();

        // Generated output should still be cached
        expect(json.expiresAt).toBeGreaterThanOrEqual(
          startedAt + 29 * 86_400_000,
        );
        expect(json.expiresAt).toBeLessThanOrEqual(
          Date.now() + 29 * 86_400_000,
        );
        expect(mockRedisSet).toHaveBeenCalledWith(
          expect.stringMatching(
            /^cloned-audio-free\/en-mistral-voxtral-mini-tts-3-1-[a-f0-9]+\.wav$/,
          ),
          { url: json.url, expiresAt: json.expiresAt },
          { pxat: json.expiresAt },
        );
      },
    );

    it('returns playable audio when its history row could not be saved', async () => {
      vi.mocked(queries.saveAudioFile).mockResolvedValueOnce(undefined);
      const response = await POST(
        new Request('http://localhost/api/clone-voice', {
          body: createFormDataWithAudio('Hello world'),
          method: 'POST',
        }),
      );
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(json.creditsUsed).toBeGreaterThan(0);
      expect(json).not.toHaveProperty('audioFileId');
    });

    it('should check generated output cache using deterministic filename', async () => {
      mockRedisGet.mockResolvedValueOnce(null);

      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      expect(response.status).toBe(200);
      expect(mockRedisGet).toHaveBeenCalledWith(
        expect.stringMatching(
          /^cloned-audio-free\/en-mistral-voxtral-mini-tts-3-1-[a-f0-9]+\.wav$/,
        ),
      );
      expect(mockUploadFileToR2).toHaveBeenCalledTimes(1);
    });

    it('should upload only generated output audio when output cache misses', async () => {
      // Mock cache miss for generated output
      mockRedisGet.mockResolvedValueOnce(null);

      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      expect(response.status).toBe(200);
      // Reference audio is not uploaded; only generated output is uploaded
      expect(mockUploadFileToR2).toHaveBeenCalledTimes(1);
    });

    it('should return cached output without consuming credits or uploading output again', async () => {
      const cachedOutputUrl = 'https://files.sexyvoice.ai/cached-output.wav';

      const expiresAt = Date.now() + 60_000;
      mockRedisGet.mockResolvedValueOnce({ expiresAt, url: cachedOutputUrl });
      vi.mocked(queries.getActiveOwnedAudioFileId).mockResolvedValueOnce(
        'cached-audio-file-id',
      );

      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        audioFileId: 'cached-audio-file-id',
        creditsRemaining: 1000,
        creditsUsed: 0,
        expiresAt,
        url: cachedOutputUrl,
      });

      expect(mockRedisGet).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining('cloned-audio-free/'),
      );
      expect(queries.getActiveOwnedAudioFileId).toHaveBeenCalledWith({
        filename: expect.stringContaining('cloned-audio-free/'),
        url: cachedOutputUrl,
        userId: 'test-user-id',
      });

      // Cached generated output should be reused, so no uploads occur.
      expect(mockUploadFileToR2).not.toHaveBeenCalled();
      expect(queries.reduceCredits).not.toHaveBeenCalled();
      expect(queries.saveAudioFile).not.toHaveBeenCalled();
      expect(queries.insertUsageEvent).not.toHaveBeenCalled();
      expect(mockRedisSet).not.toHaveBeenCalled();
    });

    it('should return cached enhanced output before invoking reference enhancement', async () => {
      const cachedOutputUrl =
        'https://files.sexyvoice.ai/cached-enhanced-output.wav';

      const expiresAt = Date.now() + 60_000;
      mockRedisGet.mockResolvedValueOnce({ expiresAt, url: cachedOutputUrl });

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json).toEqual({
        creditsRemaining: 1000,
        creditsUsed: 0,
        expiresAt,
        url: cachedOutputUrl,
      });
      expect(mockFalSubscribe).not.toHaveBeenCalled();
      expect(mockUploadFileToR2).not.toHaveBeenCalled();
      expect(queries.reduceCredits).not.toHaveBeenCalled();
      expect(queries.saveAudioFile).not.toHaveBeenCalled();
    });

    it('should trim long fallback clips before invoking reference enhancement', async () => {
      const musicMetadata = await import('music-metadata');
      vi.mocked(musicMetadata.parseBuffer)
        .mockResolvedValueOnce({
          format: { duration: 61 },
        } as any)
        .mockResolvedValueOnce({
          format: { duration: 61 },
        } as any)
        .mockResolvedValueOnce({
          format: { duration: 10 },
        } as any)
        .mockResolvedValueOnce({
          format: { duration: 10 },
        } as any);

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile('long-reference.wav'),
        'he',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();
      await flushPromises();

      expect(response.status).toBe(200);
      expect(json.creditsUsed).toBe(232);
      expect(mockFalSubscribe).toHaveBeenCalled();
      expect(queries.insertUsageEvent).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          creditsUsed: 100,
          dollarAmount: 0.002_600_646,
          durationSeconds: 10,
          metadata: expect.objectContaining({
            referenceAudioTrimmed: true,
          }),
          quantity: 10,
          sourceType: 'audio_processing',
        }),
      );
    });

    it('should upload only the first 10 seconds for long fallback clips', async () => {
      const musicMetadata = await import('music-metadata');
      vi.mocked(musicMetadata.parseBuffer)
        .mockResolvedValueOnce({
          format: { duration: 30 },
        } as any)
        .mockResolvedValueOnce({
          format: { duration: 30 },
        } as any)
        .mockResolvedValueOnce({
          format: { duration: 10 },
        } as any);

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(
          'long-reference.wav',
          'audio/wav',
          44 + 30 * 44_100 * 2,
        ),
        'he',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();
      const referenceUploadCall = vi.mocked(mockUploadFileToR2).mock.calls[0];
      const uploadedReferenceBuffer = referenceUploadCall?.[1] as Buffer;

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(referenceUploadCall?.[0]).toContain('clone-voice-input/');
      expect(uploadedReferenceBuffer.length).toBe(44 + 10 * 44_100 * 2);
      expect(referenceUploadCall?.[2]).toBe('audio/wav');
    });

    it('should trim long Voxtral clips before invoking reference enhancement', async () => {
      const musicMetadata = await import('music-metadata');
      vi.mocked(musicMetadata.parseBuffer)
        .mockResolvedValueOnce({
          format: { duration: 30 },
        } as any)
        .mockResolvedValueOnce({
          format: { duration: 30 },
        } as any)
        .mockResolvedValueOnce({
          format: { duration: 25 },
        } as any)
        .mockResolvedValueOnce({
          format: { duration: 25 },
        } as any);

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(
          'long-reference.wav',
          'audio/wav',
          44 + 30 * 44_100 * 2,
        ),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();
      await flushPromises();

      expect(response.status).toBe(200);
      expect(json.creditsUsed).toBe(382);
      expect(mockFalSubscribe).toHaveBeenCalled();
      expect(queries.insertUsageEvent).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          creditsUsed: 250,
          dollarAmount: 0.002_600_646,
          durationSeconds: 25,
          metadata: expect.objectContaining({
            referenceAudioTrimmed: true,
          }),
          quantity: 25,
          sourceType: 'audio_processing',
        }),
      );
    });
  });

  describe('Voice Cloning Generation', () => {
    it('should successfully clone voice using Mistral Voxtral for English', async () => {
      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile('audio1'),
        'en',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(json.creditsUsed).toBeGreaterThan(0);
      expect(json.creditsRemaining).toBeDefined();
    });

    it('should return a translated client error for Mistral guardrail violations', async () => {
      const guardrailBody = {
        code: '1920',
        message: 'Request blocked by guardrail policy',
        object: 'error',
        param: null,
        raw_status_code: 403,
        type: 'guardrail_violation',
      };
      const guardrailError = Object.assign(
        new Error(
          `API error occurred: Status 403. Body: ${JSON.stringify(guardrailBody)}`,
        ),
        {
          body: JSON.stringify(guardrailBody),
          name: 'SDKError',
          statusCode: 403,
        },
      );
      mockMistralSpeechComplete.mockRejectedValueOnce(guardrailError);

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile('audio1'),
        'en',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(403);
      expect(json.code).toBe('errors.guardrailViolation');
      expect(json.serverMessage).toBe(
        'This request was blocked by a third-party voice cloning safety policy. Please try different text or a different reference audio.',
      );
      expect(json.details).toEqual({ provider: 'mistral' });
      expect(queries.reduceCredits).toHaveBeenCalledWith({
        amount: 132,
        userId: 'test-user-id',
      });
      expect(queries.restoreCredits).toHaveBeenCalledWith({
        amount: 132,
        userId: 'test-user-id',
      });
      expect(queries.saveAudioFile).not.toHaveBeenCalled();
    });

    it('returns a typed 503 without Sentry capture for Mistral failures', async () => {
      const { captureException, logger } = await import('@sentry/nextjs');
      const providerError = Object.assign(
        new Error(
          'API error occurred: Status 503. Body: upstream connect error or disconnect/reset before headers. reset reason: overflow',
        ),
        {
          name: 'SDKError',
          statusCode: 503,
        },
      );
      mockMistralSpeechComplete.mockRejectedValueOnce(providerError);

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile('audio1'),
        'en',
      );
      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(503);
      expect(json.error).toBe(
        'Mistral is temporarily unavailable. Please retry. (503)',
      );
      expect(json.serverMessage).toBe(
        'Mistral is temporarily unavailable. Please retry.',
      );
      expect(json.code).toBe('PROVIDER_UNAVAILABLE');
      expect(json.details).toEqual({ provider: 'Mistral' });
      expect(queries.reduceCredits).toHaveBeenCalledWith({
        amount: 132,
        userId: 'test-user-id',
      });
      expect(queries.restoreCredits).toHaveBeenCalledOnce();
      expect(queries.restoreCredits).toHaveBeenCalledWith({
        amount: 132,
        userId: 'test-user-id',
      });
      expect(queries.saveAudioFile).not.toHaveBeenCalled();
      expect(captureException).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Mistral voice cloning provider unavailable',
        expect.objectContaining({
          extra: expect.objectContaining({
            errorName: 'SDKError',
            model: 'voxtral-mini-tts-3-1',
            statusCode: 503,
          }),
        }),
      );
      expect(logger.warn).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          extra: expect.objectContaining({ text: expect.anything() }),
        }),
      );
    });

    it('returns a typed 503 and refunds credits when Mistral times out', async () => {
      const { captureException } = await import('@sentry/nextjs');
      mockMistralSpeechComplete.mockRejectedValueOnce(
        Object.assign(
          new Error('Unable to make request: TypeError: fetch failed', {
            cause: new TypeError('fetch failed', {
              cause: Object.assign(new Error('Headers Timeout Error'), {
                code: 'UND_ERR_HEADERS_TIMEOUT',
              }),
            }),
          }),
          { name: 'ConnectionError' },
        ),
      );

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile('audio1'),
        'en',
      );
      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(503);
      expect(json.code).toBe('PROVIDER_UNAVAILABLE');
      expect(json.details).toEqual({ provider: 'Mistral' });
      expect(queries.restoreCredits).toHaveBeenCalledWith({
        amount: 132,
        userId: 'test-user-id',
      });
      expect(captureException).not.toHaveBeenCalled();
    });

    it('should optionally enhance reference audio before cloning with Mistral', async () => {
      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile('audio1.wav'),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();
      await flushPromises();

      expect(response.status).toBe(200);
      expect(json.creditsUsed).toBe(252);
      expect(json.creditsRemaining).toBe(748);
      expect(mockFalSubscribe).toHaveBeenCalledWith(
        'fal-ai/deepfilternet3',
        expect.objectContaining({
          input: expect.objectContaining({
            audio_format: 'wav',
            audio_url: expect.any(File),
          }),
        }),
      );
      expect(mockUploadFileToR2).toHaveBeenCalledTimes(1);
      expect(queries.reduceCredits).toHaveBeenCalledWith({
        amount: 252,
        userId: 'test-user-id',
      });
      expect(queries.saveAudioFile).toHaveBeenCalledWith(
        expect.objectContaining({
          credits_used: 252,
          duration: '12.000',
          model: 'voxtral-mini-tts-3-1',
          usage: { creditsUsed: 252 },
        }),
      );
      expect(queries.insertUsageEvent).toHaveBeenCalledTimes(2);
      expect(queries.insertUsageEvent).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          creditsUsed: 132,
          dollarAmount: 0.000_143,
          metadata: expect.objectContaining({
            referenceAudioEnhancementRequestId: 'test-fal-request-id',
            referenceAudioProcessedMimeType: 'audio/wav',
          }),
          model: 'voxtral-mini-tts-3-1',
          quantity: 1,
          requestId: expect.any(String),
          sourceId: 'test-audio-file-id',
          sourceType: 'voice_cloning',
          unit: 'operation',
          userId: 'test-user-id',
        }),
      );
      expect(queries.insertUsageEvent).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          creditsUsed: 120,
          dollarAmount: 0.002_600_646,
          durationSeconds: 12,
          metadata: expect.objectContaining({
            locale: 'en',
            model: 'fal-ai/deepfilternet3',
            operation: 'reference_audio_enhancement',
            referenceAudioProcessedMimeType: 'audio/wav',
          }),
          model: 'fal-ai/deepfilternet3',
          quantity: 12,
          requestId: 'test-fal-request-id',
          sourceId: 'test-audio-file-id',
          sourceType: 'audio_processing',
          unit: 'secs',
        }),
      );
    });

    it('uses the estimated enhancement cost when Fal billing fails', async () => {
      server.use(
        http.get('https://api.fal.ai/v1/models/billing-events', () =>
          HttpResponse.json({ error: 'Forbidden' }, { status: 403 }),
        ),
      );
      const response = await POST(
        new Request('http://localhost/api/clone-voice', {
          body: createFormDataWithAudio(
            'Hello world',
            createMockAudioFile(),
            'en',
            true,
          ),
          method: 'POST',
        }),
      );

      expect(response.status).toBe(200);
      expect((await response.json()).creditsUsed).toBe(252);
      await vi.waitFor(() =>
        expect(queries.insertUsageEvent).toHaveBeenCalledWith(
          expect.objectContaining({
            creditsUsed: 120,
            dollarAmount: 0.012,
            durationSeconds: 12,
            sourceType: 'audio_processing',
          }),
        ),
      );
    });

    it('should apply a hard timeout to reference audio enhancement requests', async () => {
      const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
      const anySpy = vi.spyOn(AbortSignal, 'any');
      const controller = new AbortController();

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile('audio1.wav'),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
        signal: controller.signal,
      });

      const response = await POST(request);

      expect(response.status).toBe(200);
      expect(timeoutSpy).toHaveBeenCalledWith(60_000);
      expect(anySpy).toHaveBeenCalledTimes(1);
      const combinedSignals = anySpy.mock.calls[0]?.[0];
      expect(combinedSignals).toHaveLength(2);
      expect(combinedSignals?.[0]).toBe(request.signal);
      expect(combinedSignals?.[1]).toBeInstanceOf(AbortSignal);
      expect(mockFalSubscribe).toHaveBeenCalledWith(
        'fal-ai/deepfilternet3',
        expect.objectContaining({
          abortSignal: expect.any(AbortSignal),
        }),
      );
    });

    it.each([
      'ca',
      'da',
      'el',
      'fi',
      'hu',
      'ja',
      'ko',
      'no',
      'pl',
      'ro',
      'ru',
      'sv',
      'tr',
      'uk',
      'vi',
      'zh',
    ])(
      'sends %s speech and its language to Voxtral 3.1 with the Voxtral text limit',
      async (locale) => {
        const formData = createFormDataWithAudio(
          'a'.repeat(301),
          createMockAudioFile('audio1'),
          locale,
        );

        const request = new Request('http://localhost/api/clone-voice', {
          body: formData,
          method: 'POST',
        });

        const response = await POST(request);
        const json = await response.json();

        expect(response.status).toBe(200);
        expect(json.url).toContain('files.sexyvoice.ai');
        expect(json.creditsUsed).toBeGreaterThan(0);
        expect(json.creditsRemaining).toBeDefined();

        expect(mockMistralSpeechComplete).toHaveBeenCalledWith(
          expect.objectContaining({
            language: locale,
            model: 'voxtral-mini-tts-3-1',
          }),
        );
        expect(mockReplicateRun).not.toHaveBeenCalled();
      },
    );

    it('lets Voxtral follow the text when the locale is the default English', async () => {
      const response = await POST(
        new Request('http://localhost/api/clone-voice', {
          body: createFormDataWithAudio(
            'Gracias por llamar',
            createMockAudioFile(),
            'en',
          ),
          method: 'POST',
        }),
      );
      expect(response.status).toBe(200);
      expect(mockMistralSpeechComplete).toHaveBeenCalledWith(
        expect.objectContaining({ language: undefined }),
      );
    });

    it.each(['he', 'ms', 'sw', 'en-multi'])(
      'keeps %s on Chatterbox',
      async (locale) => {
        const form = createFormDataWithAudio(
          'Test speech',
          createMockAudioFile(),
          locale,
        );
        const response = await POST(
          new Request('http://localhost/api/clone-voice', {
            body: form,
            method: 'POST',
          }),
        );
        expect(response.status).toBe(200);
        expect(mockMistralSpeechComplete).not.toHaveBeenCalled();
        expect(mockReplicateRun).toHaveBeenCalledWith(
          expect.stringContaining('chatterbox-multilingual'),
          {
            input: expect.objectContaining({
              language: locale === 'en-multi' ? 'en' : locale,
            }),
          },
          expect.any(Function),
        );
      },
    );

    it('should optionally enhance reference audio before cloning with Replicate fallback locales', async () => {
      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile('audio1.wav'),
        'he',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      expect(response.status).toBe(200);
      expect(mockFalSubscribe).toHaveBeenCalledTimes(1);
      expect(mockReplicateRun).toHaveBeenCalledWith(
        expect.any(String),
        {
          input: expect.objectContaining({
            reference_audio: expect.stringContaining(
              'https://files.sexyvoice.ai/clone-voice-input/',
            ),
          }),
        },
        expect.any(Function),
      );
      expect(mockUploadFileToR2).toHaveBeenCalledTimes(2);
      expect(mockUploadFileToR2).toHaveBeenCalledWith(
        expect.stringContaining('clone-voice-input/'),
        expect.any(Buffer),
        'audio/wav',
      );
      expect(mockUploadFileToR2).toHaveBeenCalledWith(
        expect.stringContaining('cloned-audio-free/'),
        expect.anything(),
        'audio/wav',
      );
    });

    it('keeps a split emoji out of the usage preview and saves the full text', async () => {
      const prefix = 'x'.repeat(99);
      const text = `${prefix}😀`;
      const response = await POST(
        new Request('http://localhost/api/clone-voice', {
          body: createFormDataWithAudio(text),
          method: 'POST',
        }),
      );

      expect(response.status).toBe(200);
      await flushPromises();
      expect(queries.saveAudioFile).toHaveBeenCalledWith(
        expect.objectContaining({ text }),
      );
      expect(queries.insertUsageEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceType: 'voice_cloning',
          metadata: expect.objectContaining({
            textLength: text.length,
            textPreview: prefix,
          }),
        }),
      );
    });

    it('should save audio file with correct metadata', async () => {
      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      await flushPromises();

      expect(response.status).toBe(200);
      expect(queries.saveAudioFile).toHaveBeenCalledWith({
        credits_used: expect.any(Number),
        duration: '12.000',
        filename: expect.stringContaining('cloned-audio-free/'),
        isPublic: false,
        model: 'voxtral-mini-tts-3-1',
        predictionId: expect.any(String),
        text: 'Hello world',
        url: expect.stringContaining('files.sexyvoice.ai'),
        usage: { creditsUsed: 132 },
        userId: 'test-user-id',
        voiceId: '420c4014-7d6d-44ef-b87d-962a3124a170',
      });

      // Verify usage event was logged for voice cloning
      expect(queries.insertUsageEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          creditsUsed: 132,
          dollarAmount: 0.000_143,
          metadata: expect.objectContaining({
            audioDuration: 12,
            locale: 'en',
            model: 'voxtral-mini-tts-3-1',
            provider: 'mistral',
            referenceAudioEnhancementRequestId: null,
            referenceAudioFileMimeType: 'audio/wav',
            referenceAudioProcessedMimeType: 'audio/wav',
            requestId: expect.any(String),
            textLength: 11,
            textPreview: 'Hello world',
            userHasPaid: false,
          }),
          quantity: 1,
          sourceId: 'test-audio-file-id',
          sourceType: 'voice_cloning',
          unit: 'operation',
          userId: 'test-user-id',
        }),
      );
    });

    it('should handle Replicate API errors gracefully', async () => {
      const { captureException, logger } = await import('@sentry/nextjs');
      // Mock Replicate to return an error for a fallback locale
      mockReplicateRun.mockResolvedValueOnce({
        error: 'API quota exceeded',
      });

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'he',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(503);
      expect(json.error).toBe(
        'Replicate is temporarily unavailable. Please retry. (503)',
      );
      expect(json.serverMessage).toBe(
        'Replicate is temporarily unavailable. Please retry.',
      );
      expect(json.code).toBe('PROVIDER_UNAVAILABLE');
      expect(json.details).toEqual({ provider: 'Replicate' });
      expect(queries.restoreCredits).toHaveBeenCalledOnce();
      expect(captureException).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Replicate voice cloning provider failed',
        expect.objectContaining({
          extra: expect.objectContaining({
            errorMessage: 'API quota exceeded',
            language: 'he',
            locale: 'he',
          }),
        }),
      );
    });

    it('returns a typed 503 without Sentry capture for Replicate 5xx failures', async () => {
      const { captureException, logger } = await import('@sentry/nextjs');
      mockReplicateRun.mockRejectedValueOnce(
        new Error(
          'Request to https://api.replicate.com/v1/predictions failed with status 502 Bad Gateway',
        ),
      );

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'he',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(503);
      expect(json.error).toBe(
        'Replicate is temporarily unavailable. Please retry. (503)',
      );
      expect(json.code).toBe('PROVIDER_UNAVAILABLE');
      expect(json.details).toEqual({ provider: 'Replicate' });
      expect(queries.restoreCredits).toHaveBeenCalledOnce();
      expect(captureException).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Replicate voice cloning provider unavailable',
        expect.objectContaining({
          extra: expect.objectContaining({
            errorName: 'Error',
            language: 'he',
            locale: 'he',
          }),
        }),
      );
    });

    it('should handle request abortion gracefully', async () => {
      const controller = new AbortController();

      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
        signal: controller.signal,
      });

      // Abort the request
      controller.abort();

      try {
        await POST(request);
      } catch (error) {
        // AbortError is expected
        expect(error).toBeDefined();
      }
    });
  });

  describe('File Name Sanitization', () => {
    it('should sanitize filename with special characters', async () => {
      const fileWithSpecialChars = createMockAudioFile(
        'tëst-äudio!@#$%.wav',
        'audio/wav',
      );
      const formData = createFormDataWithAudio(
        'Hello world',
        fileWithSpecialChars,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      expect(response.status).toBe(200);
      // Only generated output is uploaded; reference audio is never uploaded.
      expect(mockUploadFileToR2).toHaveBeenCalledWith(
        expect.stringContaining('cloned-audio-free/'),
        expect.any(Buffer),
        'audio/wav',
      );
    });

    it('should handle filenames with unicode characters', async () => {
      const unicodeFile = createMockAudioFile('音声ファイル.wav', 'audio/wav');
      const formData = createFormDataWithAudio('Hello world', unicodeFile);

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      expect(response.status).toBe(200);
      // Unicode filenames should not affect generated output upload.
      expect(mockUploadFileToR2).toHaveBeenCalledWith(
        expect.stringContaining('cloned-audio-free/'),
        expect.any(Buffer),
        'audio/wav',
      );
    });
  });

  describe('Hash Generation', () => {
    it('should generate different hashes for different text inputs', async () => {
      const formData1 = createFormDataWithAudio('Hello world');
      const formData2 = createFormDataWithAudio('Different text');

      const request1 = new Request('http://localhost/api/clone-voice', {
        body: formData1,
        method: 'POST',
      });

      const request2 = new Request('http://localhost/api/clone-voice', {
        body: formData2,
        method: 'POST',
      });

      const response1 = await POST(request1);
      const response2 = await POST(request2);

      expect(response1.status).toBe(200);
      expect(response2.status).toBe(200);

      // Both requests should upload to different output files (different hashes)
      const putCalls = mockUploadFileToR2.mock.calls;
      const outputCalls = putCalls.filter((call) =>
        call[0].includes('cloned-audio-free/'),
      );
      expect(putCalls).toHaveLength(2);
      expect(outputCalls).toHaveLength(2);
      expect(outputCalls[0][0]).not.toBe(outputCalls[1][0]);
    });

    it('should use generated output cache key based on audio hash and text', async () => {
      const formData1 = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile('audio-1.mp3'),
      );
      const formData2 = createFormDataWithAudio(
        'Different text',
        createMockAudioFile('audio-2.mp3'),
      );

      const request1 = new Request('http://localhost/api/clone-voice', {
        body: formData1,
        method: 'POST',
      });

      const request2 = new Request('http://localhost/api/clone-voice', {
        body: formData2,
        method: 'POST',
      });

      await POST(request1);
      await POST(request2);

      const calls = mockRedisGet.mock.calls
        .map((call) => call[0])
        .filter((key) => key.startsWith('cloned-audio-free/'));

      expect(calls).toHaveLength(2);
      expect(calls[0]).toMatch(
        /^cloned-audio-free\/en-mistral-voxtral-mini-tts-3-1-[a-f0-9]+\.wav$/,
      );
      expect(calls[1]).toMatch(
        /^cloned-audio-free\/en-mistral-voxtral-mini-tts-3-1-[a-f0-9]+\.wav$/,
      );
      expect(calls[0]).not.toBe(calls[1]);
    });

    it('should use a different cache key when reference audio enhancement is enabled', async () => {
      const formData1 = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile('audio-1.wav'),
        'en',
        false,
      );
      const formData2 = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile('audio-1.wav'),
        'en',
        true,
      );

      const request1 = new Request('http://localhost/api/clone-voice', {
        body: formData1,
        method: 'POST',
      });

      const request2 = new Request('http://localhost/api/clone-voice', {
        body: formData2,
        method: 'POST',
      });

      await POST(request1);
      await POST(request2);

      const calls = mockRedisGet.mock.calls
        .map((call) => call[0])
        .filter((key) => key.startsWith('cloned-audio-free/'));

      expect(calls).toHaveLength(2);
      expect(calls[0]).not.toBe(calls[1]);
    });
  });

  describe('Error Handling', () => {
    it('returns a typed 400 without Sentry capture for direct WebM uploads', async () => {
      const { captureException } = await import('@sentry/nextjs');
      const convertToWavModule = await import('@/lib/audio-converter');
      const convertSpy = vi.spyOn(convertToWavModule, 'convertToWav');
      const webmFile = new File(['webm'], 'microphone-recording.webm', {
        type: 'video/webm',
      });

      const formData = createFormDataWithAudio('Hello world', webmFile, 'en');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.code).toBe('errors.audioConversionRequiredWebm');
      expect(json.serverMessage).toContain(
        'WebM audio must be converted to WAV on the client before uploading.',
      );
      expect(convertSpy).not.toHaveBeenCalled();
      expect(captureException).not.toHaveBeenCalled();
    });

    it('should return 400 without logging to Sentry when audio decoding fails for non-English', async () => {
      const { captureException } = await import('@sentry/nextjs');
      // Mock convertToWav to throw an error for multilingual
      const convertToWavModule = await import('@/lib/audio-converter');
      vi.spyOn(convertToWavModule, 'convertToWav').mockRejectedValueOnce(
        new convertToWavModule.AudioDecodeError(
          'mp3',
          new Error('mpg123-decoder: -1 MPG123_ERR'),
        ),
      );

      const formData = createFormDataWithAudio(
        'Hola mundo',
        createMockAudioFile('test.mp3', 'audio/mpeg'),
        'es',
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(400);
      expect(json.error).toBeDefined();
      expect(json.error).toContain('Failed to convert audio format to WAV');
      expect(json.code).toBe('errors.audioConversionFailed');
      expect(captureException).not.toHaveBeenCalled();
    });

    it('should handle general errors and return 500', async () => {
      // Mock getCredits to throw an error
      vi.mocked(queries.getCredits).mockRejectedValueOnce(
        new Error('Database connection failed'),
      );

      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json.error).toBeDefined();
      expect(json.error).toBe(
        'An unexpected error occurred while cloning voice. Please try again.',
      );
      expect(json.serverMessage).toBe(
        'An unexpected error occurred while cloning voice. Please try again.',
      );
      expect(json.code).toBe('errors.internalError');
    });

    it('should log unexpected errors to Sentry', async () => {
      const { captureException } = await import('@sentry/nextjs');

      vi.mocked(queries.getCredits).mockRejectedValueOnce(
        new Error('Database connection failed'),
      );
      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      await POST(request);

      expect(captureException).toHaveBeenCalled();
    });

    it('does not log expected fal.ai validation failures to Sentry when falling back to original audio', async () => {
      const { captureException } = await import('@sentry/nextjs');
      const validationError = new Error('Unprocessable Entity');
      validationError.name = 'ValidationError';
      mockFalSubscribe.mockRejectedValueOnce(validationError);

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(captureException).not.toHaveBeenCalled();
    });

    it('logs generic validation failures to Sentry when enhancement falls back', async () => {
      const { captureException } = await import('@sentry/nextjs');
      const validationError = new Error('Invalid local state');
      validationError.name = 'ValidationError';
      mockFalSubscribe.mockRejectedValueOnce(validationError);

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(captureException).toHaveBeenCalledWith(
        validationError,
        expect.objectContaining({
          extra: expect.objectContaining({
            locale: 'en',
          }),
        }),
      );
    });

    it('does not log expected fal.ai timeout failures to Sentry when falling back to original audio', async () => {
      const { captureException } = await import('@sentry/nextjs');
      const timeoutError = new Error(
        'The operation was aborted due to timeout',
      );
      timeoutError.name = 'TimeoutError';
      mockFalSubscribe.mockRejectedValueOnce(timeoutError);

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(captureException).not.toHaveBeenCalled();
    });

    it('does not log fal.ai enhanced audio download 5xx failures to Sentry', async () => {
      const { captureException } = await import('@sentry/nextjs');
      server.use(
        http.get('https://fal-cdn.com/test-enhanced-audio.wav', () =>
          HttpResponse.text('provider unavailable', { status: 500 }),
        ),
      );

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(captureException).not.toHaveBeenCalled();
    });

    it('should handle R2 storage upload failures', async () => {
      // Mock uploadFileToR2 to throw an error
      mockUploadFileToR2.mockRejectedValueOnce(
        new Error('Storage quota exceeded'),
      );

      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(500);
      expect(json.error).toBeDefined();
    });

    it('should fall back to original audio when reference audio enhancement fails', async () => {
      mockFalSubscribe.mockRejectedValueOnce(new Error('enhancer unavailable'));

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();
      await flushPromises();

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(json.creditsUsed).toBe(132);
      expect(queries.reduceCredits).toHaveBeenCalledWith({
        amount: 252,
        userId: 'test-user-id',
      });
      expect(queries.restoreCredits).toHaveBeenCalledWith({
        amount: 120,
        userId: 'test-user-id',
      });
      expect(queries.saveAudioFile).toHaveBeenCalledWith(
        expect.objectContaining({
          usage: { creditsUsed: 132 },
        }),
      );
    });

    it('should fall back to original audio when enhanced audio download exceeds the size limit', async () => {
      server.use(
        http.get('https://fal-cdn.com/test-enhanced-audio.wav', () =>
          HttpResponse.arrayBuffer(new ArrayBuffer(1024), {
            headers: {
              'Content-Length': String(51 * 1024 * 1024),
              'Content-Type': 'audio/wav',
            },
          }),
        ),
      );

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(queries.reduceCredits).toHaveBeenCalled();
    });

    it('should fall back to original audio when enhanced audio download is not an audio content type', async () => {
      server.use(
        http.get('https://fal-cdn.com/test-enhanced-audio.wav', () =>
          HttpResponse.text('not audio', {
            headers: {
              'Content-Type': 'text/plain',
            },
          }),
        ),
      );

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(queries.reduceCredits).toHaveBeenCalled();
    });

    it('should fall back to original audio when reference audio enhancement returns an untrusted URL', async () => {
      mockFalSubscribe.mockResolvedValueOnce({
        data: {
          audio_file: {
            content_type: 'audio/wav',
            url: 'https://example.com/enhanced-audio.wav',
          },
        },
        requestId: 'test-fal-request-id',
      });

      const formData = createFormDataWithAudio(
        'Hello world',
        createMockAudioFile(),
        'en',
        true,
      );

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      const json = await response.json();

      expect(response.status).toBe(200);
      expect(json.url).toContain('files.sexyvoice.ai');
      expect(queries.reduceCredits).toHaveBeenCalled();
    });
  });

  describe('Analytics Integration', () => {
    it('should track voice cloning event with PostHog', async () => {
      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      expect(response.status).toBe(200);
      await flushPromises();
      const capture = vi.mocked(PostHogClient).mock.results.at(-1)
        ?.value.capture;
      expect(capture).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          event: 'clone-voice',
          properties: expect.objectContaining({
            product: 'clone',
            textLength: 11,
          }),
        }),
      );
      expect(JSON.stringify(capture.mock.calls)).not.toMatch(
        /Hello world|textPreview|generatedAudioUrl|https?:/,
      );
    });

    it('should track cached result with PostHog without credit usage', async () => {
      const cachedUrl = 'https://example.com/cached-clone-audio.wav';
      const expiresAt = Date.now() + 60_000;
      mockRedisGet.mockResolvedValueOnce({ expiresAt, url: cachedUrl });

      const formData = createFormDataWithAudio('Hello world');

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);

      expect(response.status).toBe(200);
      expect(
        vi.mocked(PostHogClient).mock.results.at(-1)?.value.capture,
      ).toHaveBeenCalledExactlyOnceWith({
        event: 'clone-voice',
        distinctId: 'test-user-id',
        properties: { product: 'clone', cached: true, credits_used: 0 },
      });
    });
  });

  describe('Supported Audio Formats', () => {
    it('should accept WAV files', async () => {
      const wavFile = createMockAudioFile('test.wav', 'audio/wav');
      const formData = createFormDataWithAudio('Hello world', wavFile);

      const request = new Request('http://localhost/api/clone-voice', {
        body: formData,
        method: 'POST',
      });

      const response = await POST(request);
      expect(response.status).toBe(200);
    });
  });
});

describe('Integration Tests', () => {
  it('should complete full voice cloning flow', async () => {
    const formData = new FormData();
    formData.append('text', 'Hello world');

    const audioFile = createMockAudioFile();
    formData.append('file', audioFile);
    formData.append('locale', 'en');

    const request = new Request('http://localhost/api/clone-voice', {
      body: formData,
      method: 'POST',
    });

    const response = await POST(request);
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.url).toBeTruthy();
    expect(json.creditsUsed).toBeGreaterThan(0);
    expect(json.creditsRemaining).toBeDefined();
  });
});

describe('Saved voice generation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const savedVoiceId = '11111111-1111-4111-8111-111111111111';
  const savedVoice = {
    id: savedVoiceId,
    locale: 'de',
    name: 'My voice',
    provider: 'inworld',
    sample_url: null,
    voice_id: 'inworld-voice',
  };
  const postSavedVoice = (
    text: string,
    id = savedVoiceId,
    locale = 'en',
    consent = 'true',
  ) => {
    const form = new FormData();
    form.append('text', text);
    form.append('locale', locale);
    form.append('savedVoiceId', id);
    form.append('voiceConsent', consent);
    return POST(
      new Request('http://localhost/api/clone-voice', {
        body: form,
        method: 'POST',
      }),
    );
  };

  it('speaks with an owned Inworld voice in the chosen language', async () => {
    mockGetOwnedCallVoice.mockResolvedValueOnce(savedVoice);
    mockSynthesizeInworldSpeech.mockResolvedValueOnce(
      Buffer.from(createWavHeader(0)),
    );

    const response = await postSavedVoice('Hello world', savedVoiceId, 'es');
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.audioFileId).toBe('test-audio-file-id');
    expect(json.creditsUsed).toBe(132);
    expect(mockGetOwnedCallVoice).toHaveBeenCalledWith(
      savedVoiceId,
      'test-user-id',
    );
    expect(mockSynthesizeInworldSpeech).toHaveBeenCalledWith(
      'inworld-voice',
      'Hello world',
      'es',
    );
    expect(mockMistralSpeechComplete).not.toHaveBeenCalled();
    expect(queries.reduceCredits).toHaveBeenCalledWith({
      amount: 132,
      userId: 'test-user-id',
    });
    expect(mockUploadFileToR2).toHaveBeenCalledWith(
      expect.stringMatching(/^cloned-audio\/es-inworld-inworld-tts-2-.+\.mp3$/),
      expect.any(Buffer),
      'audio/mpeg',
    );
    await flushPromises();
    expect(queries.saveAudioFile).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'inworld-tts-2' }),
    );
  });

  it.each([
    { inworld: 503, status: 503, code: 'PROVIDER_UNAVAILABLE' },
    { inworld: 429, status: 503, code: 'PROVIDER_UNAVAILABLE' },
    { inworld: 400, status: 400, code: 'errors.providerRequestRejected' },
    { inworld: 403, status: 500, code: 'errors.internalError' },
  ])(
    'answers an Inworld $inworld with $status $code and refunds',
    async ({ inworld, status, code }) => {
      mockGetOwnedCallVoice.mockResolvedValueOnce(savedVoice);
      mockSynthesizeInworldSpeech.mockRejectedValueOnce(
        new InworldRequestError('Inworld voice request failed', inworld),
      );

      const response = await postSavedVoice('Hello world', savedVoiceId, 'es');
      const json = await response.json();

      expect(response.status).toBe(status);
      expect(json.code).toBe(code);
      if (status === 503) expect(json.details).toEqual({ provider: 'Inworld' });
      expect(queries.restoreCredits).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 132, userId: 'test-user-id' }),
      );
      expect(mockUploadFileToR2).not.toHaveBeenCalled();
    },
  );

  it('speaks a regional accent with a saved Inworld voice', async () => {
    mockGetOwnedCallVoice.mockResolvedValueOnce(savedVoice);
    mockSynthesizeInworldSpeech.mockResolvedValueOnce(Buffer.from('mp3'));

    const response = await postSavedVoice('Olá', savedVoiceId, 'pt-PT');

    expect(response.status).toBe(200);
    expect(mockSynthesizeInworldSpeech).toHaveBeenCalledWith(
      'inworld-voice',
      'Olá',
      'pt-PT',
    );
  });

  it('keeps regional accents out of one-off clones', async () => {
    const response = await POST(
      new Request('http://localhost/api/clone-voice', {
        body: createFormDataWithAudio('Olá', createMockAudioFile(), 'pt-PT'),
        method: 'POST',
      }),
    );

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('errors.unsupportedLocale');
    expect(queries.reduceCredits).not.toHaveBeenCalled();
  });

  it('rejects a language an Inworld voice cannot speak', async () => {
    mockGetOwnedCallVoice.mockResolvedValueOnce(savedVoice);

    const response = await postSavedVoice(
      'Hello world',
      savedVoiceId,
      'en-multi',
    );

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe(
      'errors.savedVoiceLocaleUnsupported',
    );
    expect(mockSynthesizeInworldSpeech).not.toHaveBeenCalled();
  });

  it('returns 404 without charging for a voice the user does not own', async () => {
    mockGetOwnedCallVoice.mockResolvedValueOnce(null);

    const response = await postSavedVoice('Hello world');

    expect(response.status).toBe(404);
    expect((await response.json()).code).toBe('errors.savedVoiceNotFound');
    expect(queries.reduceCredits).not.toHaveBeenCalled();
  });

  it("rejects text over Inworld's 2,000-character limit", async () => {
    mockGetOwnedCallVoice.mockResolvedValueOnce(savedVoice);

    const response = await postSavedVoice('a'.repeat(2001));
    const json = await response.json();

    expect(response.status).toBe(400);
    expect(json.code).toBe('errors.textTooLong');
    expect(json.details).toEqual({ MAX: 2000 });
    expect(mockSynthesizeInworldSpeech).not.toHaveBeenCalled();
  });

  it('requires permission to use the saved voice before loading it', async () => {
    const response = await postSavedVoice(
      'Hello world',
      savedVoiceId,
      'en',
      'false',
    );

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe('errors.voiceConsentRequired');
    expect(mockGetOwnedCallVoice).not.toHaveBeenCalled();
    expect(queries.reduceCredits).not.toHaveBeenCalled();
  });

  it('rejects a saved voice ID that is not a UUID', async () => {
    const response = await postSavedVoice('Hello world', 'not-a-uuid');

    expect(response.status).toBe(400);
    expect(mockGetOwnedCallVoice).not.toHaveBeenCalled();
  });
});
