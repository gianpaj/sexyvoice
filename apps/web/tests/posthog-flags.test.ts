// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

import { initPostHog } from '@/lib/posthog-browser';
import { TTS_EXAMPLES_FLAG } from '@/lib/tts-examples';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('delivers an assignment through the installed slim PostHog client', async () => {
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(
        String(url).includes('/flags/')
          ? {
              featureFlags: { [TTS_EXAMPLES_FLAG]: 'test' },
              featureFlagPayloads: {},
            }
          : {},
      ),
    ),
  );
  const client = await initPostHog();
  expect(client?.featureFlags).toBeDefined();
  client?.identify('signup-user');
  const listener = vi.fn();
  const stop = client?.onFeatureFlags((_keys, variants) =>
    listener(variants[TTS_EXAMPLES_FLAG]),
  );
  try {
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith('test'));
  } finally {
    stop?.();
  }
});
