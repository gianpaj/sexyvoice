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

  it('rejects invalid reports before contacting Redis or Resend', async () => {
    const response = await POST(request({ ...report, description: '   ' }));

    expect(response.status).toBe(400);
    expect(mockRatelimitLimit).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('does not send email when the rate limit is reached', async () => {
    mockRatelimitLimit.mockResolvedValueOnce({ success: false });

    expect((await POST(request())).status).toBe(429);
    expect(send).not.toHaveBeenCalled();
  });

  it('does not confirm a report rejected by the email provider', async () => {
    send.mockResolvedValueOnce(new Response(null, { status: 403 }));

    const response = await POST(request());

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({ error: 'unavailable' });
  });
});
