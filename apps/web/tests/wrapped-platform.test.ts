import { afterEach, expect, it, vi } from 'vitest';

import { GET } from '@/app/api/wrapped/platform/route';

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from, rpc }),
}));

afterEach(() => vi.unstubAllEnvs());

it('counts Voxtral, Chatterbox and saved Inworld voices as clones in Wrapped totals', async () => {
  vi.stubEnv('NODE_ENV', 'development');
  rpc.mockResolvedValueOnce({
    data: [
      { signup_month: '2026-09-01', signups: 3 },
      { signup_month: '2026-10-01', signups: 7 },
    ],
    error: null,
  });
  const audio = [
    'voxtral-mini-tts-2603',
    'voxtral-mini-tts-3-0',
    'voxtral-mini-tts-3-1',
    'resemble-ai/chatterbox',
    'resemble-ai/chatterbox-multilingual',
    'inworld-tts-2',
    'gemini-2.5-pro',
  ].map((model, index) => ({
    created_at: '2026-10-01T00:00:00Z',
    duration: 10,
    id: String(index),
    model,
    text_content: 'Hello',
    voice_id: 'voice',
    voices: null,
  }));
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
      is: () => query,
      range: async () => result,
      eq: async () => result,
      in: async () => result,
    };
    return query;
  });

  const response = await GET();
  expect(rpc).toHaveBeenCalledExactlyOnceWith('get_monthly_signups', {});
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    totalUsers: 10,
    monthlyStats: [
      { month: 'Sep 2026', userCount: 3 },
      { month: 'Oct 2026', userCount: 7, audioCount: 7, revenue: 12 },
    ],
    totalAudioFiles: 7,
    totalClonedAudioFiles: 6,
  });
});
