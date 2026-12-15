import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/call-attempt/route';
import { axiom } from '@/lib/axiom';
import type { CallAttempt } from '@/lib/call-attempt-schema';
import {
  mockRatelimitLimit,
  mockSupabaseUnauthenticatedClaimsOnce,
} from './setup';

// The shared setup mocks next/server without the user agent parser.
vi.mock('next/server', async () => {
  const actual =
    await vi.importActual<typeof import('next/server')>('next/server');
  return { userAgent: actual.userAgent };
});

const attempt: CallAttempt = {
  characterId: 'character-id',
  durationMs: 3200,
  elapsedMs: { connected: 900, firstSpeech: 3200, micReady: 120, token: 480 },
  model: 'grok',
  network: { ice: 'udp', online: true, reconnects: 0, rttMs: 42 },
  outcome: 'spoke',
  reached: 'firstSpeech',
  reason: null,
  room: 'ro-room',
  view: 'call',
};

function request(body: unknown = attempt) {
  return new Request('https://sexyvoice.ai/api/call-attempt', {
    body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      'User-Agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
      'X-Vercel-IP-City': 'S%C3%A3o%20Paulo',
      'X-Vercel-IP-Country': 'BR',
      'X-Vercel-IP-Country-Region': 'SP',
    },
    method: 'POST',
  });
}

describe('POST /api/call-attempt', () => {
  beforeEach(() => {
    vi.mocked(axiom.ingest).mockClear();
    vi.mocked(axiom.flush).mockClear();
    mockRatelimitLimit.mockClear();
    vi.stubEnv('AXIOM_TOKEN', 'test-token');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('stores the attempt with the caller, location, and browser', async () => {
    const response = await POST(request());

    expect(response.status).toBe(204);
    expect(mockRatelimitLimit).toHaveBeenCalledWith('test-user-id');
    expect(axiom.ingest).toHaveBeenCalledExactlyOnceWith('vercel', {
      ...attempt,
      client: {
        browser: 'Mobile Safari',
        browserVersion: '18',
        device: 'mobile',
        os: 'iOS',
        osVersion: '18.5',
      },
      event: 'call_attempt',
      geo: { city: 'São Paulo', country: 'BR', region: 'SP' },
      userId: 'test-user-id',
    });
    expect(axiom.flush).toHaveBeenCalledOnce();
  });

  it('accepts nothing without a signed-in caller', async () => {
    mockSupabaseUnauthenticatedClaimsOnce();

    const response = await POST(request());

    expect(response.status).toBe(401);
    expect(axiom.ingest).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown outcome', { ...attempt, outcome: 'connected' }],
    ['an oversized reason', { ...attempt, reason: 'x'.repeat(81) }],
    ['a body that is not JSON', 'not json'],
  ])('rejects %s', async (_case, body) => {
    const response = await POST(
      typeof body === 'string'
        ? new Request('https://sexyvoice.ai/api/call-attempt', {
            body,
            method: 'POST',
          })
        : request(body),
    );

    expect(response.status).toBe(400);
    expect(axiom.ingest).not.toHaveBeenCalled();
  });

  it('drops attempts over the caller’s rate limit', async () => {
    mockRatelimitLimit.mockResolvedValueOnce({ success: false });

    const response = await POST(request());

    expect(response.status).toBe(429);
    expect(axiom.ingest).not.toHaveBeenCalled();
  });

  it('stores the attempt when the rate limiter is unavailable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockRatelimitLimit.mockRejectedValueOnce(new Error('Redis down'));
    const response = await POST(request());

    expect(response.status).toBe(204);
    expect(axiom.ingest).toHaveBeenCalledOnce();
  });

  it('skips storage when Axiom is not configured', async () => {
    vi.stubEnv('AXIOM_TOKEN', '');

    const response = await POST(request());

    expect(response.status).toBe(204);
    expect(mockRatelimitLimit).not.toHaveBeenCalled();
    expect(axiom.ingest).not.toHaveBeenCalled();
  });
});
