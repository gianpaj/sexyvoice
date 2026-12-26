import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// Crisp waits about 2 seconds for its own response, but forwarding runs after
// that response, so it can wait longer for Grok Bot.
const GROK_BOT_FORWARD_TIMEOUT_MS = 10_000;

export type CrispAuthResult = 'ok' | 'unauthorized' | 'misconfigured';

export interface CrispWebhookPayload {
  data?: { from?: unknown; website_id?: unknown } | null;
  event?: unknown;
  website_id?: unknown;
}

/** Compares two strings in constant time, without leaking their lengths. */
function safeEqual(received: string, expected: string): boolean {
  const receivedDigest = createHash('sha256').update(received).digest();
  const expectedDigest = createHash('sha256').update(expected).digest();
  return timingSafeEqual(receivedDigest, expectedDigest);
}

/** Crisp Plugin Hooks sign `[${timestamp};${rawBody}]` with HMAC-SHA256 hex. */
export function verifyCrispSignature(
  rawBody: string,
  timestamp: string,
  signature: string,
  secret: string,
): boolean {
  const expected = createHmac('sha256', secret)
    .update(`[${timestamp};${rawBody}]`)
    .digest('hex');
  return safeEqual(signature.toLowerCase(), expected);
}

/**
 * Plugin Hooks send `X-Crisp-Signature`; Website Hooks are unsigned, so their
 * URL carries `?token=` instead. Fails closed when the secret for the chosen
 * method is unset.
 */
export function authenticateCrispRequest(
  request: Request,
  rawBody: string,
  env: NodeJS.ProcessEnv = process.env,
): CrispAuthResult {
  const signatureSecret = env.CRISP_WEBHOOK_SECRET;
  const queryToken = env.CRISP_WEBHOOK_TOKEN;
  const signature = request.headers.get('x-crisp-signature');

  if (signature) {
    if (!signatureSecret) return 'misconfigured';
    const timestamp = request.headers.get('x-crisp-request-timestamp');
    if (!timestamp) return 'unauthorized';
    return verifyCrispSignature(rawBody, timestamp, signature, signatureSecret)
      ? 'ok'
      : 'unauthorized';
  }

  if (!queryToken) return signatureSecret ? 'unauthorized' : 'misconfigured';
  const token = new URL(request.url).searchParams.get('token');
  if (!token) return 'unauthorized';
  return safeEqual(token, queryToken) ? 'ok' : 'unauthorized';
}

/** Website Hooks put `website_id` at the top level, Plugin Hooks in `data`. */
export function getCrispWebsiteId(payload: CrispWebhookPayload): unknown {
  return payload.website_id ?? payload.data?.website_id;
}

export function isCrispVisitorMessage(payload: CrispWebhookPayload): boolean {
  return payload.event === 'message:send' && payload.data?.from === 'user';
}

/**
 * Returns null unless both settings are set and the URL is HTTPS, so a bad
 * URL fails before Crisp is acknowledged rather than inside `after()`.
 */
export function getGrokBotForwardConfig(
  env: NodeJS.ProcessEnv = process.env,
): { secret: string; url: string } | null {
  const url = URL.parse(env.GROK_BOT_CRISP_WEBHOOK_URL ?? '');
  const secret = env.GROK_BOT_CRISP_WEBHOOK_SECRET;
  return url?.protocol === 'https:' && secret
    ? { secret, url: url.href }
    : null;
}

/** Posts the untouched Crisp payload to Grok Bot and throws unless it accepts it. */
export async function forwardToGrokBot(
  rawBody: string,
  config: { secret: string; url: string },
): Promise<void> {
  const response = await fetch(config.url, {
    body: rawBody,
    headers: {
      Authorization: `Bearer ${config.secret}`,
      'Content-Type': 'application/json',
    },
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(GROK_BOT_FORWARD_TIMEOUT_MS),
  });
  // Release the connection; the relay never reads Grok Bot's reply.
  await response.body?.cancel();
  if (!response.ok) {
    throw new Error(`Grok Bot rejected the Crisp message (${response.status})`);
  }
}
