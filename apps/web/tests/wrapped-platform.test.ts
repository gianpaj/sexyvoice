import { afterEach, expect, it, vi } from 'vitest';

import { GET } from '@/app/api/wrapped/platform/route';

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from, rpc }),
}));

afterEach(() => vi.unstubAllEnvs());

it('uses all audiences for historical totals and retained files for voice rankings', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  rpc
    .mockResolvedValueOnce({
      data: [
        {
          audio_month: '2026-10-01',
          files: 7,
          clones: 6,
          characters: 30,
          character_count: 5,
          duration_seconds: 24,
          duration_count: 2,
          longest_text: 12,
        },
      ],
      error: null,
    })
    .mockResolvedValueOnce({
      data: [
        { signup_month: '2026-09-01', signups: 3 },
        { signup_month: '2026-10-01', signups: 7 },
      ],
      error: null,
    });
  const audio = [{ id: '1', voice_id: 'voice', voices: { name: 'Alice' } }];
  from.mockImplementation((table: string) => {
    const rows: Record<string, unknown[]> = {
      audio_files: audio,
      credit_transactions: [
        {
          created_at: '2026-09-30T23:30:00-01:00',
          metadata: { dollarAmount: 12 },
        },
      ],
    };
    const result = { data: rows[table] ?? [], error: null };
    const query = {
      select: () => query,
      order: () => query,
      limit: () =>
        Object.assign(Promise.resolve(result), {
          gt: async () => ({ data: [], error: null }),
        }),
      eq: async () => result,
      in: async () => result,
    };
    return query;
  });

  const response = await GET();
  expect(rpc).toHaveBeenCalledWith('get_monthly_signups', {}, { get: true });
  expect(rpc).toHaveBeenCalledWith(
    'get_monthly_audio',
    { p_include_internal: true },
    { get: true },
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    totalUsers: 10,
    averageTextLength: 6,
    filesWithDuration: 2,
    filesWithTextLength: 5,
    totalDurationSeconds: 24,
    totalCharactersGenerated: 30,
    longestTextCharacters: 12,
    audioCoverage: 'lower bound',
    voiceCoverage: 'retained files only',
    topVoices: [{ name: 'Alice', count: 1 }],
    totalUniqueVoicesUsed: 1,
    monthlyStats: [
      { month: 'Sep 2026', userCount: 3 },
      { month: 'Oct 2026', userCount: 7, audioCount: 7, revenue: 12 },
    ],
    totalAudioFiles: 7,
    totalClonedAudioFiles: 6,
  });
});

it('keeps the Wrapped API disabled in production', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  expect((await GET()).status).toBe(401);
});
