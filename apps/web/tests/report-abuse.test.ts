import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/report-abuse/route';
import { mockRatelimitLimit } from './setup';

const report = {
  category: 'unauthorizedCloning',
  description: 'This recording uses my voice without my permission.',
  email: 'reporter@example.com',
  evidence: 'https://example.com/audio',
  locale: 'en',
  reference: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794',
};

function request(body: unknown = report) {
  return new Request('https://sexyvoice.ai/api/report-abuse', {
    body: JSON.stringify(body),
    headers: {
      'Content-Type': 'application/json',
      'X-Vercel-Forwarded-For': '192.0.2.1',
    },
    method: 'POST',
  });
}

describe('POST /api/report-abuse', () => {
  const send = vi.fn<typeof fetch>();

  beforeEach(() => {
    send.mockReset();
    mockRatelimitLimit.mockClear();
    vi.stubGlobal('fetch', send);
    vi.stubEnv('RESEND_API_KEY', 'test-key');
    vi.stubEnv('RESEND_FROM_EMAIL', 'reports@example.com');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('sends a public report to support with a reply address and matching reference', async () => {
    send.mockResolvedValueOnce(Response.json({ id: 'provider-id' }));

    const response = await POST(request());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      reference: report.reference,
    });
    expect(mockRatelimitLimit).toHaveBeenCalledWith('192.0.2.1');
    expect(send).toHaveBeenCalledExactlyOnceWith(
      'https://api.resend.com/emails',
      expect.objectContaining({
        headers: expect.objectContaining({
          'Idempotency-Key': `report-abuse/${report.reference}`,
        }),
        method: 'POST',
      }),
    );
    expect(JSON.parse(String(send.mock.calls[0][1]?.body))).toEqual({
      from: 'reports@example.com',
      reply_to: report.email,
      subject: `Voice misuse report ${report.reference}`,
      text: expect.stringContaining(report.evidence),
      to: ['info@sexyvoice.ai'],
    });
  });

  it('rejects a request with the wrong content type before reading it', async () => {
    const wrongType = request();
    wrongType.headers.set('Content-Type', 'text/plain');

    expect((await POST(wrongType)).status).toBe(415);
    expect(wrongType.bodyUsed).toBe(false);
    expect(mockRatelimitLimit).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('fails closed without email sender configuration', async () => {
    vi.stubEnv('RESEND_FROM_EMAIL', '');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    expect((await POST(request())).status).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });

  it('counts invalid reports against the rate limit without sending email', async () => {
    const response = await POST(request({ ...report, description: '   ' }));

    expect(response.status).toBe(400);
    expect(mockRatelimitLimit).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects an oversized body without a declared length', async () => {
    const oversized = request({ ...report, description: 'é'.repeat(20_000) });
    expect(oversized.headers.has('Content-Length')).toBe(false);

    expect((await POST(oversized)).status).toBe(413);
    expect(mockRatelimitLimit).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it('does not read the body or send email when the rate limit is reached', async () => {
    mockRatelimitLimit.mockResolvedValueOnce({ success: false });

    const limited = request();
    expect((await POST(limited)).status).toBe(429);
    expect(limited.bodyUsed).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('logs a rate limit timeout without sending email', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockRatelimitLimit.mockResolvedValueOnce({
      reason: 'timeout',
      success: true,
    });

    expect((await POST(request())).status).toBe(503);
    expect(send).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledExactlyOnceWith(
      'A voice misuse report dependency failed',
      { dependency: 'Upstash', reason: 'timeout' },
    );
  });

  it('logs an email timeout without including provider error text', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    send.mockRejectedValueOnce(new DOMException(report.email, 'TimeoutError'));

    expect((await POST(request())).status).toBe(503);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      'A voice misuse report dependency failed',
      { dependency: 'Resend', reason: 'timeout' },
    );
  });

  it('does not confirm a report rejected by the email provider', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    send.mockResolvedValueOnce(
      Response.json(
        { name: 'invalid_idempotent_request', message: report.email },
        { status: 409 },
      ),
    );

    const response = await POST(request());

    expect(response.status).toBe(502);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      'Resend rejected a voice misuse report',
      { code: 'invalid_idempotent_request', status: 409 },
    );
    await expect(response.json()).resolves.toEqual({ error: 'unavailable' });
  });
});
