// biome-ignore syntax/correctness/noTypeOnlyImportAttributes: TypeScript resolves the same ESM client type in Next.js and the Node CLI.
import type { SupabaseClient } from '@supabase/supabase-js' with {
  'resolution-mode': 'import',
};

import {
  prepareTtsRequests,
  resolveTtsGroups,
  type TtsContext,
  type TtsInput,
} from './tts-analysis-batch.ts';
import {
  createBatch,
  deleteBatchInputFile,
  getBatchOutcomes,
  getBatchState,
  isBatchSettled,
  toBatchJsonl,
  uploadBatchInputFile,
  XaiHttpError,
} from './xai-batch.ts';

type Client = SupabaseClient<Database>;
type Job =
  ReturnType<typeof prepareTtsRequests> extends Generator<infer T> ? T : never;

export async function pageRows<T extends { id: string }>(
  page: (after?: string) => PromiseLike<{ data: T[] | null; error: unknown }>,
) {
  const rows: T[] = [];
  while (true) {
    const { data, error } = await page(rows.at(-1)?.id);
    if (error || !data) throw new Error('Failed to read TTS analysis records');
    if (!data.length) return rows;
    rows.push(...data);
  }
}

export async function queueAnalysis(
  db: Client,
  userId?: string,
  retry = false,
) {
  const { data: reused, error } = await db.rpc('queue_tts_analysis', {
    p_user: userId,
    p_retry: retry,
  });
  if (error) throw new Error('Failed to queue TTS files');
  const files = await pageRows((after) => {
    let query = db
      .from('tts_analysis_candidates')
      .select('id,user_id')
      .eq('queued', true)
      .is('failure', null)
      .order('id')
      .limit(1000);
    if (userId) query = query.eq('user_id', userId);
    if (after) query = query.gt('id', after);
    return query;
  });
  return {
    reused,
    owners: [...new Set(files.flatMap((f) => (f.user_id ? [f.user_id] : [])))],
  };
}

async function cleanupInput(id: string) {
  try {
    await deleteBatchInputFile(id);
  } catch {
    console.warn(
      'Could not delete the xAI input file. It expires 48 hours after upload.',
    );
  }
}

// Wait for every worker before returning an error so retries cannot overlap live submissions.
export async function parallel<T, R>(items: T[], run: (item: T) => Promise<R>) {
  let next = 0;
  const results: R[] = [];
  const errors: unknown[] = [];
  async function worker() {
    while (next < items.length) {
      const index = next++;
      try {
        results[index] = await run(items[index]);
      } catch (error) {
        errors.push(error);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, 4) }, worker));
  if (errors.length) throw errors[0];
  return results;
}

async function submitBatch(db: Client, jobs: Job[]) {
  const id = crypto.randomUUID();
  const name = `tts-analysis-${id}`;
  const contexts = jobs.map((job) => job.context);
  const jsonl = toBatchJsonl(jobs.map((job) => job.request));
  const input = await uploadBatchInputFile(jsonl, `${name}.jsonl`).catch(() => {
    throw new Error('TTS upload failed');
  });
  const { error } = await db
    .from('tts_analysis_batches')
    .insert({ id, input_id: input, contexts: contexts.map((c) => ({ ...c })) });
  if (error) {
    await cleanupInput(input);
    throw new Error(
      'Could not reserve TTS files. Check the queue before retrying.',
    );
  }
  // xAI error bodies can include private scripts. Keep only the HTTP status.
  const providerId = await createBatch(name, input).catch(
    async (cause: unknown) => {
      if (
        cause instanceof XaiHttpError &&
        [400, 401, 403, 413, 422, 429].includes(cause.status)
      ) {
        const released = await db
          .from('tts_analysis_batches')
          .delete()
          .eq('id', id)
          .is('provider_id', null);
        await cleanupInput(input);
        if (released.error)
          throw new Error(`Check rejected batch ${name} in Supabase`, {
            cause: cause.status,
          });
        throw new Error(
          `xAI rejected batch creation (HTTP ${cause.status}). Files remain queued.`,
          { cause: cause.status },
        );
      }
      throw new Error(
        `Batch creation uncertain. Check xAI for ${name} before resuming.`,
        { cause: cause instanceof XaiHttpError ? cause.status : undefined },
      );
    },
  );
  const saved = await db
    .from('tts_analysis_batches')
    .update({ provider_id: providerId })
    .eq('id', id)
    .select('id')
    .single();
  if (saved.error)
    throw new Error(`Could not record xAI ID. Reconcile ${name} in Supabase.`);
  return {
    files: contexts.reduce((n, c) => n + c.files.length, 0),
    requests: jobs.length,
    scripts: jobs.reduce((n, j) => n + j.scriptCount, 0),
  };
}

export async function submitOwner(db: Client, userId: string) {
  const rows = await pageRows<TtsInput>((after) => {
    let q = db
      .from('tts_analysis_candidates')
      .select('id,user_id,created_at,credits_used,text_content,voice_id')
      .eq('user_id', userId)
      .eq('queued', true)
      .is('failure', null)
      .order('id')
      .limit(100);
    if (after) q = q.gt('id', after);
    return q;
  });
  rows.sort(
    (a, b) =>
      Date.parse(a.created_at!) - Date.parse(b.created_at!) ||
      a.id.localeCompare(b.id),
  );
  const batches: Job[][] = [];
  let scripts = 0;
  for (const job of prepareTtsRequests(rows)) {
    if (
      !batches.length ||
      batches.at(-1)!.length === 100 ||
      scripts + job.scriptCount > 1000
    ) {
      batches.push([]);
      scripts = 0;
    }
    batches.at(-1)!.push(job);
    scripts += job.scriptCount;
  }
  return parallel(batches, (batch) => submitBatch(db, batch));
}

export function listBatches(db: Client) {
  return pageRows((after) => {
    let q = db
      .from('tts_analysis_batches')
      .select('id,provider_id,created_at')
      .order('id')
      .limit(1000);
    if (after) q = q.gt('id', after);
    return q;
  });
}

export async function collectBatch(db: Client, id: string) {
  const { data: batch, error } = await db
    .from('tts_analysis_batches')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error('Failed to load TTS batch');
  if (!batch) return { status: 'collected' };
  if (!batch.provider_id) return { status: 'check creation', id };
  const contexts = batch.contexts as unknown as TtsContext[];
  const state = await getBatchState(batch.provider_id).catch(() => {
    throw new Error('Failed to poll TTS batch');
  });
  const finished =
    (state.num_success ?? 0) +
    (state.num_error ?? 0) +
    (state.num_cancelled ?? 0);
  if (!isBatchSettled(state) || finished < contexts.length)
    return { status: 'pending', finished, requests: contexts.length };
  const outcomes = await getBatchOutcomes(batch.provider_id).catch(() => {
    throw new Error('Failed to read TTS outcomes');
  });
  const failures: Record<string, string> = {};
  const groups = contexts.flatMap((context) => {
    const outcome = outcomes.get(context.id);
    const resolved = resolveTtsGroups(context, outcome);
    if (resolved) return resolved;
    const reason = outcome?.errorMessage
      ? 'provider_error'
      : 'invalid_response';
    for (const file of context.files)
      failures[file.id] = outcome ? reason : 'missing_result';
    return [];
  });
  const result = await db.rpc('finish_tts_batch', {
    p_id: id,
    p_groups: groups,
    p_failures: failures,
  });
  if (result.error)
    throw new Error('Failed to save TTS results. Collection can be retried.');
  if (batch.input_id) await cleanupInput(batch.input_id);
  return {
    status: 'collected',
    groups: groups.length,
    failedFiles: Object.keys(failures).length,
  };
}
