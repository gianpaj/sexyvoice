import { createClient } from '@supabase/supabase-js';
import { afterEach, expect, it, vi } from 'vitest';

import {
  getAllCompletedCallSessions,
  saveAllSessionAnalyses,
} from '../../../scripts/analyze-call-sessions.mjs';

const REFUSAL_ERROR = 'Provider declined transcript analysis';

function createTestClient() {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const client = createClient('https://supabase.example.invalid', 'test-key', {
    global: { fetch },
  });
  return { client, fetch };
}

afterEach(() => {
  vi.restoreAllMocks();
});

it('skips refused and exhausted sessions unless the backfill includes them', async () => {
  const { client, fetch } = createTestClient();
  const sessions = [{ id: 'refused' }, { id: 'exhausted' }, { id: 'retry' }];
  fetch
    .mockResolvedValueOnce(Response.json(sessions))
    .mockResolvedValueOnce(
      Response.json([{ session_id: 'refused' }, { session_id: 'exhausted' }]),
    )
    .mockResolvedValueOnce(Response.json(sessions));

  expect(await getAllCompletedCallSessions(client)).toEqual([{ id: 'retry' }]);
  const filters = new URL(String(fetch.mock.calls[1][0])).searchParams;
  expect(filters.get('status')).toBe('eq.failed');
  expect(filters.get('or')).toBe(
    `(attempts.gte.3,last_error.eq."${REFUSAL_ERROR}")`,
  );
  expect(
    await getAllCompletedCallSessions(client, { includeParked: true }),
  ).toEqual(sessions);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('records and counts a refusal after one attempt', async () => {
  const { client, fetch } = createTestClient();
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  fetch
    .mockResolvedValueOnce(Response.json([]))
    .mockResolvedValueOnce(new Response(null, { status: 201 }));

  await saveAllSessionAnalyses(client, [
    { error: REFUSAL_ERROR, sessionId: 'refused' },
  ]);

  expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toEqual([
    expect.objectContaining({
      attempts: 1,
      last_error: REFUSAL_ERROR,
      session_id: 'refused',
      status: 'failed',
    }),
  ]);
  expect(log).toHaveBeenCalledWith(expect.stringContaining('1 parked'));
});

it('marks a recovered queue entry completed after the analysis is saved', async () => {
  const { client, fetch } = createTestClient();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  fetch
    .mockResolvedValueOnce(new Response(null, { status: 201 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));

  await saveAllSessionAnalyses(client, [
    { analysis: { language: 'en' }, sessionId: 'recovered' },
  ]);

  expect(fetch).toHaveBeenCalledTimes(2);
  const [analysisUrl] = fetch.mock.calls[0];
  expect(new URL(String(analysisUrl)).pathname).toBe(
    '/rest/v1/call_session_analysis',
  );
  const [queueUrl, request] = fetch.mock.calls[1];
  const queue = new URL(String(queueUrl));
  expect(queue.pathname).toBe('/rest/v1/call_analysis_queue');
  expect(queue.searchParams.get('session_id')).toBe('in.(recovered)');
  expect(queue.searchParams.get('status')).toBe('neq.completed');
  expect(request?.method).toBe('PATCH');
  expect(JSON.parse(String(request?.body))).toEqual({
    completed_at: expect.any(String),
    last_error: null,
    status: 'completed',
    updated_at: expect.any(String),
  });
});
