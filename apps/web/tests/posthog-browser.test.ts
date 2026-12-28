import { afterEach, expect, it, vi } from 'vitest';

import { initPostHog } from '@/lib/posthog-browser';

const init = vi.hoisted(() => vi.fn());
vi.mock('posthog-js/dist/module.slim', () => ({ default: { init } }));
vi.mock('posthog-js/dist/extension-bundles', () => ({
  FeatureFlagsExtensions: { featureFlags: vi.fn() },
  AnalyticsExtensions: {
    historyAutocapture: vi.fn(),
    heatmaps: vi.fn(),
    webVitalsAutocapture: vi.fn(),
  },
}));

afterEach(() => vi.unstubAllEnvs());

it('strips entry URLs and search terms from event and person properties before sending', async () => {
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'test');
  await initPostHog();
  expect(Object.keys(init.mock.calls[0]![1].__extensionClasses)).toEqual([
    'featureFlags',
    'historyAutocapture',
  ]);
  const { before_send } = init.mock.calls[0]![1];
  const entry = {
    $session_entry_url: 'https://example.com/signup?email=private#token',
    $session_entry_referrer: 'https://search.example/search?q=private',
    $session_entry_ph_keyword: 'private',
    ph_keyword: 'private',
    $initial_ph_keyword: 'private',
    $current_url: 'https://example.com/dashboard#private',
    utm_source: 'ads',
  };
  const clean = {
    $session_entry_url: 'https://example.com/signup',
    $session_entry_referrer: 'https://search.example/search',
    $current_url: 'https://example.com/dashboard',
    utm_source: 'ads',
  };
  expect(
    before_send({
      event: '$identify',
      properties: { ...entry, $set: { ...entry }, $set_once: { ...entry } },
      $set: { ...entry },
      $set_once: { ...entry },
    }),
  ).toEqual({
    event: '$identify',
    properties: { ...clean, $set: clean, $set_once: clean },
    $set: clean,
    $set_once: clean,
  });
});
