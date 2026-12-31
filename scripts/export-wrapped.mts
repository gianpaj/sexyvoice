import internalUsers from '../apps/web/lib/internal-users.ts';
import audioCounts from '../apps/web/lib/supabase/audio-counts.ts';
import signupCounts from '../apps/web/lib/supabase/signup-counts.ts';
import { loadScriptEnv, parseCliArgs, runScript } from './lib/cli.mts';
import {
  createScriptAdminClient,
  type ScriptSupabaseClient,
} from './lib/supabase.mts';

export async function exportWrapped(
  client: ScriptSupabaseClient,
  year: string,
  before: string,
  audience: string,
) {
  const start = `${year}-01-01`;
  if (
    !(
      /^\d{4}$/.test(year) &&
      /^\d{4}-\d{2}-\d{2}$/.test(before) &&
      Number.isFinite(Date.parse(before))
    ) ||
    new Date(before).toISOString().slice(0, 10) !== before ||
    before <= start ||
    before > `${Number(year) + 1}-01-01` ||
    (audience !== 'all' && audience !== 'external')
  ) {
    throw new Error(
      'Expected --year 2027 --before 2027-12-16 --audience all|external',
    );
  }
  const includeInternal = audience === 'all';
  const excluded = includeInternal
    ? []
    : await internalUsers.getInternalUserIds(client);
  const [audio, signups] = await Promise.all([
    audioCounts.getAudioCounts(client, {
      p_start: start,
      p_before: before,
      p_include_internal: includeInternal,
    }),
    signupCounts.getSignupCounts(client, {
      p_before: new Date(before).toISOString(),
      p_exclude_user_ids: excluded,
    }),
  ]);
  const monthlyStats = Array.from(
    { length: 12 },
    (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`,
  )
    .filter((month) => `${month}-01` < before)
    .map((month) => {
      const row = audio.monthly.get(month);
      return {
        month,
        newUsers: signups.monthly.get(month) ?? 0,
        audioCount: row?.files ?? 0,
        clonedCount: row?.clones ?? 0,
        characters: row?.characters ?? 0,
        filesWithTextLength: row?.character_count ?? 0,
        durationSeconds: row?.duration_seconds ?? 0,
        filesWithDuration: row?.duration_count ?? 0,
        longestTextCharacters: row?.longest_text ?? 0,
      };
    });
  return {
    start,
    before,
    audience,
    ...audio.totals,
    newUsers: monthlyStats.reduce((n, row) => n + row.newUsers, 0),
    monthlyStats,
  };
}

runScript(import.meta.url, async () => {
  const { values } = parseCliArgs({
    options: {
      help: { type: 'boolean', short: 'h' },
      year: { type: 'string' },
      before: { type: 'string' },
      audience: { type: 'string' },
      'env-file': { type: 'string', multiple: true },
    },
  });
  if (values.help) {
    console.log(`pnpm export-wrapped --year YYYY --before YYYY-MM-DD --audience all|external [--env-file PATH]

Write read-only JSON totals from January 1 up to the exclusive UTC cutoff.
Use all to include internal accounts or external to match daily stats.`);
    return;
  }
  loadScriptEnv(values['env-file']);
  const snapshot = await exportWrapped(
    createScriptAdminClient({ readOnly: true }),
    values.year ?? '',
    values.before ?? '',
    values.audience ?? '',
  );
  console.log(JSON.stringify(snapshot, null, 2));
});
