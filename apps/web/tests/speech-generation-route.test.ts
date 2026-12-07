import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET, POST } from '@/app/api/internal/speech-generation-jobs/route';
import { inngest } from '@/lib/inngest/client';
import { speechGenerationJobKey } from '@/lib/speech-generation/preview';
import { signJobDownload } from '@/lib/speech-generation/storage';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { getVoiceByIdAdmin } from '@/lib/supabase/queries';
import { resolveDbModelIds } from '@/lib/tts/model-catalog';

const { insert, read } = vi.hoisted(() => ({
  insert: vi.fn(),
  read: vi.fn(),
}));

vi.unmock('@/lib/inngest/client');
vi.mock(
  'next/server',
  async (importOriginal) =>
    await importOriginal<typeof import('next/server')>(),
);
vi.mock('@/lib/speech-generation/storage', () => ({
  signJobDownload: vi.fn(),
}));
vi.mock('@/lib/supabase/auth', () => ({ getVerifiedClaims: vi.fn() }));
vi.mock('@/lib/supabase/queries', () => ({ getVoiceByIdAdmin: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => ({ insert }) }),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: read }) }),
    }),
  }),
}));

const id = '10000000-0000-4000-8000-000000000001';
const userId = '10000000-0000-4000-8000-000000000002';
const voiceId = '10000000-0000-4000-8000-000000000003';
const script = 'Estas son las tareas abiertas para esta semana.';
const language = 'es';
const url = 'http://localhost/api/internal/speech-generation-jobs';
const queuedJob = {
  language,
  script,
  status: 'queued',
  style: null,
  voice_id: voiceId,
};

const submit = (overrides: { script?: string; style?: string } = {}) =>
  POST(
    new Request(url, {
      method: 'POST',
      body: JSON.stringify({ id, language, script, voiceId, ...overrides }),
    }),
  );
const status = () => GET(new Request(`${url}?id=${id}`));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('SPEECH_GENERATION_TEST_USER_IDS', userId);
  vi.mocked(getVerifiedClaims).mockResolvedValue({
    sub: userId,
  } as Awaited<ReturnType<typeof getVerifiedClaims>>);
  vi.mocked(getVoiceByIdAdmin).mockResolvedValue({
    id: voiceId,
    language,
    model: 'gpro38',
    name: 'kore',
  });
  insert.mockResolvedValue({ error: null });
  read.mockResolvedValue({ data: null, error: null });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('internal speech generation endpoint', () => {
  it('retries an unacknowledged dispatch with the same event ID', async () => {
    const send = vi
      .spyOn(inngest, 'send')
      .mockRejectedValueOnce(new Error('Could not reach Inngest'))
      .mockResolvedValueOnce({ ids: ['event-id'] });

    expect((await submit()).status).toBe(503);
    expect(insert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        id,
        script,
        user_id: userId,
        voice_id: voiceId,
      }),
    );

    read.mockResolvedValueOnce({
      data: queuedJob,
      error: null,
    });
    const response = await submit();
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ id, status: 'queued' });
    expect(insert).toHaveBeenCalledOnce();
    const event = expect.objectContaining({
      name: 'speech/generation.requested',
      id: `speech-generation-${id}`,
      data: { jobId: id },
    });
    expect(send).toHaveBeenNthCalledWith(1, event);
    expect(send).toHaveBeenNthCalledWith(2, event);
  });

  it('rejects a reused ID with a different script', async () => {
    const send = vi.spyOn(inngest, 'send').mockResolvedValue({ ids: [] });
    read.mockResolvedValueOnce({
      data: { ...queuedJob, script: 'A different script.' },
      error: null,
    });

    expect((await submit()).status).toBe(409);
    expect(insert).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('returns an existing running job without dispatching again', async () => {
    const send = vi.spyOn(inngest, 'send').mockResolvedValue({ ids: [] });
    read.mockResolvedValueOnce({
      data: { ...queuedJob, status: 'running' },
      error: null,
    });

    const response = await submit();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ id, status: 'running' });
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['gpro38', 'xai', ...resolveDbModelIds('orpheus')])(
    'queues a public catalog voice stored as %s',
    async (model) => {
      vi.spyOn(inngest, 'send').mockResolvedValue({ ids: ['event-id'] });
      vi.mocked(getVoiceByIdAdmin).mockResolvedValueOnce({
        id: voiceId,
        language,
        model,
        name: 'catalog-voice',
      });

      expect((await submit()).status).toBe(202);
      expect(insert).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          language,
          model,
          voice_name: 'catalog-voice',
        }),
      );
    },
  );

  it.each(['uncatalogued/model', 'gpro', 'gpro31'])(
    'rejects unsupported voice model %s before queuing',
    async (model) => {
      const send = vi.spyOn(inngest, 'send').mockResolvedValue({ ids: [] });
      vi.mocked(getVoiceByIdAdmin).mockResolvedValueOnce({
        id: voiceId,
        language,
        model,
        name: 'kore',
      });

      expect((await submit()).status).toBe(400);
      expect(insert).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('rejects an oversized Grok delivery span and Gemini-only style', async () => {
    vi.mocked(getVoiceByIdAdmin).mockResolvedValue({
      id: voiceId,
      language,
      model: 'xai',
      name: 'eve',
    });

    expect(
      (await submit({ script: `<whisper>${'word '.repeat(205)}</whisper>` }))
        .status,
    ).toBe(400);
    expect((await submit({ style: 'As a radio host' })).status).toBe(400);
    expect(insert).not.toHaveBeenCalled();
  });

  it('hides jobs from accounts without a visible row', async () => {
    expect((await status()).status).toBe(404);
    expect(signJobDownload).not.toHaveBeenCalled();
  });

  it('serves the transcript and a signed download for a completed job', async () => {
    const downloadUrl = 'https://example.com/speech.mp3';
    vi.mocked(signJobDownload).mockResolvedValue(downloadUrl);
    read.mockResolvedValueOnce({
      data: { id, language, script, status: 'succeeded' },
      error: null,
    });

    const response = await status();
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual({
      downloadUrl,
      id,
      language,
      status: 'succeeded',
      transcript: script,
    });
    expect(signJobDownload).toHaveBeenCalledExactlyOnceWith(
      speechGenerationJobKey(id, 'speech.mp3'),
    );
  });

  it('keeps the endpoint disabled in production', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    expect((await submit()).status).toBe(404);
    expect((await status()).status).toBe(404);
    expect(insert).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
});
