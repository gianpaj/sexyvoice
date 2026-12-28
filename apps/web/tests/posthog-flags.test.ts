// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://sexyvoice.ai/"}
import { afterEach, expect, it, vi } from 'vitest';

import { initPostHog } from '@/lib/posthog-browser';
import { TTS_EXAMPLES_FLAG } from '@/lib/tts-examples';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('waits for identification before requesting flags in the slim client', async () => {
  vi.useFakeTimers();
  // jsdom does not execute the SDK's remote config script.
  vi.stubGlobal('_POSTHOG_REMOTE_CONFIG', {
    phc_test: { config: { hasFeatureFlags: true } },
  });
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
  const flagRequests = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).includes('/flags/'));
  await vi.advanceTimersByTimeAsync(301_000);
  expect(flagRequests()).toHaveLength(0);
  client?.identify('signup-user');
  const listener = vi.fn();
  const stop = client?.onFeatureFlags((_keys, variants) =>
    listener(variants[TTS_EXAMPLES_FLAG]),
  );
  try {
    await vi.advanceTimersByTimeAsync(1000);
    expect(flagRequests()).toHaveLength(1);
    expect(listener).toHaveBeenCalledWith('test');
    await vi.advanceTimersByTimeAsync(301_000);
    expect(flagRequests()).toHaveLength(1);
  } finally {
    stop?.();
  }
});
