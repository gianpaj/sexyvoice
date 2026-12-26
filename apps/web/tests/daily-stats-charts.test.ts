import { createHmac } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildDailyChartRows,
  buildProductConversions,
  buildSignupConversionRows,
  movingAverages,
} from '@/app/api/daily-stats/charts';
import { GET } from '@/app/api/daily-stats/charts/route';
import { VOICE_CLONING_MODELS } from '@/lib/clone/constants';
import { TELEGRAM_ADMIN_CHAT_ID } from '@/lib/telegram';

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(() => ({ client: 'admin' })),
  getAudioFilesInRange: vi.fn(async () => []),
  getCallSessionsInRange: vi.fn(async () => []),
  getCreditTransactionsInRange: vi.fn(async () => []),
  getInternalUserIds: vi.fn(async () => ['internal-1']),
  getProfilesInRange: vi.fn(async () => []),
}));

// tests/setup.ts mocks next/server; the route needs the real NextResponse.
vi.unmock('next/server');
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/app/api/daily-stats/queries', () => ({
  getAudioFilesInRange: mocks.getAudioFilesInRange,
  getCallSessionsInRange: mocks.getCallSessionsInRange,
  getCreditTransactionsInRange: mocks.getCreditTransactionsInRange,
  getInternalUserIds: mocks.getInternalUserIds,
  getProfilesInRange: mocks.getProfilesInRange,
}));

const CLONE_MODEL = VOICE_CLONING_MODELS[0] ?? '';

describe('buildDailyChartRows', () => {
  it('totals each metric per UTC day and fills empty days', () => {
    const rows = buildDailyChartRows(
      {
        audioFiles: [
          { created_at: '2026-09-09T10:00:00+00:00', model: 'gpro' },
          { created_at: '2026-09-09T11:00:00+00:00', model: CLONE_MODEL },
          { created_at: null, model: 'gpro' },
        ],
        calls: [
          {
            duration_seconds: 90,
            free_call: true,
            started_at: '2026-09-09T23:59:59+00:00',
          },
          {
            duration_seconds: 31,
            free_call: false,
            started_at: '2026-09-10T00:30:00+01:00',
          },
          {
            duration_seconds: 0,
            free_call: false,
            started_at: '2026-09-09T18:00:00+00:00',
          },
          {
            duration_seconds: 30,
            free_call: null,
            started_at: '2026-09-11T00:00:00+00:00',
          },
        ],
        creditTransactions: [
          {
            created_at: '2026-09-11T08:00:00+00:00',
            metadata: { dollarAmount: 10 },
            type: 'topup',
            user_id: 'p1',
          },
          {
            created_at: '2026-09-11T09:00:00+00:00',
            metadata: { dollarAmount: -2.5 },
            type: 'refund',
            user_id: 'p1',
          },
          {
            created_at: '2026-09-11T10:00:00+00:00',
            metadata: { reason: 'chargeback_dispute' },
            type: 'refund',
            user_id: 'p2',
          },
        ],
        profiles: [{ created_at: '2026-09-10T12:00:00+00:00', id: 'p1' }],
      },
      new Date('2026-09-09T00:00:00Z'),
      3,
    );

    expect(rows).toEqual([
      {
        audio: 1,
        callMinutes: 2,
        calls: 3,
        clonedAudio: 1,
        date: '2026-09-09',
        freeCallMinutes: 1.5,
        freeCalls: 1,
        paidCallMinutes: 31 / 60,
        paidCalls: 2,
        profiles: 0,
        revenueUsd: 0,
      },
      {
        audio: 0,
        callMinutes: 0,
        calls: 0,
        clonedAudio: 0,
        date: '2026-09-10',
        freeCallMinutes: 0,
        freeCalls: 0,
        paidCallMinutes: 0,
        paidCalls: 0,
        profiles: 1,
        revenueUsd: 0,
      },
      {
        audio: 0,
        callMinutes: 0.5,
        calls: 1,
        clonedAudio: 0,
        date: '2026-09-11',
        freeCallMinutes: 0,
        freeCalls: 0,
        paidCallMinutes: 0.5,
        paidCalls: 1,
        profiles: 0,
        revenueUsd: 7.5,
      },
    ]);
  });
});

describe('buildSignupConversionRows', () => {
  const timestamp = (day: number, hour = 12) =>
    new Date(Date.UTC(2026, 8, day, hour)).toISOString();
  const payment = (
    user_id: string,
    day: number,
    hour = 12,
    type: 'purchase' | 'topup' | 'refund' = 'purchase',
  ) => ({ created_at: timestamp(day, hour), metadata: null, type, user_id });

  it('counts first payments by signup day after each full seven-day window', () => {
    const days = [
      { date: '2026-09-01', profiles: 5 },
      ...Array.from({ length: 8 }, (_, index) => ({
        date: timestamp(index + 2).slice(0, 10),
        profiles: index === 1 ? 1 : 0,
      })),
    ];
    const rows = buildSignupConversionRows(
      {
        profiles: [
          ...['same-day', 'at-limit', 'late', 'refund', 'before-signup'].map(
            (id) => ({ id, created_at: timestamp(1) }),
          ),
          { id: 'incomplete', created_at: timestamp(3) },
        ],
        creditTransactions: [
          payment('same-day', 2, 12, 'topup'),
          payment('same-day', 1, 13),
          payment('at-limit', 8, 12, 'topup'),
          payment('late', 8, 13),
          payment('refund', 2, 12, 'refund'),
          payment('before-signup', 1, 11),
          payment('incomplete', 3, 13),
        ],
      },
      days,
    );

    expect(rows).toMatchObject([
      { date: '2026-09-01', rate: 2 / 5, movingAverage: null },
      { date: '2026-09-02', rate: null, movingAverage: null },
    ]);
  });

  it('groups the last 28 mature cohorts by distinct products before conversion', () => {
    const profiles = ['tts', 'clone', 'call', 'both', 'none', 'late'].map(
      (id) => ({ id, created_at: timestamp(id === 'late' ? 29 : 1) }),
    );
    const audio = (user_id: string, day: number, model = 'tts') => ({
      user_id,
      created_at: timestamp(day),
      model,
    });
    const call = (user_id: string, duration_seconds: number) => ({
      user_id,
      started_at: timestamp(2),
      status: 'completed',
      duration_seconds,
    });
    const rows = buildProductConversions(
      {
        profiles,
        creditTransactions: [
          payment('tts', 4),
          payment('tts', 3),
          payment('none', 2),
          payment('clone', 9),
        ],
        audioFiles: [
          audio('tts', 2),
          audio('tts', 2),
          audio('tts', 3, CLONE_MODEL),
          audio('clone', 2, CLONE_MODEL),
          audio('clone', 9),
          audio('both', 1),
          audio('none', 0),
          audio('none', 3),
        ],
        calls: [call('call', 11), call('both', 20), call('clone', 10)],
      },
      new Date(timestamp(36, 0)),
    );
    expect(rows).toEqual(
      ['tts', 'clone', 'calls', 'multiple', 'none'].map((segment, i) => ({
        segment,
        signups: 1,
        payers: i === 0 || i === 4 ? 1 : 0,
        rate: i === 0 || i === 4 ? 1 : 0,
      })),
    );
  });

  it('weights 28 complete cohorts and keeps the seven-day payment cutoff', () => {
    const days = Array.from({ length: 36 }, (_, i) => ({
      date: timestamp(i + 1).slice(0, 10),
      profiles: Number(i === 0) + 3 * Number(i === 27),
    }));
    const rows = buildSignupConversionRows(
      {
        profiles: [
          { id: 'early', created_at: timestamp(1) },
          { id: 'late', created_at: timestamp(28) },
        ],
        creditTransactions: [payment('early', 8), payment('late', 35, 13)],
      },
      days,
    );
    expect(rows[26]?.longAverage).toBeNull();
    expect(rows[27]).toMatchObject({ longAverage: 0.25, movingAverage: 0 });
    expect(rows[28]?.longAverage).toBe(0);
  });

  it('weights the moving average by signups over the trailing seven days', () => {
    const profiles = [
      { id: 'early', created_at: timestamp(1) },
      ...Array.from({ length: 3 }, (_, i) => ({
        id: `later-${i}`,
        created_at: timestamp(7),
      })),
    ];
    const days = Array.from({ length: 15 }, (_, index) => {
      const date = timestamp(index + 1).slice(0, 10);
      return {
        date,
        profiles: profiles.filter((profile) =>
          profile.created_at.startsWith(date),
        ).length,
      };
    });
    const rows = buildSignupConversionRows(
      {
        profiles,
        creditTransactions: [payment('early', 1), payment('later-0', 8)],
      },
      days,
    );

    expect(rows.slice(0, 6).every((row) => row.movingAverage === null)).toBe(
      true,
    );
    expect(rows.slice(6)).toMatchObject([
      { date: '2026-09-07', rate: 1 / 3, movingAverage: 2 / 4 },
      { date: '2026-09-08', rate: null, movingAverage: 1 / 3 },
    ]);
  });
});

describe('movingAverages', () => {
  it('returns null for every day when there is no full window', () => {
    expect(movingAverages([7, 0, 14], 7)).toEqual([null, null, null]);
  });

  it('includes the plotted day and zero-activity days in each full window', () => {
    expect(movingAverages([7, 0, 0, 0, 0, 0, 14, 21], 7)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      3,
      5,
    ]);
  });
});

const BOT_TOKEN = '123456:test-token';

// Signs init data the way Telegram does for a Mini App.
function initData(userId: number) {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: userId }),
  };
  const dataCheckString = Object.keys(fields)
    .sort()
    .map((key) => `${key}=${fields[key]}`)
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData')
    .update(BOT_TOKEN)
    .digest();
  const hash = createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

const request = (authorization?: string) =>
  new NextRequest('https://sexyvoice.test/api/daily-stats/charts', {
    headers: authorization ? { authorization } : {},
  });

describe('GET /api/daily-stats/charts', () => {
  beforeEach(() => {
    vi.stubEnv(
      'TELEGRAM_WEBHOOK_URL',
      `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
    );
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it.each([
    ['no Authorization header', undefined],
    ['another scheme', `Bearer ${initData(TELEGRAM_ADMIN_CHAT_ID)}`],
    ['another Telegram user', `tma ${initData(TELEGRAM_ADMIN_CHAT_ID + 1)}`],
  ])('returns 401 for %s before reading data', async (_, authorization) => {
    const response = await GET(request(authorization));

    expect(response.status).toBe(401);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('returns 401 when the bot token is missing', async () => {
    vi.stubEnv('TELEGRAM_WEBHOOK_URL', '');

    const response = await GET(
      request(`tma ${initData(TELEGRAM_ADMIN_CHAT_ID)}`),
    );

    expect(response.status).toBe(401);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('uses the existing 30-day range for the admin, excluding internal users', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-30T12:00:00Z'));
    const response = await GET(
      request(`tma ${initData(TELEGRAM_ADMIN_CHAT_ID)}`),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.baselineDays).toBe(14);
    expect(body.days).toHaveLength(30);
    expect(body.signupConversions).toHaveLength(23);
    expect(body.signupConversions.at(-1)).toEqual({
      date: '2026-09-22',
      signups: 0,
      payers: 0,
      longAverage: null,
      rate: null,
      movingAverage: null,
    });
    for (const fetchInRange of [
      mocks.getAudioFilesInRange,
      mocks.getCallSessionsInRange,
      mocks.getCreditTransactionsInRange,
      mocks.getProfilesInRange,
    ]) {
      expect(fetchInRange).toHaveBeenCalledExactlyOnceWith(
        { client: 'admin' },
        new Date(
          fetchInRange === mocks.getAudioFilesInRange ||
            fetchInRange === mocks.getCallSessionsInRange
            ? '2026-08-26T00:00:00Z'
            : '2026-08-04T00:00:00Z',
        ),
        new Date('2026-09-30T00:00:00Z'),
        ['internal-1'],
      );
    }
  });
});
