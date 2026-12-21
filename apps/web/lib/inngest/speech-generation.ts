import { NonRetriableError } from 'inngest';

import {
  encodeSpeechMp3,
  MAX_SPEECH_GENERATION_PCM_BYTES,
} from '@/lib/speech-generation/encode';
import { generateSpeechSegment } from '@/lib/speech-generation/generate-segment';
import {
  canPreviewSpeechGeneration,
  speechGenerationJobKey,
  splitSpeechGenerationScript,
} from '@/lib/speech-generation/preview';
import { getJobAudio, putJobAudio } from '@/lib/speech-generation/storage';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolveTtsCatalogModel } from '@/lib/tts/model-catalog';
import { inngest, speechGenerationRequested } from './client';

export const runSpeechGenerationJob = inngest.createFunction(
  {
    id: 'speech-generation-preview',
    triggers: [speechGenerationRequested],
    retries: 2,
    concurrency: { limit: 1 },
    onFailure: async ({ event, step }) => {
      const { event: failedEvent, run_id: failedRunId } = event.data;
      const { jobId } = failedEvent.data;
      await step.run('mark-failed', async () => {
        const admin = createAdminClient();
        const { error } = await admin
          .from('speech_generation_jobs')
          .update({ status: 'failed' })
          .eq('id', jobId)
          .or(
            `and(status.eq.queued,run_id.is.null),and(status.eq.running,run_id.eq.${failedRunId})`,
          );
        if (error) throw error;
      });
    },
  },
  async ({ event, step, runId, logger }) => {
    const { jobId } = event.data;

    const claimed = await step.run('claim', async () => {
      const admin = createAdminClient();
      const { data: job, error } = await admin
        .from('speech_generation_jobs')
        .select('user_id, status, run_id')
        .eq('id', jobId)
        .maybeSingle();
      if (error) throw error;
      if (!(job && canPreviewSpeechGeneration(job.user_id))) return false;
      if (job.status === 'running') return job.run_id === runId;
      if (job.status !== 'queued') return false;
      const { data, error: claimError } = await admin
        .from('speech_generation_jobs')
        .update({ status: 'running', run_id: runId })
        .eq('id', jobId)
        .eq('status', 'queued')
        .select('id')
        .maybeSingle();
      if (claimError) throw claimError;
      return Boolean(data);
    });

    if (!claimed) return { skipped: true };

    const { count: segmentCount, createdAt } = await step.run(
      'count-segments',
      async () => {
        const job = await loadScript(jobId);
        return {
          count: job.segments.length,
          createdAt: job.created_at,
        };
      },
    );

    const keys: string[] = [];
    let generatedBytes = 0;
    for (let index = 0; index < segmentCount; index += 1) {
      const key = speechGenerationJobKey(jobId, `segments/${index}.pcm`);
      // biome-ignore lint/suspicious/noLoopFunc: each step finishes before the next iteration reads generatedBytes.
      const bytes = await step.run(`generate-segment-${index}`, async () => {
        const job = await loadScript(jobId);
        const text = job.segments[index];
        if (!text) throw new Error('Speech segment is missing');
        const audio = await generateSpeechSegment({
          catalogModel: job.catalogModel,
          language: job.language,
          model: job.model,
          style: job.style ?? undefined,
          text,
          voiceName: job.voice_name,
        });
        if (generatedBytes + audio.length > MAX_SPEECH_GENERATION_PCM_BYTES) {
          throw new NonRetriableError('Generated speech exceeds eight minutes');
        }
        await putJobAudio(key, audio, 'application/octet-stream');
        return audio.length;
      });
      // Assembly also enforces the limit for checkpoints that store only a key.
      if (typeof bytes === 'number') generatedBytes += bytes;
      keys.push(key);
    }

    const result = await step.run('assemble-mp3', async () => {
      const rssBefore = process.memoryUsage().rss;
      async function* readSegments() {
        for (const key of keys) yield await getJobAudio(key);
      }
      const { mp3, durationSeconds } = await encodeSpeechMp3(readSegments());
      await putJobAudio(
        speechGenerationJobKey(jobId, 'speech.mp3'),
        mp3,
        'audio/mpeg',
      );
      return {
        bytes: mp3.length,
        durationSeconds,
        assemblyRssBeforeBytes: rssBefore,
        assemblyRssAfterBytes: process.memoryUsage().rss,
      };
    });

    await step.run('mark-succeeded', async () => {
      const { error } = await createAdminClient()
        .from('speech_generation_jobs')
        .update({ status: 'succeeded' })
        .eq('id', jobId)
        .eq('status', 'running')
        .eq('run_id', runId);
      if (error) throw error;
    });
    logger.info('Speech generation completed', {
      jobId,
      segmentCount,
      ...result,
      elapsedMs: Date.now() - Date.parse(createdAt),
    });
    return result;
  },
);

async function loadScript(jobId: string) {
  const { data, error } = await createAdminClient()
    .from('speech_generation_jobs')
    .select('script, language, model, voice_name, style, created_at')
    .eq('id', jobId)
    .single();
  if (error) throw error;
  const catalogModel = resolveTtsCatalogModel(data.model);
  if (!catalogModel)
    throw new NonRetriableError('Unsupported speech generation model');
  const segments = splitSpeechGenerationScript(data.script, catalogModel);
  if (!segments)
    throw new NonRetriableError(
      'Invalid speech generation segment length or count',
    );
  return { ...data, catalogModel, segments };
}
