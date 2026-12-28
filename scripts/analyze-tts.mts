import { existsSync } from 'node:fs';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import analysis, {
  type TtsContext,
  type TtsFile,
  type TtsInput,
} from '../apps/web/lib/ai/tts-analysis-batch.ts';
import xai, {
  type XaiChatCompletionBatchRequest,
} from '../apps/web/lib/ai/xai-batch.ts';
import {
  inputPath,
  loadScriptEnv,
  parseCliArgs,
  requiredEnv,
  runScript,
} from './lib/cli.mts';
import { replaceJson } from './lib/files.mts';
import {
  createScriptAdminClient,
  PAGE_SIZE,
  readAllRows,
  type ScriptSupabaseClient,
} from './lib/supabase.mts';
import { normalizeUuid } from './lib/uuid.mts';

const { eligibleTtsFiles, prepareTtsRequests, resolveTtsGroups } = analysis;
type Groups = NonNullable<ReturnType<typeof resolveTtsGroups>>;

interface Report {
  database: string;
  failed: string[];
  failureReasons?: Record<
    string,
    'missing_result' | 'provider_error' | 'invalid_response'
  >;
  pending?: {
    name: string;
    fileId?: string;
    batchId?: string;
    contexts: TtsContext[];
  };
  remaining: string[];
  since: string;
}

const FILE_COLUMNS =
  'id,user_id,created_at,credits_used,tts_analysis_files!left()';

function paidSpeech<Columns extends string>(
  client: ScriptSupabaseClient,
  columns: Columns,
) {
  // Both TTS endpoints save the settled charge and paid flag on the audio row.
  return client
    .from('audio_files')
    .select(columns)
    .is('tts_analysis_files', null)
    .eq('status', 'active')
    .is('deleted_at', null)
    .like('storage_key', 'generated-audio/%')
    .eq('usage->>userHasPaid', 'true')
    .gt('credits_used', 0)
    .not('user_id', 'is', null)
    .not('text_content', 'match', '^[[:space:]]*$');
}

async function selectFiles(
  client: ScriptSupabaseClient,
  report: Report,
  retries: Set<string>,
  userId?: string,
) {
  const files = await readAllRows<TtsFile>('paid TTS files', (after) => {
    let query = paidSpeech(client, FILE_COLUMNS)
      .gte('created_at', report.since)
      .order('id')
      .limit(PAGE_SIZE);
    if (userId) query = query.eq('user_id', userId);
    if (after) query = query.gt('id', after);
    return query;
  });
  const queued = new Set(report.remaining);
  const seen = new Set<string>();
  for (const id of report.failed) {
    if (retries.has(id)) queued.add(id);
    else queued.delete(id);
    seen.add(id);
  }
  for (const context of report.pending?.contexts ?? []) {
    for (const file of context.files) seen.add(file.id);
  }
  for (const file of eligibleTtsFiles(files, seen)) queued.add(file.id);
  return files
    .filter((file) => queued.has(file.id))
    .sort(
      (a, b) =>
        (a.user_id ?? '').localeCompare(b.user_id ?? '') ||
        Date.parse(a.created_at!) - Date.parse(b.created_at!) ||
        a.id.localeCompare(b.id),
    );
}

async function readInputs(client: ScriptSupabaseClient, files: TtsFile[]) {
  const inputs: TtsInput[] = [];
  for (let i = 0; i < files.length; i += 100) {
    const chunk = files.slice(i, i + 100);
    const { data, error } = await paidSpeech(
      client,
      `${FILE_COLUMNS},text_content,voice_id`,
    ).in(
      'id',
      chunk.map((file) => file.id),
    );
    if (error) throw new Error('Failed to read TTS inputs');
    const byId = new Map(data.map((file) => [file.id, file]));
    for (const file of chunk) {
      const row = byId.get(file.id);
      if (row && row.user_id === file.user_id && row.text_content.trim())
        inputs.push(row);
    }
  }
  return inputs;
}

// Provider errors can contain customer text. Keep them out of terminal logs.
async function provider<T>(operation: Promise<T>, action: string) {
  try {
    return await operation;
  } catch (cause) {
    throw new Error(
      `xAI failed to ${action}. Check the saved report before retrying.`,
      { cause },
    );
  }
}

async function cleanupInput(fileId: string) {
  try {
    await xai.deleteBatchInputFile(fileId);
  } catch {
    console.warn(
      'Could not delete the xAI input file. It expires 48 hours after upload.',
    );
  }
}

async function collect(
  client: ScriptSupabaseClient,
  report: Report,
  save: () => Promise<unknown>,
) {
  const batch = report.pending;
  if (!batch) return;
  if (!batch.batchId)
    throw new Error(
      `Check xAI for ${batch.name} before resuming. The batch ID was not recorded.`,
    );
  const { settled } = await provider(
    xai.waitForBatch(batch.batchId, { timeoutMs: 60 * 60 * 1000 }),
    'poll the batch',
  );
  if (!settled)
    throw new Error('Batch still pending. Run with --submit again to resume.');
  const outcomes = await provider(
    xai.getBatchOutcomes(batch.batchId),
    'read batch results',
  );
  const results: Groups = [];
  for (const context of batch.contexts) {
    const outcome = outcomes.get(context.id);
    const groups = resolveTtsGroups(context, outcome);
    if (groups) {
      results.push(...groups);
      continue;
    }
    const responseFailure = outcome?.errorMessage
      ? 'provider_error'
      : 'invalid_response';
    const reason = outcome ? responseFailure : 'missing_result';
    report.failureReasons ??= {};
    for (const file of context.files) {
      report.failed.push(file.id);
      report.failureReasons[file.id] = reason;
    }
  }
  if (results.length) {
    const { error } = await client.rpc('save_tts_analysis', {
      p_groups: results,
    });
    if (error)
      throw new Error(
        'Failed to save TTS analysis. Rerun --submit to resume.',
        { cause: error },
      );
  }
  if (report.failureReasons) {
    const failed = new Set(report.failed);
    report.failureReasons = Object.fromEntries(
      Object.entries(report.failureReasons).filter(([id]) => failed.has(id)),
    );
  }
  report.pending = undefined;
  await save();
  if (batch.fileId) await cleanupInput(batch.fileId);
}

async function submit(
  client: ScriptSupabaseClient,
  report: Report,
  inputs: TtsInput[],
  save: () => Promise<unknown>,
) {
  const requests: XaiChatCompletionBatchRequest[] = [];
  const contexts: TtsContext[] = [];
  for (const { request, context } of prepareTtsRequests(inputs)) {
    requests.push(request);
    contexts.push(context);
    if (requests.length === 100) break;
  }
  const name = `tts-analysis-${crypto.randomUUID()}`;
  const fileId = await provider(
    xai.uploadBatchInputFile(xai.toBatchJsonl(requests), `${name}.jsonl`),
    'upload TTS inputs',
  );
  const ids = new Set(
    contexts.flatMap((context) => context.files.map((file) => file.id)),
  );
  const { remaining, failed } = report;
  report.remaining = report.remaining.filter((id) => !ids.has(id));
  report.failed = report.failed.filter((id) => !ids.has(id));
  // An interrupted create can still incur a charge. Never repeat it blindly.
  report.pending = { name, fileId, contexts };
  await save();
  try {
    report.pending.batchId = await xai.createBatch(name, fileId);
  } catch (cause) {
    if (
      cause instanceof xai.XaiHttpError &&
      [400, 401, 403, 413, 422, 429].includes(cause.status)
    ) {
      report.pending = undefined;
      report.remaining = remaining;
      report.failed = failed;
      await save();
      await cleanupInput(fileId);
      throw new Error(
        `xAI rejected batch creation (HTTP ${cause.status}). Files restored to the checkpoint.`,
        { cause },
      );
    }
    throw new Error(
      `Batch creation uncertain. Check xAI for ${name} before resuming.`,
      { cause },
    );
  }
  await save();
  await collect(client, report, save);
  return ids.size;
}

export async function analyzeTts(options: {
  path: string;
  submit: boolean;
  retry: boolean;
  userId?: string;
}) {
  const { path, submit: live, retry, userId } = options;
  const client = createScriptAdminClient({ readOnly: !live });
  const database = new URL(requiredEnv('NEXT_PUBLIC_SUPABASE_URL')).origin;
  const report: Report = existsSync(path)
    ? JSON.parse(await readFile(path, 'utf8'))
    : {
        database,
        since: new Date(Date.now() - 30 * 86_400_000).toISOString(),
        remaining: [],
        failed: [],
      };
  if (report.database !== database)
    throw new Error('Report belongs to another database');
  const save = () => replaceJson(path, report, { mode: 0o600 });
  const priorFailures = new Set(report.failed);
  const retries = retry ? priorFailures : new Set<string>();
  if (live) {
    requiredEnv('XAI_API_KEY');
    await collect(client, report, save);
  }
  const files = await selectFiles(client, report, retries, userId);
  console.log(
    `${live ? 'Selected' : 'Dry run'} since ${report.since}: ${new Set(files.map((file) => file.user_id)).size} users, ${files.length} files, ${files.reduce((sum, file) => sum + file.credits_used, 0)} credits.`,
  );
  if (!live) {
    const users = Map.groupBy(files, (file) => file.user_id);
    console.table(
      Array.from(users, ([userId, rows]) => ({
        userId,
        files: rows.length,
        credits: rows.reduce((sum, row) => sum + row.credits_used, 0),
      })),
    );
    if (report.pending) console.log('A batch awaits collection.');
    return;
  }
  report.remaining = [
    ...new Set([...report.remaining, ...files.map((file) => file.id)]),
  ];
  await save();
  let offset = 0;
  while (offset < files.length) {
    const slice = files.slice(offset, offset + 1000);
    const inputs = await readInputs(client, slice);
    if (!inputs.length) {
      offset += slice.length;
      continue;
    }
    const count = await submit(client, report, inputs, save);
    const lastId = inputs[count - 1].id;
    offset += slice.findIndex((file) => file.id === lastId) + 1;
  }
  const { data, error } = await client
    .from('tts_analytics')
    .select('*')
    .order('credits', { ascending: false });
  if (error) throw new Error('Failed to read TTS summary', { cause: error });
  console.table(data);
  console.log(`Checkpoint saved to ${path}`);
  const attempted = new Set(files.map((file) => file.id));
  const failures = report.failed.filter(
    (id) => attempted.has(id) || !priorFailures.has(id),
  );
  if (failures.length)
    throw new Error(
      `Analysis failed for ${failures.length} file(s). Review before using --retry-failed.`,
    );
}

async function main() {
  const { values } = parseCliArgs({
    options: {
      'env-file': { type: 'string', multiple: true },
      'user-id': { type: 'string' },
      'all-users': { type: 'boolean' },
      report: { type: 'string' },
      submit: { type: 'boolean' },
      'retry-failed': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(`pnpm run analyze-tts -- [--user-id UUID | --all-users] [--report PATH] [--env-file PATH] [--submit] [--retry-failed]
Preview paid users with more than 50,000 unanalyzed TTS credits. The first run covers 30 days.
--submit requires --user-id or --all-users. It sends eligible scripts to xAI and saves results to Supabase. Reuse the report to resume.
--retry-failed includes failed requests even below the threshold.`);
    return;
  }
  const userId = normalizeUuid(values['user-id'] ?? '');
  if (values['user-id'] !== undefined && !userId)
    throw new Error('Invalid --user-id');
  if (userId && values['all-users'])
    throw new Error('Choose either --user-id or --all-users');
  if (values.submit && !userId && !values['all-users'])
    throw new Error('Specify --user-id or --all-users to submit');
  loadScriptEnv(values['env-file']);
  const path = values.report
    ? inputPath(values.report)
    : join(import.meta.dirname, 'tts-analysis.json');
  const lock = `${path}.lock.json`;
  if (values.submit)
    await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  try {
    await analyzeTts({
      path,
      userId,
      submit: !!values.submit,
      retry: !!values['retry-failed'],
    });
  } finally {
    if (values.submit) await unlink(lock);
  }
}

runScript(import.meta.url, main);
