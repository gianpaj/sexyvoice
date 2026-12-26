import { createHash } from 'node:crypto';
import { after } from 'next/server';

import PostHogClient from './posthog';

// PostHog deduplicates on UUID, event, person and UTC day. Use the source
// timestamp so a retry after midnight keeps the same deduplication key.
export function captureConversion(
  event: 'sign-up' | 'checkout-started' | 'payment-succeeded',
  distinctId: string,
  sourceId: string,
  timestamp: Date,
  properties: Record<string, unknown>,
) {
  if (
    !(
      process.env.NEXT_PUBLIC_POSTHOG_KEY &&
      sourceId &&
      Number.isFinite(timestamp.getTime())
    )
  )
    return;
  const hash = createHash('sha256')
    .update(`${event}:${sourceId}`)
    .digest('hex');
  const uuid = [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `8${hash.slice(13, 16)}`,
    `a${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-');
  after(async () => {
    try {
      const client = PostHogClient();
      client.capture({ event, distinctId, properties, timestamp, uuid });
      await client.shutdown();
    } catch {
      console.warn('PostHog delivery failed', event);
    }
  });
}
