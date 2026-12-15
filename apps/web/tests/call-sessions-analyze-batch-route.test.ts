import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  collectCallAnalysisBatchResults: vi.fn(),
  createCallAnalysisBatch: vi.fn(),
  getBatchState: vi.fn(),
  queries: {
    claimPendingCallAnalyses: vi.fn(),
    expireStaleCallAnalysisClaims: vi.fn(),
    getAnalyzedSessionIds: vi.fn(),
    getInFlightCallAnalysisBatches: vi.fn(),
    getPendingCallAnalyses: vi.fn(),
    getSubmittedCallAnalysesForBatch: vi.fn(),
    markCallAnalysesCompleted: vi.fn(),
    markCallAnalysisFailed: vi.fn(),
    releaseCallAnalysisClaims: vi.fn(),
    setCallAnalysisBatchId: vi.fn(),
    upsertCallSessionAnalysis: vi.fn(),
  },
  waitForBatch: vi.fn(),
}));

vi.unmock('next/server');

vi.mock('@sentry/nextjs', () => ({
  captureException: mocks.captureException,
  captureMessage: mocks.captureMessage,
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ client: 'admin' }),
}));
vi.mock('@/lib/supabase/call-analysis-queries', () => ({
  ...mocks.queries,
  MAX_CALL_ANALYSIS_ATTEMPTS: 3,
}));
// Keep the pure prepare phase real so the route is exercised against actual
// prompt building; only the paid xAI call is mocked.
vi.mock('@/lib/ai/call-analysis-batch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/call-analysis-batch')>()),
  collectCallAnalysisBatchResults: mocks.collectCallAnalysisBatchResults,
  createCallAnalysisBatch: mocks.createCallAnalysisBatch,
}));
vi.mock('@/lib/ai/xai-batch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/xai-batch')>()),
  getBatchState: mocks.getBatchState,
  waitForBatch: mocks.waitForBatch,
}));

import { GET } from '@/app/api/call-sessions/analyze/batch/route';
import { resolveCallAnalysisBatchOutcome } from '@/lib/ai/call-analysis-batch';
import { extractBatchOutcome } from '@/lib/ai/xai-batch';

const analysis = {
  ai_compliance_issues: null,
  conversation_quality: 'flowing',
  key_user_requests: [],
  language: 'en',
  notable_patterns: null,
  topic_category: 'casual_chat',
  topic_subcategory: 'smalltalk',
  user_engagement_level: 'high',
  user_sentiment: 'engaged',
  where_conversation_died: null,
};

function queueRow(sessionId: string, attempts = 1, batchId = 'batch_1') {
  return {
    attempts,
    call_sessions: {
      duration_seconds: 200,
      end_reason: 'user_disconnect',
      id: sessionId,
      started_at: '2026-01-01T00:00:00Z',
      transcript: [
        { content: 'hello', role: 'assistant' },
        { content: 'hi', role: 'user' },
      ],
      user_id: 'u1',
    },
    session_id: sessionId,
    submitted_at: '2026-01-01T00:00:00Z',
    xai_batch_id: batchId,
  };
}

function request(authorization?: string) {
  return new NextRequest('http://localhost/api/call-sessions/analyze/batch', {
    headers: authorization ? { authorization } : undefined,
  });
}

describe('GET /api/call-sessions/analyze/batch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CRON_SECRET', 'cron-secret');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.queries.getInFlightCallAnalysisBatches.mockResolvedValue([]);
    mocks.queries.getPendingCallAnalyses.mockResolvedValue([]);
    mocks.queries.getAnalyzedSessionIds.mockResolvedValue(new Set());
    mocks.queries.expireStaleCallAnalysisClaims.mockResolvedValue([]);
    mocks.queries.setCallAnalysisBatchId.mockResolvedValue(undefined);
    // Default claim: every offered row is claimed.
    mocks.queries.claimPendingCallAnalyses.mockImplementation(
      (_client, sessionIds: string[]) => Promise.resolve(sessionIds),
    );
    mocks.queries.markCallAnalysisFailed.mockImplementation(
      (_client, _id, _error, { retry }: { retry: boolean }) =>
        Promise.resolve(retry ? 'pending' : 'failed'),
    );
    mocks.waitForBatch.mockResolvedValue({ settled: false, state: {} });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('requires CRON_SECRET in production', async () => {
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request('Bearer wrong'))).status).toBe(401);
    expect(mocks.queries.getPendingCallAnalyses).not.toHaveBeenCalled();
  });

  it('fails closed when CRON_SECRET is unset instead of accepting "Bearer undefined"', async () => {
    vi.stubEnv('CRON_SECRET', '');

    const res = await GET(request('Bearer undefined'));

    expect(res.status).toBe(500);
    expect(mocks.captureMessage).toHaveBeenCalledWith(
      'CRON_SECRET is not configured',
    );
    expect(mocks.queries.getPendingCallAnalyses).not.toHaveBeenCalled();
  });

  it('is a no-op when nothing is queued or in flight', async () => {
    const res = await GET(request('Bearer cron-secret'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      parked: 0,
      reconciled: {
        error: null,
        result: {
          abandoned: [],
          expiredClaims: 0,
          failed: [],
          pending: [],
          settled: [],
        },
      },
      submitted: {
        error: null,
        result: { batchId: null, sessions: 0, settled: null, skipped: 0 },
      },
    });
    expect(mocks.createCallAnalysisBatch).not.toHaveBeenCalled();
  });

  it('parks provider refusals and empty transcripts without alerting on them', async () => {
    mocks.queries.getInFlightCallAnalysisBatches.mockResolvedValue([
      { batchId: 'batch_1', submittedAt: '2026-01-01T00:00:00Z' },
    ]);
    mocks.getBatchState.mockResolvedValue({ num_pending: 0, num_requests: 4 });
    const refused = queueRow('s-refused');
    const empty = { ...queueRow('s-empty', 0), xai_batch_id: null };
    empty.call_sessions.transcript = [];
    mocks.queries.getPendingCallAnalyses.mockResolvedValue([empty]);
    mocks.queries.getSubmittedCallAnalysesForBatch.mockResolvedValue([
      queueRow('s-ok'),
      queueRow('s-retry', 1),
      queueRow('s-final', 3),
      refused,
    ]);
    mocks.collectCallAnalysisBatchResults.mockResolvedValue([
      { analysis, sessionId: 's-ok' },
      { error: 'parse failed: bad json', sessionId: 's-retry' },
      { error: 'model error', sessionId: 's-final' },
      resolveCallAnalysisBatchOutcome(
        { assistantOnlyNote: null, session: refused.call_sessions },
        extractBatchOutcome({
          batch_request_id: 's-refused',
          batch_result: { error: "I'm sorry, I can't help with that request." },
        }),
      ),
    ]);

    const res = await GET(request('Bearer cron-secret'));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.reconciled.result).toEqual({
      abandoned: [],
      expiredClaims: 0,
      failed: [],
      pending: [],
      settled: [{ batchId: 'batch_1', completed: 1, failed: 2, retried: 1 }],
    });
    expect(mocks.queries.upsertCallSessionAnalysis).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 's-ok' }),
      analysis,
    );
    expect(mocks.queries.markCallAnalysesCompleted).toHaveBeenCalledWith(
      expect.anything(),
      ['s-ok'],
    );
    expect(mocks.queries.markCallAnalysisFailed).toHaveBeenCalledWith(
      expect.anything(),
      's-retry',
      'parse failed: bad json',
      { batchId: 'batch_1', retry: true },
    );
    expect(mocks.queries.markCallAnalysisFailed).toHaveBeenCalledWith(
      expect.anything(),
      's-final',
      'model error',
      { batchId: 'batch_1', retry: false },
    );
    expect(mocks.queries.markCallAnalysisFailed).toHaveBeenCalledWith(
      expect.anything(),
      's-refused',
      'Provider declined transcript analysis',
      { batchId: 'batch_1', retry: false },
    );
    expect(mocks.queries.markCallAnalysisFailed).toHaveBeenCalledWith(
      expect.anything(),
      's-empty',
      'No messages in transcript',
      { batchId: null, retry: false },
    );
    expect(mocks.queries.upsertCallSessionAnalysis).toHaveBeenCalledTimes(1);
    expect(mocks.createCallAnalysisBatch).not.toHaveBeenCalled();
    const contexts = mocks.collectCallAnalysisBatchResults.mock.calls[0][1];
    expect([...contexts.keys()]).toEqual([
      's-ok',
      's-retry',
      's-final',
      's-refused',
    ]);
    expect(body.parked).toBe(3);
    const [, log] = vi.mocked(console.log).mock.lastCall ?? [];
    expect(JSON.parse(log)).toMatchObject({ emptyTranscripts: 1, refused: 1 });
    expect(mocks.captureMessage).toHaveBeenCalledTimes(1);
    expect(mocks.captureMessage).toHaveBeenCalledWith(
      'Call analysis sessions parked as failed',
      expect.objectContaining({
        extra: { parked: [{ error: 'model error', sessionId: 's-final' }] },
        level: 'warning',
      }),
    );
  });

  it('does not count a failure that lost the queue update', async () => {
    mocks.queries.getInFlightCallAnalysisBatches.mockResolvedValue([
      { batchId: 'batch_1', submittedAt: '2026-01-01T00:00:00Z' },
    ]);
    mocks.getBatchState.mockResolvedValue({ num_pending: 0, num_requests: 1 });
    mocks.queries.getSubmittedCallAnalysesForBatch.mockResolvedValue([
      queueRow('s-recovered'),
    ]);
    mocks.collectCallAnalysisBatchResults.mockResolvedValue([
      {
        error: 'Provider declined transcript analysis',
        sessionId: 's-recovered',
      },
    ]);
    mocks.queries.markCallAnalysisFailed.mockResolvedValueOnce(null);

    const body = await (await GET(request('Bearer cron-secret'))).json();

    expect(body.reconciled.result.settled).toEqual([
      { batchId: 'batch_1', completed: 0, failed: 0, retried: 0 },
    ]);
    expect(body.parked).toBe(0);
  });

  it('leaves unsettled batches alone and flags stale ones', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-03T00:00:00Z'));
    mocks.queries.getInFlightCallAnalysisBatches.mockResolvedValue([
      { batchId: 'batch_old', submittedAt: '2026-01-01T00:00:00Z' },
      { batchId: 'batch_new', submittedAt: '2026-01-02T23:00:00Z' },
    ]);
    mocks.getBatchState.mockResolvedValue({ num_pending: 2, num_requests: 2 });

    const res = await GET(request('Bearer cron-secret'));
    const body = await res.json();

    expect(body.reconciled.result.pending).toEqual(['batch_old', 'batch_new']);
    expect(
      mocks.queries.getSubmittedCallAnalysesForBatch,
    ).not.toHaveBeenCalled();
    expect(mocks.captureMessage).toHaveBeenCalledOnce();
    expect(mocks.captureMessage.mock.calls[0][1]).toMatchObject({
      extra: { batchId: 'batch_old' },
    });
    vi.useRealTimers();
  });

  it('parks claims that never received a batch id instead of resubmitting them', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T01:00:00Z'));
    mocks.queries.expireStaleCallAnalysisClaims.mockResolvedValue(['s-lost']);

    const body = await (await GET(request('Bearer cron-secret'))).json();

    expect(body.reconciled.result.expiredClaims).toBe(1);
    // Only claims older than the stale threshold (15 min) are touched.
    expect(mocks.queries.expireStaleCallAnalysisClaims).toHaveBeenCalledWith(
      expect.anything(),
      new Date('2026-01-01T00:45:00Z'),
    );
    // Parked claims ride the same alert as every other terminal failure.
    expect(body.parked).toBe(1);
    expect(mocks.captureMessage).toHaveBeenCalledWith(
      'Call analysis sessions parked as failed',
      expect.objectContaining({
        extra: {
          parked: [
            { error: 'Claim expired without a batch id', sessionId: 's-lost' },
          ],
        },
      }),
    );
    vi.useRealTimers();
  });

  it('coalesces pending rows into one batch, claiming them before the xAI call', async () => {
    const rows = [
      { ...queueRow('s1', 0), xai_batch_id: null },
      { ...queueRow('s2', 0), xai_batch_id: null },
      { ...queueRow('s-done', 0), xai_batch_id: null },
      { ...queueRow('s-empty', 0), xai_batch_id: null },
    ];
    rows[3].call_sessions.transcript = [];
    mocks.queries.getPendingCallAnalyses.mockResolvedValue(rows);
    mocks.queries.getAnalyzedSessionIds.mockResolvedValue(new Set(['s-done']));
    mocks.createCallAnalysisBatch.mockResolvedValue('batch_2');

    const res = await GET(request('Bearer cron-secret'));
    const body = await res.json();

    expect(body.submitted.result).toEqual({
      batchId: 'batch_2',
      sessions: 2,
      settled: null,
      skipped: 2,
    });
    // Already-analysed rows are closed without spending batch requests.
    expect(mocks.queries.markCallAnalysesCompleted).toHaveBeenCalledWith(
      expect.anything(),
      ['s-done'],
    );
    // Sessions with no usable transcript are parked as failed.
    expect(mocks.queries.markCallAnalysisFailed).toHaveBeenCalledWith(
      expect.anything(),
      's-empty',
      'No messages in transcript',
      { batchId: null, retry: false },
    );
    // Claim happens first, on exactly the analysable rows...
    expect(mocks.queries.claimPendingCallAnalyses).toHaveBeenCalledWith(
      expect.anything(),
      ['s1', 's2'],
    );
    expect(
      mocks.queries.claimPendingCallAnalyses.mock.invocationCallOrder[0],
    ).toBeLessThan(mocks.createCallAnalysisBatch.mock.invocationCallOrder[0]);
    // ...then the batch is created from the claimed requests only...
    const requests = mocks.createCallAnalysisBatch.mock.calls[0][0];
    expect(requests.map((r: { custom_id: string }) => r.custom_id)).toEqual([
      's1',
      's2',
    ]);
    // ...and the batch id (plus the attempt) is attached afterwards, on the
    // claimed rows only.
    expect(mocks.queries.setCallAnalysisBatchId).toHaveBeenCalledWith(
      expect.anything(),
      [rows[0], rows[1]],
      'batch_2',
    );
    expect(mocks.queries.releaseCallAnalysisClaims).not.toHaveBeenCalled();
    expect(mocks.waitForBatch).toHaveBeenCalledWith(
      'batch_2',
      expect.objectContaining({ timeoutMs: expect.any(Number) }),
    );
  });

  it('only submits rows the compare-and-set claim actually won', async () => {
    mocks.queries.getPendingCallAnalyses.mockResolvedValue([
      { ...queueRow('s1', 0), xai_batch_id: null },
      { ...queueRow('s2', 0), xai_batch_id: null },
    ]);
    // An overlapping run already claimed s2.
    mocks.queries.claimPendingCallAnalyses.mockResolvedValue(['s1']);
    mocks.createCallAnalysisBatch.mockResolvedValue('batch_4');

    const body = await (await GET(request('Bearer cron-secret'))).json();

    expect(body.submitted.result.sessions).toBe(1);
    const requests = mocks.createCallAnalysisBatch.mock.calls[0][0];
    expect(requests.map((r: { custom_id: string }) => r.custom_id)).toEqual([
      's1',
    ]);
    expect(mocks.queries.setCallAnalysisBatchId).toHaveBeenCalledWith(
      expect.anything(),
      [expect.objectContaining({ session_id: 's1' })],
      'batch_4',
    );
  });

  it('skips the xAI call entirely when the claim wins nothing', async () => {
    mocks.queries.getPendingCallAnalyses.mockResolvedValue([
      { ...queueRow('s1', 0), xai_batch_id: null },
    ]);
    mocks.queries.claimPendingCallAnalyses.mockResolvedValue([]);

    const body = await (await GET(request('Bearer cron-secret'))).json();

    expect(body.submitted.result).toEqual({
      batchId: null,
      sessions: 0,
      settled: null,
      skipped: 0,
    });
    expect(mocks.createCallAnalysisBatch).not.toHaveBeenCalled();
  });

  it('retries the batch id write after a transient failure', async () => {
    vi.useFakeTimers();
    mocks.queries.getPendingCallAnalyses.mockResolvedValue([
      { ...queueRow('s1', 0), xai_batch_id: null },
    ]);
    mocks.createCallAnalysisBatch.mockResolvedValue('batch_7');
    mocks.queries.setCallAnalysisBatchId
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValueOnce(undefined);

    const pending = GET(request('Bearer cron-secret'));
    await vi.advanceTimersByTimeAsync(10_000);
    const res = await pending;
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.submitted.result.batchId).toBe('batch_7');
    expect(mocks.queries.setCallAnalysisBatchId).toHaveBeenCalledTimes(2);
    expect(mocks.queries.releaseCallAnalysisClaims).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('keeps the claims and raises a Sentry error when the batch id cannot be recorded', async () => {
    vi.useFakeTimers();
    mocks.queries.getPendingCallAnalyses.mockResolvedValue([
      { ...queueRow('s1', 0), xai_batch_id: null },
    ]);
    mocks.createCallAnalysisBatch.mockResolvedValue('batch_8');
    mocks.queries.setCallAnalysisBatchId.mockRejectedValue(
      new Error('db down'),
    );

    const pending = GET(request('Bearer cron-secret'));
    await vi.advanceTimersByTimeAsync(60_000);
    const res = await pending;
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.submitted.error).toBe('Submit failed');
    // First attempt plus one retry per scheduled delay.
    expect(mocks.queries.setCallAnalysisBatchId).toHaveBeenCalledTimes(4);
    // Never released: the batch exists and is billed, so a resubmit could pay twice.
    expect(mocks.queries.releaseCallAnalysisClaims).not.toHaveBeenCalled();
    // The operator gets the batch id and the affected sessions.
    expect(mocks.captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        extra: { batchId: 'batch_8', sessionIds: ['s1'] },
        level: 'error',
      }),
    );
    vi.useRealTimers();
  });

  it('releases the claims and reports 500 when the batch cannot be created', async () => {
    mocks.queries.getPendingCallAnalyses.mockResolvedValue([
      { ...queueRow('s1', 0), xai_batch_id: null },
    ]);
    mocks.createCallAnalysisBatch.mockRejectedValue(new Error('upload failed'));

    const res = await GET(request('Bearer cron-secret'));

    expect(res.status).toBe(500);
    expect(mocks.queries.releaseCallAnalysisClaims).toHaveBeenCalledWith(
      expect.anything(),
      ['s1'],
      'upload failed',
    );
    expect(mocks.queries.setCallAnalysisBatchId).not.toHaveBeenCalled();
    expect(mocks.captureException).toHaveBeenCalledOnce();
  });

  it('settles the new batch in the same run when it finishes quickly', async () => {
    const row = { ...queueRow('s1', 0), xai_batch_id: null };
    mocks.queries.getPendingCallAnalyses.mockResolvedValue([row]);
    mocks.createCallAnalysisBatch.mockResolvedValue('batch_3');
    mocks.waitForBatch.mockResolvedValue({ settled: true, state: {} });
    mocks.queries.getSubmittedCallAnalysesForBatch.mockResolvedValue([
      queueRow('s1', 1, 'batch_3'),
    ]);
    mocks.collectCallAnalysisBatchResults.mockResolvedValue([
      { analysis, sessionId: 's1' },
    ]);

    const body = await (await GET(request('Bearer cron-secret'))).json();

    expect(body.submitted.result.settled).toEqual({
      batchId: 'batch_3',
      completed: 1,
      failed: 0,
      retried: 0,
    });
    expect(mocks.queries.upsertCallSessionAnalysis).toHaveBeenCalledOnce();
  });

  it('isolates a batch whose state lookup fails and keeps draining the rest', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-01T02:00:00Z'));
    mocks.queries.getInFlightCallAnalysisBatches.mockResolvedValue([
      { batchId: 'batch_bad', submittedAt: '2026-01-01T01:00:00Z' },
      { batchId: 'batch_ok', submittedAt: '2026-01-01T01:30:00Z' },
    ]);
    mocks.getBatchState.mockImplementation((batchId: string) =>
      batchId === 'batch_bad'
        ? Promise.reject(new Error('404 not found'))
        : Promise.resolve({ num_pending: 0, num_requests: 1 }),
    );
    mocks.queries.getSubmittedCallAnalysesForBatch.mockResolvedValue([
      queueRow('s1', 1, 'batch_ok'),
    ]);
    mocks.collectCallAnalysisBatchResults.mockResolvedValue([
      { analysis, sessionId: 's1' },
    ]);
    mocks.queries.getPendingCallAnalyses.mockResolvedValue([
      { ...queueRow('s-new', 0), xai_batch_id: null },
    ]);
    mocks.createCallAnalysisBatch.mockResolvedValue('batch_new');

    const res = await GET(request('Bearer cron-secret'));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.reconciled.result.failed).toEqual(['batch_bad']);
    expect(body.reconciled.result.settled).toEqual([
      { batchId: 'batch_ok', completed: 1, failed: 0, retried: 0 },
    ]);
    expect(mocks.captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ extra: { batchId: 'batch_bad' } }),
    );
    // New work still goes out.
    expect(body.submitted.result.batchId).toBe('batch_new');
    vi.useRealTimers();
  });

  it('abandons a batch that has not settled after 48h, retrying rows via attempts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-01-04T00:00:00Z'));
    mocks.queries.getInFlightCallAnalysisBatches.mockResolvedValue([
      { batchId: 'batch_dead', submittedAt: '2026-01-01T00:00:00Z' },
    ]);
    mocks.getBatchState.mockResolvedValue({ num_pending: 2, num_requests: 2 });
    mocks.queries.getSubmittedCallAnalysesForBatch.mockResolvedValue([
      queueRow('s-retry', 1, 'batch_dead'),
      queueRow('s-final', 3, 'batch_dead'),
    ]);

    const body = await (await GET(request('Bearer cron-secret'))).json();

    expect(body.reconciled.result.abandoned).toEqual(['batch_dead']);
    expect(body.reconciled.result.pending).toEqual([]);
    expect(mocks.queries.markCallAnalysisFailed).toHaveBeenCalledWith(
      expect.anything(),
      's-retry',
      expect.stringContaining('batch_dead'),
      { batchId: 'batch_dead', retry: true },
    );
    expect(mocks.queries.markCallAnalysisFailed).toHaveBeenCalledWith(
      expect.anything(),
      's-final',
      expect.stringContaining('batch_dead'),
      { batchId: 'batch_dead', retry: false },
    );
    expect(mocks.collectCallAnalysisBatchResults).not.toHaveBeenCalled();
    expect(body.parked).toBe(1);
    vi.useRealTimers();
  });

  it('parks pending rows whose call session is gone instead of re-selecting them', async () => {
    mocks.queries.getPendingCallAnalyses.mockResolvedValue([
      { ...queueRow('s-gone', 0), call_sessions: null, xai_batch_id: null },
      { ...queueRow('s1', 0), xai_batch_id: null },
    ]);
    mocks.createCallAnalysisBatch.mockResolvedValue('batch_5');

    const body = await (await GET(request('Bearer cron-secret'))).json();

    expect(mocks.queries.markCallAnalysisFailed).toHaveBeenCalledWith(
      expect.anything(),
      's-gone',
      'Call session no longer available',
      { batchId: null, retry: false },
    );
    expect(body.submitted.result).toMatchObject({
      batchId: 'batch_5',
      sessions: 1,
      skipped: 1,
    });
  });

  it('runs the submit phase even when reconcile fails, and reports 500', async () => {
    mocks.queries.getInFlightCallAnalysisBatches.mockRejectedValue(
      new Error('db down'),
    );
    mocks.queries.getPendingCallAnalyses.mockResolvedValue([
      { ...queueRow('s1', 0), xai_batch_id: null },
    ]);
    mocks.createCallAnalysisBatch.mockResolvedValue('batch_6');

    const res = await GET(request('Bearer cron-secret'));
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.reconciled).toEqual({
      error: 'Reconcile failed',
      result: null,
    });
    expect(body.submitted.result.batchId).toBe('batch_6');
    expect(mocks.captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ extra: { phase: 'reconcile' } }),
    );
  });
});
