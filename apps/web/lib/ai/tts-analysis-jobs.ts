import { setTimeout as delay } from 'node:timers/promises';
// biome-ignore syntax/correctness/noTypeOnlyImportAttributes: TypeScript resolves the same ESM client type in Next.js and the Node CLI.
import type { SupabaseClient } from '@supabase/supabase-js' with {
  'resolution-mode': 'import',
};

import { readAllRows } from '../supabase/read-all-rows.mts';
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

export async function queueAnalysis(
  db: Client,
  userId?: string,
  retry = false,
) {
  const { data: reused, error } = await db.rpc('queue_tts_analysis', {
    p_user: userId,
    p_retry: retry,
  });
  if (error?.code === '57014') {
    throw new Error(
      'Supabase cancelled the TTS queue query or it timed out (57014). No new batches were submitted.',
    );
  }
  if (error)
    throw new Error(`Failed to queue TTS files (${error.code || 'unknown'})`);
  const files = await readAllRows('queued TTS files', (after) => {
    let query = db
      .from('tts_analysis_candidates')
      .select('id,owner_key')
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
    owners: [
      ...new Set(files.flatMap((f) => (f.owner_key ? [f.owner_key] : []))),
    ],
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
  if (errors.length === 1) throw errors[0];
  if (errors.length)
    throw new AggregateError(
      errors,
      errors
        .map((error) =>
          error instanceof Error ? error.message : 'TTS job failed',
        )
        .join('\n'),
    );
  return results;
}

async function createReservedBatch(
  db: Client,
  id: string,
  name: string,
  input: string,
) {
  let reason = 'Could not reserve an xAI creation slot';
  for (let attempt = 0; attempt < 4; attempt++) {
    const slot = await db.rpc('reserve_tts_create_slot');
    if (slot.error) break;
    await delay(slot.data);
    try {
      return await createBatch(name, input);
    } catch (error) {
      // Only a definite rejection allows release. Provider bodies can contain scripts.
      if (
        !(
          error instanceof XaiHttpError &&
          [400, 401, 403, 413, 422, 429].includes(error.status)
        )
      ) {
        // biome-ignore lint/style/useErrorCause: Keep provider response bodies out of the logs.
        throw new Error(
          `Batch creation uncertain. Check xAI for ${name} before resuming.`,
          { cause: error instanceof XaiHttpError ? error.status : undefined },
        );
      }
      reason = `xAI rejected batch creation (HTTP ${error.status})`;
      if (error.status !== 429 || attempt === 3) break;
      await delay(1000 * 2 ** attempt + Math.random() * 250);
    }
  }
  const released = await db
    .from('tts_analysis_batches')
    .delete()
    .eq('id', id)
    .is('provider_id', null);
  await cleanupInput(input);
  if (released.error)
    throw new Error(`Check rejected batch ${name} in Supabase`);
  throw new Error(`${reason}. Files remain queued.`);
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
  const providerId = await createReservedBatch(db, id, name, input);
  for (let attempt = 0; attempt < 3; attempt++) {
    const saved = await db
      .from('tts_analysis_batches')
      .update({ provider_id: providerId })
      .eq('id', id)
      .select('id')
      .single();
    if (!saved.error) break;
    if (attempt === 2)
      throw new Error(
        `Reconcile ${name} with xAI ID ${providerId} in Supabase.`,
      );
    await delay(250 * 2 ** attempt);
  }
  return {
    files: contexts.reduce((n, c) => n + c.files.length, 0),
    requests: jobs.length,
    scripts: jobs.reduce((n, j) => n + j.scriptCount, 0),
  };
}

export async function submitOwner(
  db: Client,
  ownerKey: string,
  onSubmitted?: (stats: Awaited<ReturnType<typeof submitBatch>>) => void,
) {
  const rows = await readAllRows<TtsInput>('TTS scripts', (after) => {
    let q = db
      .from('tts_analysis_candidates')
      .select('id,user_id,created_at,credits_used,text_content,voice_id')
      .eq('owner_key', ownerKey)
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
  return parallel(batches, async (batch) => {
    const stats = await submitBatch(db, batch);
    onSubmitted?.(stats);
    return stats;
  });
}

export function listBatches(db: Client) {
  return readAllRows('TTS batches', (after) => {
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
  let stage = 'load';
  try {
    const { data: batch, error } = await db
      .from('tts_analysis_batches')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error('Failed to load TTS batch');
    if (!batch) return { id, status: 'collected' };
    if (!batch.provider_id) return { id, status: 'check creation' };
    const contexts = batch.contexts as unknown as TtsContext[];
    const hours = (Date.now() - Date.parse(batch.created_at)) / 3_600_000;
    // After two days salvage any accessible results and quarantine missing files.
    // Leave transient provider errors for the next sweep.
    if (hours < 48) {
      stage = 'poll';
      const state = await getBatchState(batch.provider_id);
      const finished =
        (state.num_success ?? 0) +
        (state.num_error ?? 0) +
        (state.num_cancelled ?? 0);
      if (!isBatchSettled(state) || finished < contexts.length)
        return {
          id,
          status: hours >= 24 ? 'overdue' : 'pending',
          finished,
          requests: contexts.length,
        };
    }
    let httpStatus: number | undefined;
    stage = 'fetch results';
    const outcomes = await getBatchOutcomes(batch.provider_id).catch(
      (error: unknown) => {
        if (
          hours >= 48 &&
          error instanceof XaiHttpError &&
          [404, 410].includes(error.status)
        ) {
          httpStatus = error.status;
          return new Map<string, never>();
        }
        throw error;
      },
    );
    stage = 'validate results';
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
    stage = 'save';
    const result = await db.rpc('finish_tts_batch', {
      p_id: id,
      p_groups: groups,
      p_failures: failures,
    });
    if (result.error)
      throw new Error('Failed to save TTS results. Collection can be retried.');
    if (batch.input_id) await cleanupInput(batch.input_id);
    return {
      id,
      status: 'collected',
      httpStatus,
      groups: groups.length,
      failedFiles: Object.keys(failures).length,
    };
  } catch (error) {
    // The next sweep retries this batch. Never expose raw provider or database errors.
    return {
      id,
      status: 'collection failed',
      stage,
      ...(error instanceof XaiHttpError ? { httpStatus: error.status } : {}),
    };
  }
}
