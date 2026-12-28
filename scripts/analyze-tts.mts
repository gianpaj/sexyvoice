import { existsSync } from 'node:fs';
import { readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

import analysis from '../apps/web/lib/ai/tts-analysis-batch.ts';
import jobs from '../apps/web/lib/ai/tts-analysis-jobs.ts';
import {
  inputPath,
  loadScriptEnv,
  parseCliArgs,
  requiredEnv,
  runScript,
} from './lib/cli.mts';
import {
  createScriptAdminClient,
  readAllRows,
  type ScriptSupabaseClient,
} from './lib/supabase.mts';
import { normalizeUuid } from './lib/uuid.mts';

export async function preview(
  db: ScriptSupabaseClient,
  userId?: string,
  retry = false,
) {
  const files = await readAllRows('TTS preview', (after) => {
    let q = db
      .from('tts_analysis_candidates')
      .select(
        'id,user_id,created_at,credits_used,queued,failure,credit_threshold',
      )
      .order('id')
      .limit(1000);
    if (userId) q = q.eq('user_id', userId);
    if (after) q = q.gt('id', after);
    return q;
  });
  if (!files.length) return [];
  const threshold = files[0].credit_threshold;
  if (threshold === null) throw new Error('Missing analysis threshold');
  const queued = files.filter((f) => f.queued && (retry || !f.failure));
  const fresh = analysis.eligibleTtsFiles(
    files.filter((f) => !f.queued),
    threshold,
  );
  return Array.from(
    Map.groupBy([...queued, ...fresh], (f) => f.user_id),
    ([owner, rows]) => ({
      userId: owner,
      files: rows.length,
      credits: rows.reduce((sum, row) => sum + row.credits_used, 0),
    }),
  );
}

async function main() {
  const { values } = parseCliArgs({
    options: {
      'env-file': { type: 'string', multiple: true },
      'user-id': { type: 'string' },
      'all-users': { type: 'boolean' },
      submit: { type: 'boolean' },
      collect: { type: 'boolean' },
      'retry-failed': { type: 'boolean' },
      'import-report': { type: 'boolean' },
      report: { type: 'string' },
      'enable-schedule': { type: 'boolean' },
      'disable-schedule': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(`pnpm analyze-tts [--user-id UUID | --all-users] [--retry-failed] [--submit]
Preview paid users above 50,000 credits.
--submit requires --user-id or --all-users. It sends customer scripts to xAI, incurs charges and exits without waiting.
--collect checks outstanding batches once and saves completed results.
--import-report [--report PATH] imports a stopped writer's checkpoint.
--enable-schedule --all-users enables weekly submission and collection every 15 minutes.
--disable-schedule pauses both jobs. Use --env-file PATH to select an environment.`);
    return;
  }
  const userId = normalizeUuid(values['user-id'] ?? '');
  if (values['user-id'] !== undefined && !userId)
    throw new Error('Invalid --user-id');
  if (userId && values['all-users'])
    throw new Error('Choose either --user-id or --all-users');
  const actions = [
    values.submit,
    values.collect,
    values['import-report'],
    values['enable-schedule'],
    values['disable-schedule'],
  ].filter(Boolean);
  if (actions.length > 1) throw new Error('Choose one action per invocation');
  if (values.submit && !userId && !values['all-users'])
    throw new Error('Specify --user-id or --all-users to submit');
  if (values['enable-schedule'] && !values['all-users'])
    throw new Error('Enabling the weekly schedule requires --all-users');
  if (actions.length && !values.submit && (userId || values['retry-failed']))
    throw new Error(
      'User and retry filters apply only to preview or submission',
    );
  if (values.report && !values['import-report'])
    throw new Error('Use --report only with --import-report');
  loadScriptEnv(values['env-file']);
  const db = createScriptAdminClient({ readOnly: !actions.length });
  const path = values.report
    ? inputPath(values.report)
    : join(import.meta.dirname, 'tts-analysis.json');
  if (values['import-report']) {
    if (existsSync(`${path}.lock.json`))
      throw new Error(
        'Stop the previous writer and verify the lock before importing',
      );
    const report = JSON.parse(await readFile(path, 'utf8'));
    if (
      report.database !==
      new URL(requiredEnv('NEXT_PUBLIC_SUPABASE_URL')).origin
    )
      throw new Error('Report belongs to another database');
    if (report.pending && !report.pending.batchId)
      throw new Error('Resolve the missing batch ID before importing');
    const { error } = await db.rpc('import_tts_checkpoint', {
      p_report: report,
    });
    if (error)
      throw new Error(
        `Import failed (database code ${error.code}). Check whether the queue is already active.`,
      );
    await rename(path, `${path}.imported.json`);
    console.log('Imported checkpoint. Use --collect to check pending work.');
    return;
  }
  if (
    (values.submit || values['enable-schedule']) &&
    (existsSync(path) || existsSync(`${path}.lock.json`))
  )
    throw new Error('Import the local checkpoint with --import-report first');
  if (values['enable-schedule'] || values['disable-schedule']) {
    const enabled = !!values['enable-schedule'];
    const { error } = await db
      .from('tts_analysis_schedule')
      .update({ enabled })
      .eq('singleton', true)
      .select('enabled')
      .single();
    if (error) throw new Error('Failed to update schedule');
    console.log(`TTS schedule ${enabled ? 'enabled' : 'disabled'}.`);
    return;
  }
  if (values.collect) {
    requiredEnv('XAI_API_KEY');
    const batches = await jobs.listBatches(db);
    const results = await jobs.parallel(batches, (b) =>
      jobs.collectBatch(db, b.id),
    );
    console.table(results);
    if (results.some((result) => result.status === 'collection failed'))
      process.exitCode = 1;
    return;
  }
  if (!values.submit) {
    console.table(await preview(db, userId, values['retry-failed']));
    return;
  }
  requiredEnv('XAI_API_KEY');
  const { reused, owners } = await jobs.queueAnalysis(
    db,
    userId,
    values['retry-failed'],
  );
  console.log(
    `Reused classifications for ${reused} files. Submitting for ${owners.length} users.`,
  );
  await jobs.parallel(owners, (owner) =>
    jobs.submitOwner(db, owner, ({ files, requests, scripts }) =>
      console.log(
        `Submitted ${files} files as ${scripts} distinct scripts in ${requests} requests.`,
      ),
    ),
  );
  console.log('Submission complete. Use --collect to check results.');
}
runScript(import.meta.url, main);
