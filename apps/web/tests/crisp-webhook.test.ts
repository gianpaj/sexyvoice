import { createHmac } from 'node:crypto';
import { captureException, captureMessage } from '@sentry/nextjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/internal/crisp/webhook/route';
import { verifyCrispSignature } from '@/lib/crisp/webhook';

const SIGNING_SECRET = 'test-crisp-signing-secret';
const QUERY_TOKEN = 'test-crisp-query-token';
const WEBSITE_ID = 'test-website-id';
const GROK_BOT_URL = 'https://grok-bot.test/hooks/crisp';
const GROK_BOT_SECRET = 'test-grok-bot-secret';
const ENDPOINT = 'https://sexyvoice.ai/api/internal/crisp/webhook';

const visitorMessage = {
  data: {
    content: 'Hi, I need help with my credits',
    from: 'user',
    session_id: 'session_123',
    type: 'text',
    website_id: WEBSITE_ID,
  },
  event: 'message:send',
  timestamp: 1_767_000_000_000,
  website_id: WEBSITE_ID,
};

function sign(body: string, timestamp: string, secret = SIGNING_SECRET) {
  return createHmac('sha256', secret)
    .update(`[${timestamp};${body}]`)
    .digest('hex');
}

function signedRequest(
  payload: unknown,
  { secret = SIGNING_SECRET, timestamp = '1767000000000' } = {},
) {
  const body = JSON.stringify(payload);
  return new Request(ENDPOINT, {
    body,
    headers: {
      'Content-Type': 'application/json',
      'X-Crisp-Request-Timestamp': timestamp,
      'X-Crisp-Signature': sign(body, timestamp, secret),
    },
    method: 'POST',
  });
}

function tokenRequest(payload: unknown, token: string | null = QUERY_TOKEN) {
  const url = token
    ? `${ENDPOINT}?token=${encodeURIComponent(token)}`
    : ENDPOINT;
  return new Request(url, {
    body: JSON.stringify(payload),
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  });
}

describe('Crisp webhook relay', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CRISP_WEBHOOK_SECRET', SIGNING_SECRET);
    vi.stubEnv('CRISP_WEBHOOK_TOKEN', QUERY_TOKEN);
    vi.stubEnv('CRISP_WEBSITE_ID', '');
    vi.stubEnv('GROK_BOT_CRISP_WEBHOOK_URL', GROK_BOT_URL);
    vi.stubEnv('GROK_BOT_CRISP_WEBHOOK_SECRET', GROK_BOT_SECRET);
    fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  describe('verifyCrispSignature', () => {
    it('accepts the HMAC of [timestamp;body]', () => {
      const body = '{"event":"message:send"}';
      expect(
        verifyCrispSignature(body, '123', sign(body, '123'), SIGNING_SECRET),
      ).toBe(true);
    });

    it('rejects a signature over a different timestamp or body', () => {
      const body = '{"event":"message:send"}';
      expect(
        verifyCrispSignature(body, '124', sign(body, '123'), SIGNING_SECRET),
      ).toBe(false);
      expect(
        verifyCrispSignature(
          `${body} `,
          '123',
          sign(body, '123'),
          SIGNING_SECRET,
        ),
      ).toBe(false);
    });
  });

  describe('authentication', () => {
    it('accepts a valid Plugin Hook signature', async () => {
      const response = await POST(signedRequest(visitorMessage));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ forwarded: true });
    });

    it('rejects an invalid signature even with a valid query token', async () => {
      const request = signedRequest(visitorMessage, { secret: 'wrong-secret' });
      const withToken = new Request(`${ENDPOINT}?token=${QUERY_TOKEN}`, {
        body: await request.text(),
        headers: request.headers,
        method: 'POST',
      });
      const response = await POST(withToken);
      expect(response.status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects a signature without its timestamp header', async () => {
      const request = signedRequest(visitorMessage);
      const headers = new Headers(request.headers);
      headers.delete('X-Crisp-Request-Timestamp');
      const response = await POST(
        new Request(ENDPOINT, {
          body: await request.text(),
          headers,
          method: 'POST',
        }),
      );
      expect(response.status).toBe(401);
    });

    it('rejects a signed body that was modified', async () => {
      const request = signedRequest(visitorMessage);
      const response = await POST(
        new Request(ENDPOINT, {
          body: JSON.stringify({ ...visitorMessage, event: 'message:other' }),
          headers: request.headers,
          method: 'POST',
        }),
      );
      expect(response.status).toBe(401);
    });

    it('accepts a Website Hook with the shared query token', async () => {
      const response = await POST(tokenRequest(visitorMessage));
      expect(response.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('rejects a wrong query token', async () => {
      const response = await POST(tokenRequest(visitorMessage, 'nope'));
      expect(response.status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects a request with neither a signature nor a token', async () => {
      const response = await POST(tokenRequest(visitorMessage, null));
      expect(response.status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects a query token when only signatures are configured', async () => {
      vi.stubEnv('CRISP_WEBHOOK_TOKEN', '');
      const response = await POST(tokenRequest(visitorMessage));
      expect(response.status).toBe(401);
    });

    it('fails closed when no Crisp secret is configured', async () => {
      vi.stubEnv('CRISP_WEBHOOK_SECRET', '');
      vi.stubEnv('CRISP_WEBHOOK_TOKEN', '');
      const response = await POST(tokenRequest(visitorMessage));
      expect(response.status).toBe(500);
      expect(captureMessage).toHaveBeenCalledOnce();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('fails closed for a signed request when the signing secret is unset', async () => {
      vi.stubEnv('CRISP_WEBHOOK_SECRET', '');
      const response = await POST(signedRequest(visitorMessage));
      expect(response.status).toBe(500);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('website and event filtering', () => {
    it('rejects another website when CRISP_WEBSITE_ID is set', async () => {
      vi.stubEnv('CRISP_WEBSITE_ID', 'other-website');
      const response = await POST(tokenRequest(visitorMessage));
      expect(response.status).toBe(403);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('accepts the configured website from a Plugin Hook payload', async () => {
      vi.stubEnv('CRISP_WEBSITE_ID', WEBSITE_ID);
      const { website_id: _, ...pluginPayload } = visitorMessage;
      const response = await POST(signedRequest(pluginPayload));
      expect(response.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('acknowledges operator replies without forwarding', async () => {
      const response = await POST(
        tokenRequest({
          ...visitorMessage,
          data: { ...visitorMessage.data, from: 'operator' },
        }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ forwarded: false });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('acknowledges other events without forwarding', async () => {
      const response = await POST(
        tokenRequest({ ...visitorMessage, event: 'message:received' }),
      );
      expect(response.status).toBe(200);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects a body that is not a JSON object', async () => {
      const response = await POST(
        new Request(`${ENDPOINT}?token=${QUERY_TOKEN}`, {
          body: 'not json',
          method: 'POST',
        }),
      );
      expect(response.status).toBe(400);
    });
  });

  describe('forwarding', () => {
    it('posts the untouched payload to Grok Bot with its bearer secret', async () => {
      const request = signedRequest(visitorMessage);
      const body = await request.clone().text();
      await POST(request);

      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(GROK_BOT_URL);
      expect(init).toMatchObject({
        body,
        headers: {
          Authorization: `Bearer ${GROK_BOT_SECRET}`,
          'Content-Type': 'application/json',
        },
        method: 'POST',
        redirect: 'error',
      });
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('still acknowledges Crisp and reports when Grok Bot fails', async () => {
      fetchMock.mockResolvedValue(new Response('nope', { status: 502 }));
      const response = await POST(tokenRequest(visitorMessage));
      expect(response.status).toBe(200);
      await vi.waitFor(() => expect(captureException).toHaveBeenCalledOnce());
    });

    it('returns 500 when the Grok Bot webhook is not configured', async () => {
      vi.stubEnv('GROK_BOT_CRISP_WEBHOOK_SECRET', '');
      const response = await POST(tokenRequest(visitorMessage));
      expect(response.status).toBe(500);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each(['http://grok-bot.test/hooks/crisp', 'not a url'])(
      'returns 500 for a Grok Bot URL that is not HTTPS: %s',
      async (url) => {
        vi.stubEnv('GROK_BOT_CRISP_WEBHOOK_URL', url);
        const response = await POST(tokenRequest(visitorMessage));
        expect(response.status).toBe(500);
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );
  });
});
