import { createHash } from 'node:crypto';
import { after } from 'next/server';

import PostHogClient from './posthog';
import { TTS_EXAMPLES_FLAG } from './tts-examples';

// PostHog deduplicates on UUID, event, person and UTC day. Use the source
// timestamp so a retry after midnight keeps the same deduplication key.
export function captureConversion(
  event: 'sign-up' | 'checkout-started' | 'payment-succeeded',
  distinctId: string,
  sourceId: string,
  timestamp: Date,
  properties: Record<string, unknown>,
  { enrollSignup = false }: { enrollSignup?: boolean } = {},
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
      let eventProperties = properties;
      // Attach the variant to signup itself so users who never open the editor count.
      if (event === 'sign-up' && enrollSignup) {
        try {
          const variant = await client.getFeatureFlag(
            TTS_EXAMPLES_FLAG,
            distinctId,
            {
              personProperties: { tts_examples_enrolled: 'yes' },
              sendFeatureFlagEvents: false,
            },
          );
          if (variant === undefined)
            console.warn('PostHog signup assignment unavailable');
          if (variant === 'test' || variant === 'control') {
            eventProperties = {
              ...properties,
              [`$feature/${TTS_EXAMPLES_FLAG}`]: variant,
              $set_once: {
                ...(properties.$set_once as object),
                tts_examples_enrolled: 'yes',
              },
            };
          }
        } catch {
          console.warn('PostHog signup assignment failed');
        }
      }
      client.capture({
        event,
        distinctId,
        properties: eventProperties,
        timestamp,
        uuid,
      });
      await client.shutdown();
    } catch {
      console.warn('PostHog delivery failed', event);
    }
  });
}
