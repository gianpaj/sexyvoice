import { cron } from 'inngest';

import {
  collectBatch,
  listBatches,
  queueAnalysis,
  submitOwner,
} from '@/lib/ai/tts-analysis-jobs';
import { createAdminClient } from '@/lib/supabase/admin';
import { inngest } from './client';

async function enabled() {
  if (process.env.VERCEL_ENV !== 'production') return false;
  const { data, error } = await createAdminClient()
    .from('tts_analysis_schedule')
    .select('enabled')
    .single();
  if (error) throw new Error('Failed to read TTS schedule');
  return data.enabled;
}

export const submitWeeklyTts = inngest.createFunction(
  {
    id: 'submit-weekly-tts',
    triggers: [cron('0 3 * * 1')],
    concurrency: { limit: 4 },
    retries: 2,
  },
  async ({ step }) => {
    if (!(await step.run('enabled', enabled))) return { enabled: false };
    const { owners, reused } = await step.run('queue', () =>
      queueAnalysis(createAdminClient()),
    );
    // Keep scripts inside each step. Submission returns only aggregate counts.
    const batches = await Promise.all(
      owners.map((owner, i) =>
        step.run(`submit-${i}`, () => submitOwner(createAdminClient(), owner)),
      ),
    );
    return { reused, batches: batches.flat().length };
  },
);

export const collectTts = inngest.createFunction(
  {
    id: 'collect-tts',
    triggers: [cron('*/15 * * * *')],
    concurrency: { limit: 4 },
    retries: 2,
  },
  async ({ step, logger }) => {
    if (!(await step.run('enabled', enabled))) return { enabled: false };
    const batches = await step.run('list', () =>
      listBatches(createAdminClient()),
    );
    const results = await Promise.all(
      batches.map((batch) =>
        step.run(`collect-${batch.id}`, () =>
          collectBatch(createAdminClient(), batch.id),
        ),
      ),
    );
    for (const result of results) {
      if (
        result.status === 'overdue' ||
        result.status === 'check creation' ||
        result.status === 'collection failed' ||
        ('failedFiles' in result && result.failedFiles)
      )
        logger.warn('Review TTS batch', result);
    }
    return results;
  },
);
