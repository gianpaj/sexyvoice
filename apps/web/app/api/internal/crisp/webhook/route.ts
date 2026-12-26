import { captureException, captureMessage } from '@sentry/nextjs';
import { after, NextResponse } from 'next/server';

import {
  authenticateCrispRequest,
  type CrispWebhookPayload,
  forwardToGrokBot,
  getCrispWebsiteId,
  getGrokBotForwardConfig,
  isCrispVisitorMessage,
} from '@/lib/crisp/webhook';
import { APIErrorResponse } from '@/lib/error-ts';

/**
 * Relays Crisp visitor messages to the Grok Bot support automation. Crisp
 * counts anything but a quick 2xx, including a redirect, as a failed delivery,
 * so forwarding runs in `after()`.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();

  const auth = authenticateCrispRequest(request, rawBody);
  if (auth === 'misconfigured') {
    captureMessage('Crisp webhook secrets are not configured', {
      level: 'error',
      tags: { section: 'crisp_webhook' },
    });
    return APIErrorResponse('Webhook is not configured', 500);
  }
  if (auth === 'unauthorized') {
    return APIErrorResponse('Unauthorized', 401);
  }

  let payload: CrispWebhookPayload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return APIErrorResponse('Invalid JSON', 400);
  }
  if (!payload || typeof payload !== 'object') {
    return APIErrorResponse('Invalid JSON', 400);
  }

  const expectedWebsiteId = process.env.CRISP_WEBSITE_ID;
  if (expectedWebsiteId && getCrispWebsiteId(payload) !== expectedWebsiteId) {
    return APIErrorResponse('Unknown website', 403);
  }

  if (!isCrispVisitorMessage(payload)) {
    return NextResponse.json({ forwarded: false });
  }

  const forwardConfig = getGrokBotForwardConfig();
  if (!forwardConfig) {
    captureMessage('Grok Bot Crisp webhook is not configured', {
      level: 'error',
      tags: { section: 'crisp_webhook' },
    });
    return APIErrorResponse('Forwarding is not configured', 500);
  }

  after(async () => {
    try {
      await forwardToGrokBot(rawBody, forwardConfig);
    } catch (error) {
      captureException(error, { tags: { section: 'crisp_webhook' } });
    }
  });

  return NextResponse.json({ forwarded: true });
}
