// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureConversion } from '@/lib/conversion-events';
import { setCookie } from '@/lib/cookies';
import { INTERNAL_USER_EMAILS } from '@/lib/internal-users';
import PostHogClient from '@/lib/posthog';
import {
  ATTRIBUTION_COOKIE,
  readAttribution,
  rememberLanding,
} from '@/lib/signup-attribution';

afterEach(() => {
  vi.unstubAllEnvs();
  void setCookie(ATTRIBUTION_COOKIE, '', { expires: new Date(0) });
  vi.restoreAllMocks();
});

describe('conversion analytics', () => {
  it('keeps the original path, referrer host and campaign across navigation', async () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'test');
    vi.spyOn(document, 'referrer', 'get').mockReturnValue(
      'https://search.example/private?q=secret',
    );
    history.replaceState(
      {},
      '',
      '/es/clone?utm_source=search&utm_campaign=a%20b&token=secret#private',
    );
    await rememberLanding();
    history.replaceState({}, '', '/es/signup?utm_source=second');
    await rememberLanding();
    expect(
      readAttribution(
        new Request(location.href, { headers: { cookie: document.cookie } }),
      ),
    ).toEqual({
      landing_page: '/es/clone',
      referrer: 'search.example',
      utm_source: 'search',
      utm_campaign: 'a b',
    });
  });

  it('keeps retry identity stable without sending payment intent IDs', () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'test');
    const capture = vi.fn();
    vi.mocked(PostHogClient).mockReturnValue({
      capture,
      shutdown: vi.fn(),
    } as never);
    const timestamp = new Date('2026-08-31T23:59:59Z');
    for (const id of ['pi_one', 'pi_one', 'pi_two'])
      captureConversion('payment-succeeded', 'user', id, timestamp, {
        amount: 5,
      });
    const events = capture.mock.calls.map(([event]) => event);
    expect(events[0]).toEqual({
      event: 'payment-succeeded',
      timestamp,
      distinctId: 'user',
      properties: { amount: 5 },
      uuid: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(events[0]).toEqual(events[1]);
    expect(events[2].uuid).not.toBe(events[0].uuid);
  });
});

vi.mock('@/lib/stripe/stripe-admin', () => ({
  createOrRetrieveCustomer: vi.fn().mockResolvedValue('cus_test'),
}));

it.each([
  ['production', 'private@example.com', 1],
  ['preview', 'private@example.com', 0],
  ['production', INTERNAL_USER_EMAILS[0].toUpperCase(), 0],
] as const)(
  'attributes OAuth signup and checks enrollment in %s for %s',
  async (environment, email, expectedCalls) => {
    vi.stubEnv('VERCEL_ENV', environment);
    const getFeatureFlag = vi.fn().mockResolvedValue(false);
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'test');
    const { recordSignupSideEffects } = await import(
      '@/lib/auth/signup-side-effects'
    );
    const capture = vi.fn();
    vi.mocked(PostHogClient).mockReturnValue({
      capture,
      shutdown: vi.fn(),
      getFeatureFlag,
    } as never);
    const created_at = '2026-12-01T10:00:00Z';
    const user = {
      id: 'u1',
      email,
      app_metadata: { provider: 'google' },
      created_at,
      last_sign_in_at: created_at,
      user_metadata: {},
      aud: 'authenticated',
    };
    const request = new Request('https://example.com/auth/callback', {
      headers: {
        cookie: `${ATTRIBUTION_COOKIE}=landing_page=%2Ffr&utm_source=search&secret=private`,
      },
    });
    await recordSignupSideEffects(user, 'social', request, 'fr');
    await recordSignupSideEffects(
      { ...user, last_sign_in_at: '2026-12-02T10:00:00Z' },
      'social',
      request,
      'fr',
    );
    expect(getFeatureFlag).toHaveBeenCalledTimes(expectedCalls);
    const acquisition = {
      landing_page: '/fr',
      utm_source: 'search',
      signup_method: 'google',
      locale: 'fr',
    };
    expect(capture).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        event: 'sign-up',
        distinctId: 'u1',
        properties: {
          ...acquisition,
          login_type: 'social',
          $set_once: acquisition,
        },
      }),
    );
  },
);

it.each(['control', 'test', false, undefined, 'failure'])(
  'records the signup even when assignment is %s',
  async (variant) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'test');
    const capture = vi.fn();
    const getFeatureFlag = vi.fn(async () => {
      if (variant === 'failure') throw new Error('offline');
      return variant;
    });
    vi.mocked(PostHogClient).mockReturnValue({
      capture,
      getFeatureFlag,
      shutdown: vi.fn(),
    } as never);
    captureConversion(
      'sign-up',
      'user',
      'user',
      new Date(),
      { $set_once: { locale: 'en' } },
      { enrollSignup: true },
    );
    await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    expect(warn).toHaveBeenCalledTimes(
      variant === undefined || variant === 'failure' ? 1 : 0,
    );
    expect(getFeatureFlag).toHaveBeenCalledWith('tts-signup-examples', 'user', {
      personProperties: { tts_examples_enrolled: 'yes' },
      sendFeatureFlagEvents: false,
    });
    expect(capture.mock.calls[0][0].properties).toEqual(
      variant === 'control' || variant === 'test'
        ? {
            '$feature/tts-signup-examples': variant,
            $set_once: { locale: 'en', tts_examples_enrolled: 'yes' },
          }
        : { $set_once: { locale: 'en' } },
    );
  },
);
