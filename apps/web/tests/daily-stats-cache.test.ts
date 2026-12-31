import assert from 'node:assert/strict';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '@/app/api/daily-stats/route';
import { ModelId } from '@/data/models';
import { CLONED_VOICE_ID } from '@/lib/call-voices';

const mocks = vi.hoisted(() => ({
  captureCheckIn: vi.fn(() => 'test-check-in'),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  createAdminClient: vi.fn(),
  existsSync: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
  from: vi.fn(),
  rpc: vi.fn(),
  getContributionData: vi.fn().mockResolvedValue({
    audioUsage: {},
    calls: [],
    events: [],
    linkedCallIds: [],
  }),
  getUserIdByStripeCustomerId: vi.fn(),
  queries: {
    getAllCreditTransactions: vi.fn().mockResolvedValue([]),
    getAudioFilesInRange: vi.fn().mockResolvedValue([]),
    getCallFeedbackInRange: vi.fn().mockResolvedValue([]),
    getCallSessionsInRange: vi.fn().mockResolvedValue([]),
    getCharactersInRange: vi.fn().mockResolvedValue([]),
    getClonedAudioFilesInRange: vi.fn().mockResolvedValue([]),
    getCreditTransactionsInRange: vi.fn().mockResolvedValue([]),
    getInternalUserIds: vi.fn().mockResolvedValue([]),
    getSignupsInRange: vi.fn().mockResolvedValue([]),
    getProfileUsernamesByIds: vi.fn().mockResolvedValue(new Map()),
    getPublicCharacterIds: vi.fn().mockResolvedValue([]),
    getUsageEventsInRange: vi.fn().mockResolvedValue([]),
  },
  readFileSync: vi.fn(),
  redis: {
    countActiveCustomerSubscriptions: vi.fn().mockResolvedValue(0),
    findNextSubscriptionDueForPayment: vi.fn().mockResolvedValue(null),
    getActiveSubscriptionsMrr: vi.fn().mockResolvedValue(null),
  },
  writeFileSync: vi.fn(),
}));

// Exercise real request parsing and response headers, not the setup mock.
vi.unmock('next/server');

vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  existsSync: mocks.existsSync,
  readFileSync: mocks.readFileSync,
  writeFileSync: mocks.writeFileSync,
}));
vi.mock('@sentry/nextjs', () => ({
  captureCheckIn: mocks.captureCheckIn,
  captureException: mocks.captureException,
  captureMessage: mocks.captureMessage,
  flush: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/lib/supabase/queries', () => ({
  getUserIdByStripeCustomerId: mocks.getUserIdByStripeCustomerId,
}));
vi.mock('@/lib/redis/queries', () => mocks.redis);
vi.mock('@/app/api/daily-stats/queries', () => mocks.queries);
vi.mock('@/app/api/daily-stats/contribution-queries', () => ({
  getContributionData: mocks.getContributionData,
}));
vi.mock('@/lib/clone/inworld', () => ({
  countInworldWorkspaceVoices: vi.fn().mockResolvedValue(1234),
  INWORLD_WORKSPACE_VOICE_LIMIT: 3000,
}));

const CACHE_FILE = join(process.cwd(), '.daily-stats-cache.json');
const REPORT_DATE = '2026-09-12';
const WEBHOOK = 'https://telegram.invalid/daily-stats';

// One recorded $4.31 call cost yesterday, so a dropped or emptied cache entry
// changes the report.
function callUsageContribution() {
  return {
    audioUsage: {},
    calls: [],
    events: [
      {
        dollar_amount: 4.31,
        duration_seconds: 300,
        id: 'call-usage',
        input_chars: null,
        metadata: {},
        model: 'grok-voice-think-fast-2.0',
        occurred_at: '2026-09-11T12:00:00Z',
        source_id: 'call-1',
        source_type: 'live_call',
        user_id: 'customer',
      },
    ],
    linkedCallIds: [],
  };
}

function validCache() {
  const emptyResult = { count: 0, data: [], error: null };
  return {
    activeSubscribersCount: 0,
    allCreditTransactions: [],
    allTimePurchaseTransactions: [],
    apiKeysYesterdayResult: emptyResult,
    audio14dResult: emptyResult,
    audioTotalCount: 0,
    audioYesterdayResult: emptyResult,
    callSessionsResult: emptyResult,
    callFeedback14d: [],
    clonesResult: emptyResult,
    characters14dResult: emptyResult,
    contributionData: {
      audioUsage: {},
      calls: [],
      events: [],
      linkedCallIds: [],
    },
    nextSubscriptionDueForPayment: null,
    recentSignups: [],
    totalSignups: 0,
    publicCharacterIds: [],
    reportDate: REPORT_DATE,
    subscriptionsMrr: null,
    usageEvents14dResult: emptyResult,
    version: 13,
  };
}

function request(query = '', authorization?: string) {
  return new NextRequest(`http://localhost/api/daily-stats${query}`, {
    headers: authorization ? { authorization } : undefined,
  });
}

function expectFreshQueries() {
  expect(mocks.from).toHaveBeenCalledWith('audio_files');
  expect(mocks.queries.getAudioFilesInRange).toHaveBeenCalledOnce();
  expect(mocks.queries.getAllCreditTransactions).toHaveBeenCalledOnce();
  for (const query of Object.values(mocks.redis)) {
    expect(query).toHaveBeenCalledOnce();
  }
}

function expectNoCacheAccess() {
  expect(mocks.existsSync).not.toHaveBeenCalled();
  expect(mocks.readFileSync).not.toHaveBeenCalled();
  expect(mocks.writeFileSync).not.toHaveBeenCalled();
}

describe('GET /api/daily-stats cache', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('CRON_SECRET', 'test-cron-secret');
    vi.stubEnv('TELEGRAM_WEBHOOK_URL', WEBHOOK);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${REPORT_DATE}T12:00:00Z`));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.fetch.mockReset().mockRejectedValue(new Error('Unexpected fetch'));
    vi.stubGlobal('fetch', mocks.fetch);
    mocks.existsSync.mockReturnValue(false);
    mocks.readFileSync.mockReturnValue('{malformed cache');
    mocks.from.mockImplementation(() => {
      // Supabase builders support both fluent filters and Promise resolution.
      return Object.assign(
        Promise.resolve({ count: 0, data: [], error: null }),
        {
          gte: vi.fn().mockReturnThis(),
          lt: vi.fn().mockReturnThis(),
          notIn: vi.fn().mockReturnThis(),
          or: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
        },
      );
    });
    mocks.rpc.mockImplementation(async (name: string) => ({
      data:
        name === 'get_monthly_audio'
          ? [{ audio_month: '2025-01-01', files: 117_152 }]
          : [{ signup_month: '2025-01-01', signups: 42 }],
      error: null,
    }));
    mocks.createAdminClient.mockReturnValue({
      from: mocks.from,
      rpc: mocks.rpc,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    expect(mocks.getUserIdByStripeCustomerId).not.toHaveBeenCalled();
    expect(mocks.captureException).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'cache=off skips reads and writes when cache exists=%s',
    async (exists) => {
      mocks.existsSync.mockReturnValue(exists);

      const response = await GET(request('?cache=off'));
      assert(response);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(response.headers.get('X-Daily-Stats-Cache')).toBe('bypass');
      expectNoCacheAccess();
      expectFreshQueries();
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.captureCheckIn).not.toHaveBeenCalled();
    },
  );

  it.each(['', '?cache=on', '?cache=OFF'])(
    'reads a valid cache without rewriting it for query "%s"',
    async (query) => {
      mocks.existsSync.mockReturnValue(true);
      mocks.readFileSync.mockReturnValue(JSON.stringify(validCache()));

      const response = await GET(request(query));
      assert(response);

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(response.headers.get('Cache-Control')).toBeNull();
      expect(response.headers.get('X-Daily-Stats-Cache')).toBeNull();
      expect(mocks.existsSync).toHaveBeenCalledWith(CACHE_FILE);
      expect(mocks.readFileSync).toHaveBeenCalledExactlyOnceWith(
        CACHE_FILE,
        'utf-8',
      );
      expect(mocks.writeFileSync).not.toHaveBeenCalled();
      expect(mocks.from).not.toHaveBeenCalled();
      // Internal-user lookup still runs even when report data is cached.
      expect(mocks.queries.getInternalUserIds).toHaveBeenCalledOnce();
      for (const [name, queryMock] of Object.entries(mocks.queries)) {
        if (name !== 'getInternalUserIds') {
          expect(queryMock).not.toHaveBeenCalled();
        }
      }
      for (const queryMock of Object.values(mocks.redis)) {
        expect(queryMock).not.toHaveBeenCalled();
      }
      expect(mocks.fetch).not.toHaveBeenCalled();
    },
  );

  it('reports contribution from the cache without fresh reads', async () => {
    const cached = {
      ...validCache(),
      contributionData: callUsageContribution(),
      allCreditTransactions: [
        {
          amount: 50_000,
          created_at: '2026-09-11T12:00:00Z',
          description: 'Purchase',
          id: 'payment',
          metadata: { dollarAmount: 25 },
          profiles: null,
          type: 'purchase',
          user_id: 'customer',
        },
      ],
      audioYesterdayResult: {
        count: 2,
        data: [{ model: 'xai' }, { model: 'inworld-tts-2' }],
        error: null,
      },
    };
    mocks.existsSync.mockReturnValue(true);
    mocks.readFileSync.mockReturnValue(JSON.stringify(cached));

    const response = await GET(request());
    assert(response);
    expect(response.status).toBe(200);
    const report = await response.text();
    expect(report).toContain('$25.00 collected');
    expect(report).toContain('  - AI usage (est.): $4.31 new\n');
    expect(report).not.toContain('Estimated usage cost:');
    // Well below the limit, so no warning.
    expect(report).not.toContain('Inworld voices:');
    // Inworld clones count under Cloned, not Top models.
    expect(report).toMatch(/Top models: (?!.*Inworld).*$/m);
    expect(mocks.queries.getCreditTransactionsInRange).not.toHaveBeenCalled();
    expect(mocks.queries.getAllCreditTransactions).not.toHaveBeenCalled();
    expect(mocks.getContributionData).not.toHaveBeenCalled();
    expect(mocks.writeFileSync).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'splits calls by character and voice with cached activity=%s',
    async (cached) => {
      const audio = [{ model: 'xai' }];
      const publicCharacterIds = ['public-1'];
      const calls = [
        {
          character_id: 'mine',
          model: ModelId.INWORLD_TTS,
          voice_id: CLONED_VOICE_ID,
          started_at: '2026-09-10T23:59:59.999Z',
          status: 'completed',
        },
        {
          character_id: 'mine',
          model: 'mistral-tts',
          voice_id: CLONED_VOICE_ID,
          started_at: '2026-09-11T00:00:00Z',
          status: 'completed',
        },
        // An unsaved custom prompt has no character.
        {
          character_id: null,
          model: ModelId.INWORLD_TTS,
          voice_id: CLONED_VOICE_ID,
          started_at: '2026-09-11T12:00:00Z',
          status: 'failed',
        },
        {
          character_id: 'public-1',
          model: 'grok-voice-think-fast-1.0',
          voice_id: 'voice-ara-id',
          started_at: '2026-09-11T13:00:00Z',
          status: 'completed',
        },
        {
          character_id: 'mine',
          model: ModelId.GROK_VOICE_THINK_FAST_2_0,
          voice_id: 'voice-ara-id',
          started_at: '2026-09-11T14:00:00Z',
          status: 'completed',
        },
      ].map((call, index) => ({
        credits_used: 0,
        duration_seconds: 0,
        free_call: false,
        id: `call-${index}`,
        ...call,
      }));
      if (cached) {
        mocks.existsSync.mockReturnValue(true);
        mocks.readFileSync.mockReturnValue(
          JSON.stringify({
            ...validCache(),
            audioYesterdayResult: { data: audio, error: null },
            callSessionsResult: { data: calls, error: null },
            publicCharacterIds,
          }),
        );
      } else {
        mocks.queries.getAudioFilesInRange.mockResolvedValueOnce(audio);
        mocks.queries.getCallSessionsInRange.mockResolvedValueOnce(calls);
        mocks.queries.getPublicCharacterIds.mockResolvedValueOnce(
          publicCharacterIds,
        );
      }

      const response = await GET(request());
      assert(response);
      expect(response.status).toBe(200);
      const report = await response.text();
      expect(report).toContain('📞 Calls: 4 · 0m · avg 0s\n');
      // The cloned call on the prior day stays out of yesterday's count.
      expect(report).toContain(
        '  - Characters: 1 predefined · 3 custom (2 cloned voice) · 0 created\n',
      );
      expect(mocks.fetch).not.toHaveBeenCalled();
      if (!cached) {
        // Yesterday plus the 14 days before it.
        expect(
          mocks.queries.getCallSessionsInRange,
        ).toHaveBeenCalledExactlyOnceWith(
          mocks.createAdminClient.mock.results[0].value,
          new Date('2026-08-28T00:00:00Z'),
          new Date('2026-09-12T00:00:00Z'),
          [],
        );
      }
    },
  );

  it.each([false, true])(
    'reports new custom characters with cached activity=%s',
    async (cached) => {
      const audio = [{ model: 'xai' }];
      const characters = [
        { id: 'earlier', created_at: '2026-09-10T23:59:59.999Z' },
        { id: 'midnight', created_at: '2026-09-11T00:00:00Z' },
        { id: 'later', created_at: '2026-09-11T23:59:59.999Z' },
      ];
      mocks.queries.getInternalUserIds.mockResolvedValueOnce(['internal']);
      if (cached) {
        mocks.existsSync.mockReturnValue(true);
        mocks.readFileSync.mockReturnValue(
          JSON.stringify({
            ...validCache(),
            audioYesterdayResult: { data: audio, error: null },
            characters14dResult: { data: characters, error: null },
          }),
        );
      } else {
        mocks.queries.getAudioFilesInRange.mockResolvedValueOnce(audio);
        mocks.queries.getCharactersInRange.mockResolvedValueOnce(characters);
      }

      const response = await GET(request());
      assert(response);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(' · 2 created\n');
      if (cached) {
        expect(mocks.queries.getCharactersInRange).not.toHaveBeenCalled();
      } else {
        expect(
          mocks.queries.getCharactersInRange,
        ).toHaveBeenCalledExactlyOnceWith(
          mocks.createAdminClient.mock.results[0].value,
          new Date('2026-08-29T00:00:00Z'),
          new Date('2026-09-12T00:00:00Z'),
          ['internal'],
        );
      }
    },
  );

  it('refreshes activity caches from an older version', async () => {
    mocks.existsSync.mockReturnValue(true);
    mocks.readFileSync.mockReturnValue(
      JSON.stringify({ ...validCache(), version: 12 }),
    );

    const response = await GET(request());
    assert(response);
    expect(response.status).toBe(200);
    expectFreshQueries();
    expect(mocks.queries.getCharactersInRange).toHaveBeenCalledOnce();
    expect(mocks.queries.getCallSessionsInRange).toHaveBeenCalledOnce();
    expect(mocks.queries.getPublicCharacterIds).toHaveBeenCalledOnce();
    expect(mocks.queries.getCallFeedbackInRange).toHaveBeenCalledOnce();
    expect(mocks.writeFileSync).toHaveBeenCalledOnce();
  });

  it('flags call health against the 14 days before yesterday', async () => {
    const at = (day: string) => ({
      character_id: null,
      credits_used: 0,
      duration_seconds: 60,
      free_call: false,
      id: `call-${day}-${Math.random()}`,
      model: 'grok-voice-think-fast-2.0',
      started_at: `${day}T12:00:00Z`,
      status: 'completed',
    });
    // One call yesterday, one a day for the 13 days before it, and two on the
    // 14th day back: a 15/14 baseline puts yesterday below trend. Averaging
    // the 14 days up to and including yesterday would give 14/14 instead.
    const priorDays = Array.from({ length: 13 }, (_, index) =>
      at(new Date(Date.UTC(2026, 7, 29 + index)).toISOString().slice(0, 10)),
    );
    mocks.queries.getAudioFilesInRange.mockResolvedValueOnce([
      { model: 'xai' },
    ]);
    mocks.queries.getCallSessionsInRange.mockResolvedValueOnce([
      at('2026-08-28'),
      at('2026-08-28'),
      ...priorDays,
      at('2026-09-11'),
    ]);

    const response = await GET(request('?cache=off'));
    assert(response);
    expect(await response.text()).toContain(
      '- Calls: 🟡 below trend (1 calls, 1m 0s)',
    );
  });

  it('requests signup totals before today without internal accounts', async () => {
    mocks.queries.getInternalUserIds.mockResolvedValueOnce(['internal']);
    mocks.queries.getAudioFilesInRange.mockResolvedValueOnce([
      { model: 'xai' },
    ]);
    mocks.queries.getSignupsInRange.mockResolvedValueOnce([
      { created_at: '2026-09-11T00:00:00Z', id: 'yesterday' },
      { created_at: '2026-08-29T00:00:00Z', id: 'earlier' },
    ]);
    const response = await GET(request('?cache=off'));
    assert(response);
    const report = await response.text();
    expect(report).toContain('New Signups: 1');
    expect(report).toContain('All-time: 42');
    expect(mocks.queries.getSignupsInRange).toHaveBeenCalledExactlyOnceWith(
      mocks.createAdminClient.mock.results[0].value,
      new Date('2026-08-29T00:00:00Z'),
      new Date('2026-09-12T00:00:00Z'),
      ['internal'],
    );
    expect(report).toContain('All-time: at least 117,152');
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_monthly_audio',
      {
        p_before: REPORT_DATE,
        p_include_internal: false,
        p_counts_only: true,
      },
      { get: true },
    );
    expect(mocks.rpc).toHaveBeenCalledWith(
      'get_monthly_signups',
      {
        p_before: new Date(REPORT_DATE).toISOString(),
        p_exclude_user_ids: ['internal'],
      },
      { get: true },
    );
  });

  it.each(['get_monthly_audio', 'get_monthly_signups'])(
    'does not cache a report when %s fails',
    async (failedRpc) => {
      const error = new Error(`${failedRpc} failed`);
      mocks.rpc.mockImplementation((name: string) =>
        Promise.resolve(
          name === failedRpc
            ? { data: null, error }
            : { data: [], error: null },
        ),
      );
      await expect(GET(request())).rejects.toBe(error);
      expect(mocks.writeFileSync).not.toHaveBeenCalled();
    },
  );

  it('writes fresh results when the default cache is missing', async () => {
    mocks.getContributionData.mockResolvedValueOnce(callUsageContribution());

    const response = await GET(request());
    assert(response);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get('X-Daily-Stats-Cache')).toBeNull();
    expect(mocks.existsSync).toHaveBeenCalledWith(CACHE_FILE);
    expect(mocks.readFileSync).not.toHaveBeenCalled();
    expectFreshQueries();
    expect(mocks.writeFileSync).toHaveBeenCalledExactlyOnceWith(
      CACHE_FILE,
      expect.any(String),
    );
    const cached = JSON.parse(mocks.writeFileSync.mock.calls[0][1]);
    expect(cached).toMatchObject({
      allCreditTransactions: [],
      audio14dResult: { count: 0 },
      audioYesterdayResult: { data: [], error: null },
      totalSignups: 42,
      publicCharacterIds: [],
      reportDate: REPORT_DATE,
      usageEvents14dResult: { data: [], error: null },
      version: 13,
    });
    expect(cached.contributionData).toEqual(callUsageContribution());
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  describe('production authentication', () => {
    beforeEach(() => {
      vi.stubEnv('NODE_ENV', 'production');
      mocks.existsSync.mockReturnValue(true);
    });

    it.each([
      ['', undefined],
      ['', 'Bearer wrong-secret'],
      ['?cache=off', undefined],
      ['?cache=off', 'Bearer wrong-secret'],
    ])('rejects query "%s" with authorization %s', async (query, auth) => {
      const response = await GET(request(query, auth));
      assert(response);

      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ error: 'Unauthorized' });
      expect(response.headers.get('X-Daily-Stats-Cache')).toBeNull();
      expectNoCacheAccess();
      expect(mocks.createAdminClient).not.toHaveBeenCalled();
      for (const queryMock of Object.values(mocks.queries)) {
        expect(queryMock).not.toHaveBeenCalled();
      }
      for (const queryMock of Object.values(mocks.redis)) {
        expect(queryMock).not.toHaveBeenCalled();
      }
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.captureCheckIn).not.toHaveBeenCalled();
    });

    it('fails closed when CRON_SECRET is unset instead of accepting "Bearer undefined"', async () => {
      vi.stubEnv('CRON_SECRET', undefined);

      const response = await GET(request('', 'Bearer undefined'));
      assert(response);

      expect(response.status).toBe(500);
      expect(mocks.captureMessage).toHaveBeenCalledExactlyOnceWith(
        'CRON_SECRET is not configured',
      );
      expectNoCacheAccess();
      expect(mocks.createAdminClient).not.toHaveBeenCalled();
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.captureCheckIn).not.toHaveBeenCalled();
    });

    it.each(['', '?cache=off'])(
      'accepts the cron secret and ignores disk cache for query "%s"',
      async (query) => {
        mocks.fetch.mockResolvedValueOnce(new Response('{}'));

        const response = await GET(request(query, 'Bearer test-cron-secret'));
        assert(response);

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true });
        expect(response.headers.get('Cache-Control')).toBeNull();
        expect(response.headers.get('X-Daily-Stats-Cache')).toBeNull();
        expectNoCacheAccess();
        expectFreshQueries();
        expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith(
          WEBHOOK,
          expect.objectContaining({
            body: expect.stringContaining(
              'No audio files generated yesterday!',
            ),
            method: 'POST',
          }),
        );
        expect(mocks.captureCheckIn).toHaveBeenCalledTimes(2);
        expect(mocks.captureCheckIn).toHaveBeenNthCalledWith(1, {
          monitorSlug: 'telegram-bot-daily-stats',
          status: 'in_progress',
        });
        expect(mocks.captureCheckIn).toHaveBeenNthCalledWith(2, {
          checkInId: 'test-check-in',
          monitorSlug: 'telegram-bot-daily-stats',
          status: 'ok',
        });
      },
    );
  });
});
