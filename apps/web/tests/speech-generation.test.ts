import { InngestTestEngine } from '@inngest/test';
import { NonRetriableError } from 'inngest';
import { StepOpCode } from 'inngest/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getAudioDuration } from '@/lib/audio';
import { speechGenerationRequested } from '@/lib/inngest/client';
import { runSpeechGenerationJob } from '@/lib/inngest/speech-generation';
import {
  encodeSpeechMp3,
  MAX_SPEECH_GENERATION_PCM_BYTES,
} from '@/lib/speech-generation/encode';
import { generateSpeechSegment } from '@/lib/speech-generation/generate-segment';
import { speechGenerationJobKey } from '@/lib/speech-generation/preview';
import { getJobAudio, putJobAudio } from '@/lib/speech-generation/storage';

vi.unmock('@/lib/inngest/client');
vi.unmock('music-metadata');

const { claimJob, eq, or, readJob, updateJob } = vi.hoisted(() => ({
  claimJob: vi.fn(),
  eq: vi.fn(),
  or: vi.fn(),
  readJob: vi.fn(),
  updateJob: vi.fn(),
}));

vi.mock('@/lib/speech-generation/generate-segment', () => ({
  generateSpeechSegment: vi.fn(),
}));
vi.mock('@/lib/speech-generation/storage', () => ({
  getJobAudio: vi.fn(),
  putJobAudio: vi.fn(),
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
              model: 'gpro38',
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
  vi.stubEnv('SPEECH_GENERATION_TEST_USER_IDS', userId);
});
afterEach(() => vi.unstubAllEnvs());

describe('speech generation workflow', () => {
  it('claims a queued job for the current run', async () => {
    readJob.mockResolvedValueOnce({
      data: { user_id: userId, status: 'queued', run_id: null },
      error: null,
    });
    claimJob.mockResolvedValueOnce({ data: { id: jobId }, error: null });

    const claim = await new InngestTestEngine({
      function: runSpeechGenerationJob,
      events: [speechGenerationRequested.create({ jobId })],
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
      function: runSpeechGenerationJob,
      events: [speechGenerationRequested.create({ jobId })],
    }).executeStep('claim');

    expect(result.result).toBe(false);
    expect(updateJob).not.toHaveBeenCalled();
  });

  it('releases an unclaimed job on failure without matching another run', async () => {
    const failedRunId = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
    or.mockReturnValue({ error: null });
    const onFailure = runSpeechGenerationJob.opts.onFailure;
    if (!onFailure)
      throw new Error('Speech generation failure handler is missing');
    const context = {
      event: {
        data: {
          event: speechGenerationRequested.create({ jobId }),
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
    const firstKey = speechGenerationJobKey(jobId, 'segments/0.pcm');
    const pcm = Buffer.alloc(24_000 * 2 * 80);
    vi.mocked(generateSpeechSegment)
      .mockRejectedValueOnce(new Error('Temporary provider failure'))
      .mockResolvedValue(pcm);
    vi.mocked(getJobAudio).mockResolvedValue(pcm);

    const options = (): ConstructorParameters<typeof InngestTestEngine>[0] => ({
      function: runSpeechGenerationJob,
      events: [speechGenerationRequested.create({ jobId })],
      steps: [
        { id: 'claim', handler: () => true },
        {
          id: 'count-segments',
          handler: () => ({ count: 3, createdAt: '2026-11-28T12:00:00Z' }),
        },
        { id: 'generate-segment-0', handler: () => firstKey },
      ],
    });

    const middleStep = 'generate-segment-1';
    const failed = await new InngestTestEngine(options()).executeStep(
      middleStep,
    );
    expect(failed.error).toMatchObject({
      message: 'Temporary provider failure',
    });
    expect(updateJob).not.toHaveBeenCalled();
    expect(generateSpeechSegment).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        text: expect.stringMatching(/^The middle paragraph/),
      }),
    );
    const [failedInput] = vi.mocked(generateSpeechSegment).mock.calls[0] ?? [];
    vi.mocked(generateSpeechSegment).mockClear();

    const retried = await new InngestTestEngine(options()).executeStep(
      middleStep,
    );
    const middleKey = speechGenerationJobKey(jobId, 'segments/1.pcm');
    expect(retried.error).toBeUndefined();
    expect(retried.result).toBe(pcm.length);
    expect(generateSpeechSegment).toHaveBeenCalledExactlyOnceWith(failedInput);
    vi.mocked(generateSpeechSegment).mockClear();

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
    expect(generateSpeechSegment).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        text: expect.stringMatching(/^The final paragraph/),
      }),
    );
    expect(getJobAudio).toHaveBeenNthCalledWith(1, firstKey);
    expect(getJobAudio).toHaveBeenNthCalledWith(2, middleKey);
    expect(getJobAudio).toHaveBeenNthCalledWith(
      3,
      speechGenerationJobKey(jobId, 'segments/2.pcm'),
    );
    expect(updateJob).toHaveBeenCalledWith({ status: 'succeeded' });

    const [key, audio, mimeType] =
      vi.mocked(putJobAudio).mock.calls.at(-1) ?? [];
    expect(key).toBe(speechGenerationJobKey(jobId, 'speech.mp3'));
    expect(mimeType).toBe('audio/mpeg');
    expect(
      await getAudioDuration(Buffer.from(audio ?? []), 'audio/mpeg'),
    ).toBeCloseTo(240, 0);
  });

  it('stops synthesis at the segment that exceeds the duration limit', async () => {
    vi.mocked(generateSpeechSegment).mockResolvedValue(Buffer.alloc(4));
    const limited = await new InngestTestEngine({
      function: runSpeechGenerationJob,
      events: [speechGenerationRequested.create({ jobId })],
      steps: [
        { id: 'claim', handler: () => true },
        {
          id: 'count-segments',
          handler: () => ({ count: 3, createdAt: '2026-11-28T12:00:00Z' }),
        },
        {
          id: 'generate-segment-0',
          handler: () => MAX_SPEECH_GENERATION_PCM_BYTES - 2,
        },
      ],
    }).executeStep('generate-segment-1');

    expect(limited.step.op).toBe(StepOpCode.StepFailed);
    expect(limited.error).toMatchObject({
      message: 'Generated speech exceeds eight minutes',
    });
    expect(generateSpeechSegment).toHaveBeenCalledOnce();
    expect(putJobAudio).not.toHaveBeenCalled();
    expect(getJobAudio).not.toHaveBeenCalled();
  });

  it('treats invalid stored PCM as a terminal assembly error', async () => {
    async function* invalidSegments() {
      yield Buffer.alloc(3);
    }

    await expect(encodeSpeechMp3(invalidSegments())).rejects.toBeInstanceOf(
      NonRetriableError,
    );
  });
});
