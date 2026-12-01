import { InngestTestEngine } from '@inngest/test';
import { NonRetriableError } from 'inngest';
import { StepOpCode } from 'inngest/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getAudioDuration } from '@/lib/audio';
import { speechRenderRequested } from '@/lib/inngest/client';
import { renderSpeech } from '@/lib/inngest/speech-render';
import {
  encodeSpeechRender,
  MAX_SPEECH_RENDER_PCM_BYTES,
} from '@/lib/speech-render/encode';
import { speechRenderKey } from '@/lib/speech-render/preview';
import { renderSpeechSegment } from '@/lib/speech-render/render-segment';
import { getRenderAudio, putRenderAudio } from '@/lib/speech-render/storage';

vi.unmock('@/lib/inngest/client');
vi.unmock('music-metadata');

const { claimJob, eq, or, readJob, updateJob } = vi.hoisted(() => ({
  claimJob: vi.fn(),
  eq: vi.fn(),
  or: vi.fn(),
  readJob: vi.fn(),
  updateJob: vi.fn(),
}));

vi.mock('@/lib/speech-render/render-segment', () => ({
  renderSpeechSegment: vi.fn(),
}));
vi.mock('@/lib/speech-render/storage', () => ({
  getRenderAudio: vi.fn(),
  putRenderAudio: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: readJob,
          single: async () => ({
            data: {
              language: 'en',
              model: 'gpro31',
              script: [
                'The first paragraph. '.repeat(21),
                'The middle paragraph. '.repeat(20),
                'The final paragraph. '.repeat(21),
              ].join('\n'),
              style: null,
              voice_name: 'kore',
            },
            error: null,
          }),
        }),
      }),
      update: (job: unknown) => {
        updateJob(job);
        const query = {
          eq: (column: string, value: string) => {
            eq(column, value);
            return query;
          },
          or,
          select: () => ({ maybeSingle: claimJob }),
          error: null,
        };
        return query;
      },
    }),
  }),
}));

const jobId = '10000000-0000-4000-8000-000000000001';
const userId = '10000000-0000-4000-8000-000000000002';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('SPEECH_RENDER_TEST_USER_IDS', userId);
});
afterEach(() => vi.unstubAllEnvs());

describe('speech render workflow', () => {
  it('claims a queued job for the current run', async () => {
    readJob.mockResolvedValueOnce({
      data: { user_id: userId, status: 'queued', run_id: null },
      error: null,
    });
    claimJob.mockResolvedValueOnce({ data: { id: jobId }, error: null });

    const claim = await new InngestTestEngine({
      function: renderSpeech,
      events: [speechRenderRequested.create({ jobId })],
    }).executeStep('claim');

    expect(claim.result).toBe(true);
    expect(updateJob).toHaveBeenCalledExactlyOnceWith({
      status: 'running',
      run_id: claim.ctx.runId,
    });
    expect(eq).toHaveBeenNthCalledWith(1, 'id', jobId);
    expect(eq).toHaveBeenNthCalledWith(2, 'status', 'queued');
  });

  it('leaves a job claimed by another run alone', async () => {
    readJob.mockResolvedValueOnce({
      data: { user_id: userId, status: 'running', run_id: 'different-run' },
      error: null,
    });

    const result = await new InngestTestEngine({
      function: renderSpeech,
      events: [speechRenderRequested.create({ jobId })],
    }).executeStep('claim');

    expect(result.result).toBe(false);
    expect(updateJob).not.toHaveBeenCalled();
  });

  it('releases an unclaimed job on failure without matching another run', async () => {
    const failedRunId = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
    or.mockReturnValue({ error: null });
    const onFailure = renderSpeech.opts.onFailure;
    if (!onFailure) throw new Error('Speech render failure handler is missing');
    const context = {
      event: {
        data: {
          event: speechRenderRequested.create({ jobId }),
          run_id: failedRunId,
        },
      },
      step: {
        run: async (_: string, execute: () => Promise<void>) => execute(),
      },
    } as unknown as Parameters<typeof onFailure>[0];

    await onFailure(context);

    expect(updateJob).toHaveBeenCalledExactlyOnceWith({ status: 'failed' });
    expect(eq).toHaveBeenCalledExactlyOnceWith('id', jobId);
    expect(or).toHaveBeenCalledExactlyOnceWith(
      `and(status.eq.queued,run_id.is.null),and(status.eq.running,run_id.eq.${failedRunId})`,
    );
  });

  it('resumes a failed middle segment and encodes a four-minute MP3', async () => {
    const firstKey = speechRenderKey(jobId, 'segments/0.pcm');
    const pcm = Buffer.alloc(24_000 * 2 * 80);
    vi.mocked(renderSpeechSegment)
      .mockRejectedValueOnce(new Error('Temporary provider failure'))
      .mockResolvedValue(pcm);
    vi.mocked(getRenderAudio).mockResolvedValue(pcm);

    const options = (): ConstructorParameters<typeof InngestTestEngine>[0] => ({
      function: renderSpeech,
      events: [speechRenderRequested.create({ jobId })],
      steps: [
        { id: 'claim', handler: () => true },
        {
          id: 'count-segments',
          handler: () => ({ count: 3, createdAt: '2026-11-28T12:00:00Z' }),
        },
        { id: 'render-segment-0', handler: () => firstKey },
      ],
    });

    const middleStep = 'render-segment-1';
    const failed = await new InngestTestEngine(options()).executeStep(
      middleStep,
    );
    expect(failed.error).toMatchObject({
      message: 'Temporary provider failure',
    });
    expect(updateJob).not.toHaveBeenCalled();
    expect(renderSpeechSegment).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        text: expect.stringMatching(/^The middle paragraph/),
      }),
    );
    const [failedInput] = vi.mocked(renderSpeechSegment).mock.calls[0] ?? [];
    vi.mocked(renderSpeechSegment).mockClear();

    const retried = await new InngestTestEngine(options()).executeStep(
      middleStep,
    );
    const middleKey = speechRenderKey(jobId, 'segments/1.pcm');
    expect(retried.error).toBeUndefined();
    expect(retried.result).toBe(pcm.length);
    expect(renderSpeechSegment).toHaveBeenCalledExactlyOnceWith(failedInput);
    vi.mocked(renderSpeechSegment).mockClear();

    const completionOptions = options();
    const finished = await new InngestTestEngine({
      ...completionOptions,
      steps: [
        ...(completionOptions.steps ?? []),
        { id: middleStep, handler: () => pcm.length },
      ],
    }).execute({ disableImmediateExecution: true });
    expect(finished.error).toBeUndefined();
    expect(finished.result).toMatchObject({ durationSeconds: 240 });
    expect(renderSpeechSegment).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        text: expect.stringMatching(/^The final paragraph/),
      }),
    );
    expect(getRenderAudio).toHaveBeenNthCalledWith(1, firstKey);
    expect(getRenderAudio).toHaveBeenNthCalledWith(2, middleKey);
    expect(getRenderAudio).toHaveBeenNthCalledWith(
      3,
      speechRenderKey(jobId, 'segments/2.pcm'),
    );
    expect(updateJob).toHaveBeenCalledWith({ status: 'succeeded' });

    const [key, audio, mimeType] =
      vi.mocked(putRenderAudio).mock.calls.at(-1) ?? [];
    expect(key).toBe(speechRenderKey(jobId, 'speech.mp3'));
    expect(mimeType).toBe('audio/mpeg');
    expect(
      await getAudioDuration(Buffer.from(audio ?? []), 'audio/mpeg'),
    ).toBeCloseTo(240, 0);
  });

  it('stops synthesis at the segment that exceeds the duration limit', async () => {
    vi.mocked(renderSpeechSegment).mockResolvedValue(Buffer.alloc(4));
    const limited = await new InngestTestEngine({
      function: renderSpeech,
      events: [speechRenderRequested.create({ jobId })],
      steps: [
        { id: 'claim', handler: () => true },
        {
          id: 'count-segments',
          handler: () => ({ count: 3, createdAt: '2026-11-28T12:00:00Z' }),
        },
        {
          id: 'render-segment-0',
          handler: () => MAX_SPEECH_RENDER_PCM_BYTES - 2,
        },
      ],
    }).executeStep('render-segment-1');

    expect(limited.step.op).toBe(StepOpCode.StepFailed);
    expect(limited.error).toMatchObject({
      message: 'Speech render exceeds eight minutes',
    });
    expect(renderSpeechSegment).toHaveBeenCalledOnce();
    expect(putRenderAudio).not.toHaveBeenCalled();
    expect(getRenderAudio).not.toHaveBeenCalled();
  });

  it('treats invalid stored PCM as a terminal assembly error', async () => {
    async function* invalidSegments() {
      yield Buffer.alloc(3);
    }

    await expect(encodeSpeechRender(invalidSegments())).rejects.toBeInstanceOf(
      NonRetriableError,
    );
  });
});
