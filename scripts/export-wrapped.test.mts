import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';

import { exportWrapped } from './export-wrapped.mts';
import { createReadOnlyFetch } from './lib/supabase.mts';

test('export uses read-only UTC requests and sums only this year', async () => {
  const requests = new Map<string, URLSearchParams>();
  const client = createClient<Database>('http://localhost:54321', 'test', {
    global: {
      fetch: createReadOnlyFetch((input) => {
        const url = new URL(String(input));
        requests.set(url.pathname, url.searchParams);
        const respond = (rows: unknown[]) =>
          Promise.resolve(Response.json(rows));
        if (url.pathname.endsWith('/profiles'))
          return respond([{ id: 'internal' }]);
        if (url.pathname.endsWith('/get_monthly_signups')) {
          return respond([
            { signup_month: '2026-12-01', signups: 11 },
            { signup_month: '2027-02-01', signups: 3 },
          ]);
        }
        return respond([
          {
            audio_month: '2027-01-01',
            files: 5,
            clones: 3,
            characters: 8,
            character_count: 1,
            duration_seconds: 4,
            duration_count: 2,
            longest_text: 8,
          },
          {
            audio_month: '2027-12-01',
            files: 1,
            clones: 0,
            characters: 4,
            character_count: 1,
            duration_seconds: 0,
            duration_count: 0,
            longest_text: 4,
          },
        ]);
      }),
    },
  });
  const result = await exportWrapped(client, '2027', '2027-12-16', 'external');
  const signups = requests.get('/rest/v1/rpc/get_monthly_signups');
  assert.equal(signups?.get('p_exclude_user_ids'), '{internal}');
  assert.equal(signups?.get('p_before'), '2027-12-16T00:00:00.000Z');
  const audio = requests.get('/rest/v1/rpc/get_monthly_audio');
  assert.equal(audio?.get('p_include_internal'), 'false');
  assert.equal(audio?.get('p_start'), '2027-01-01');
  assert.equal(audio?.get('p_before'), '2027-12-16');
  assert.equal(result.monthlyStats.length, 12);
  assert.equal(result.newUsers, 3);
  assert.equal(result.totalAudioFiles, 6);
  assert.equal(result.totalClonedAudioFiles, 3);
  assert.equal(result.audioCoverage, 'lower bound');
  assert.equal(result.filesWithTextLength, 2);
  assert.equal(result.totalCharactersGenerated, 12);
  assert.equal(result.totalDurationSeconds, 4);
  assert.equal(result.averageTextLength, 6);
  assert.equal(result.longestTextCharacters, 8);
  assert.equal(result.filesWithDuration, 2);
  assert.equal(result.monthlyStats[1].audioCount, 0);
  assert.equal(result.monthlyStats[11].audioCount, 1);
  requests.clear();
  const fullYear = await exportWrapped(client, '2027', '2028-01-01', 'all');
  assert.equal(fullYear.monthlyStats.length, 12);
  assert.equal(
    requests.get('/rest/v1/rpc/get_monthly_audio')?.get('p_before'),
    '2028-01-01',
  );
  assert.equal(requests.has('/rest/v1/profiles'), false);
  assert.equal(
    requests.get('/rest/v1/rpc/get_monthly_audio')?.get('p_include_internal'),
    'true',
  );
  assert.equal(
    requests.get('/rest/v1/rpc/get_monthly_signups')?.get('p_exclude_user_ids'),
    '{}',
  );
  for (const date of ['2027-02-29', '2028-01-02', '2027-01-01']) {
    await assert.rejects(
      exportWrapped(client, '2027', date, 'all'),
      /Expected/,
    );
  }
});
