import { captureException, captureMessage } from '@sentry/nextjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '@/app/auth/callback/route';
import { OAUTH_CALLBACK_COOKIE_NAME } from '@/lib/supabase/constants';
import {
  createOauthCallbackMarkerValue,
  OAUTH_CALLBACK_COOKIE_MAX_AGE_SECONDS,
} from '@/lib/supabase/oauth-callback-marker';
import { createClient } from '@/lib/supabase/server';

const { responseCookieSetMock } = vi.hoisted(() => ({
  responseCookieSetMock: vi.fn(),
}));

vi.mock('@/lib/stripe/stripe-admin', () => ({
  createOrRetrieveCustomer: vi.fn().mockResolvedValue('cus_test'),
}));

vi.mock('@/lib/posthog', () => ({
  default: vi.fn(() => ({
    capture: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
  })),
}));

vi.mock('next/server', () => ({
  NextResponse: {
    redirect: (url: string | URL, init?: ResponseInit | number) => {
      const responseInit = typeof init === 'object' ? init : undefined;
      const response = new Response(null, {
        ...responseInit,
        headers: new Headers(responseInit?.headers),
        status: typeof init === 'number' ? init : (responseInit?.status ?? 307),
      }) as Response & {
        cookies: {
          set: typeof responseCookieSetMock;
        };
      };

      response.headers.set('location', String(url));

      response.cookies = {
        set: responseCookieSetMock,
      };

      return response;
    },
  },
}));

describe('OAuth callback route', () => {
  it.each([null, { message: 'Exchange failed' }])(
    'preserves auth cache headers on callback redirects',
    async (error) => {
      vi.mocked(createClient).mockImplementationOnce(async (headers) => {
        headers?.set('cache-control', 'private, no-store');
        return {
          auth: {
            exchangeCodeForSession: vi.fn().mockResolvedValue({
              data: {
                user: {
                  app_metadata: {},
                  email: 'test@example.com',
                  id: 'test-user',
                },
              },
              error,
            }),
          },
        } as unknown as Awaited<ReturnType<typeof createClient>>;
      });
      const response = await GET(
        new Request('https://sexyvoice.ai/auth/callback?code=test'),
      );
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('location')).toBe(
        error
          ? 'https://sexyvoice.ai/en/login?error=link_failed'
          : 'https://sexyvoice.ai/en/dashboard',
      );
    },
  );

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('reports missing PKCE verifier errors as Sentry warnings', async () => {
    const exchangeError = new Error('PKCE code verifier not found in storage.');
    exchangeError.name = 'AuthPKCECodeVerifierMissingError';
    const exchangeCodeForSession = vi.fn().mockResolvedValue({
      data: { user: null },
      error: exchangeError,
    });

    vi.mocked(createClient).mockResolvedValueOnce({
      auth: { exchangeCodeForSession },
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    const response = await GET(
      new Request(
        'https://sexyvoice.ai/auth/callback?code=abc123&redirect_to=%2Fen%2Fdashboard',
        {
          headers: {
            cookie:
              'sb-test-auth-token=token; sv_oauth_callback_ok=marker-value',
          },
        },
      ),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/en/login?error=link_failed',
    );
    expect(exchangeCodeForSession).toHaveBeenCalledWith('abc123');
    expect(captureException).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    expect(captureMessage).toHaveBeenCalledWith(
      'OAuth callback missing PKCE code verifier.',
      {
        extra: expect.objectContaining({
          codeLength: 6,
          cookieCount: 2,
          errorMessage: 'PKCE code verifier not found in storage.',
          hasCode: true,
          hasCookieHeader: true,
          hasOauthCallbackMarkerCookie: true,
          hasSupabaseAuthCookie: true,
          hasSupabaseCodeVerifierCookie: false,
          locale: 'en',
          redirectPath: '/en/dashboard',
          supabaseCookieCount: 1,
        }),
        level: 'warning',
        tags: {
          area: 'auth',
          errorType: 'pkce-code-verifier-missing',
          flow: 'oauth-callback',
        },
      },
    );
    expect(responseCookieSetMock).toHaveBeenCalledWith(
      expect.objectContaining({
        maxAge: 0,
        name: OAUTH_CALLBACK_COOKIE_NAME,
      }),
    );
  });

  it('reports production PKCE verifier misses to Sentry, not the console', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const exchangeError = new Error('PKCE code verifier not found in storage.');
    exchangeError.name = 'AuthPKCECodeVerifierMissingError';
    const exchangeCodeForSession = vi.fn().mockResolvedValue({
      data: { user: null },
      error: exchangeError,
    });

    vi.mocked(createClient).mockResolvedValueOnce({
      auth: { exchangeCodeForSession },
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    const response = await GET(
      new Request(
        'https://sexyvoice.ai/auth/callback?code=abc123&redirect_to=%2Fen%2Fdashboard',
        {
          headers: {
            cookie: 'sb-test-auth-token=token',
          },
        },
      ),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/en/login?error=link_failed',
    );
    expect(exchangeCodeForSession).toHaveBeenCalledWith('abc123');
    expect(console.warn).not.toHaveBeenCalled();
    expect(captureException).not.toHaveBeenCalled();
    expect(captureMessage).toHaveBeenCalledWith(
      'OAuth callback missing PKCE code verifier.',
      expect.objectContaining({ level: 'warning' }),
    );
    expect(responseCookieSetMock).toHaveBeenCalledWith(
      expect.objectContaining({
        maxAge: 0,
        name: OAUTH_CALLBACK_COOKIE_NAME,
        secure: true,
      }),
    );
  });

  it.each([
    '',
    '; sb-test-auth-token-flow-flow1-code-verifier=leftover; sb-test-auth-token-flows-code-verifier=index',
  ])(
    'treats marked callbacks without a legacy verifier as completed: %s',
    async (leftoverCookies) => {
      vi.stubEnv('API_KEY_HMAC_SECRET', 'test-secret');
      const marker = createOauthCallbackMarkerValue();

      const response = await GET(
        new Request(
          'https://sexyvoice.ai/auth/callback?code=abc123&redirect_to=%2Fen%2Fdashboard',
          {
            headers: {
              cookie: `${OAUTH_CALLBACK_COOKIE_NAME}=${marker}; sb-test-auth-token=token${leftoverCookies}`,
            },
          },
        ),
      );

      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(
        'https://sexyvoice.ai/en/dashboard',
      );
      expect(createClient).not.toHaveBeenCalled();
      expect(responseCookieSetMock).toHaveBeenCalledWith(
        expect.objectContaining({
          maxAge: OAUTH_CALLBACK_COOKIE_MAX_AGE_SECONDS,
          name: OAUTH_CALLBACK_COOKIE_NAME,
        }),
      );
    },
  );

  it.each([
    'sb-test-auth-token-code-verifier',
    'sb-test-auth-token-code-verifier.0',
  ])(
    'exchanges a new flow with a completion marker and %s',
    async (verifierName) => {
      vi.stubEnv('API_KEY_HMAC_SECRET', 'test-secret');
      const exchangeCodeForSession = vi.fn().mockResolvedValue({
        data: { user: null },
        error: new Error('PKCE code verifier not found in storage.'),
      });
      vi.mocked(createClient).mockResolvedValueOnce({
        auth: { exchangeCodeForSession },
      } as unknown as Awaited<ReturnType<typeof createClient>>);

      await GET(
        new Request('https://sexyvoice.ai/auth/callback?code=new-code', {
          headers: {
            cookie: `${OAUTH_CALLBACK_COOKIE_NAME}=${createOauthCallbackMarkerValue()}; ${verifierName}=verifier`,
          },
        }),
      );

      expect(exchangeCodeForSession).toHaveBeenCalledWith('new-code');
    },
  );

  it('keeps unexpected exchange failures as exceptions with cookie context', async () => {
    const exchangeError = new Error('Unexpected auth exchange failure');
    const exchangeCodeForSession = vi.fn().mockResolvedValue({
      data: { user: null },
      error: exchangeError,
    });

    vi.mocked(createClient).mockResolvedValueOnce({
      auth: { exchangeCodeForSession },
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    const response = await GET(
      new Request(
        'https://sexyvoice.ai/auth/callback?code=abc123&redirect_to=%2Fen%2Fdashboard',
        {
          headers: {
            cookie:
              'sb-test-auth-token=token; sb-test-auth-token-code-verifier=verifier',
          },
        },
      ),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/en/login?error=link_failed',
    );
    expect(captureMessage).not.toHaveBeenCalledWith(
      'OAuth callback missing PKCE code verifier.',
      expect.anything(),
    );
    expect(captureException).toHaveBeenCalledWith(
      exchangeError,
      expect.objectContaining({
        extra: expect.objectContaining({
          hasSupabaseAuthCookie: true,
          hasSupabaseCodeVerifierCookie: true,
          supabaseCookieCount: 2,
        }),
        tags: {
          area: 'auth',
          flow: 'oauth-callback',
        },
      }),
    );
  });

  it('reports expired auth flow state errors as Sentry warnings', async () => {
    const exchangeError = new Error(
      'invalid flow state, flow state has expired',
    );
    exchangeError.name = 'AuthApiError';
    const exchangeCodeForSession = vi.fn().mockResolvedValue({
      data: { user: null },
      error: exchangeError,
    });

    vi.mocked(createClient).mockResolvedValueOnce({
      auth: { exchangeCodeForSession },
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    const response = await GET(
      new Request(
        'https://sexyvoice.ai/auth/callback?code=abc123&redirect_to=%2Fes%2Fdashboard',
        {
          headers: {
            cookie:
              'sb-test-auth-token=token; sb-test-auth-token-code-verifier=verifier',
          },
        },
      ),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/es/login?error=link_failed',
    );
    expect(captureException).not.toHaveBeenCalled();
    expect(captureMessage).toHaveBeenCalledWith(
      'OAuth callback flow state expired.',
      {
        extra: expect.objectContaining({
          errorMessage: 'invalid flow state, flow state has expired',
          hasSupabaseCodeVerifierCookie: true,
          locale: 'es',
          redirectPath: '/es/dashboard',
        }),
        level: 'warning',
        tags: {
          area: 'auth',
          errorType: 'flow-state-expired',
          flow: 'oauth-callback',
        },
      },
    );
  });

  it('tags typed expired auth flow state errors with their code', async () => {
    const exchangeError = Object.assign(
      new Error('OAuth flow is no longer valid'),
      {
        code: 'flow_state_expired',
        name: 'AuthApiError',
      },
    );
    const exchangeCodeForSession = vi.fn().mockResolvedValue({
      data: { user: null },
      error: exchangeError,
    });

    vi.mocked(createClient).mockResolvedValueOnce({
      auth: { exchangeCodeForSession },
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    const response = await GET(
      new Request('https://sexyvoice.ai/auth/callback?code=abc123', {
        headers: {
          cookie:
            'sb-test-auth-token=token; sb-test-auth-token-code-verifier=verifier',
        },
      }),
    );

    expect(response.status).toBe(307);
    expect(captureException).not.toHaveBeenCalled();
    expect(captureMessage).toHaveBeenCalledWith(
      'OAuth callback flow state expired.',
      {
        extra: expect.objectContaining({
          errorCode: 'flow_state_expired',
          errorName: 'AuthApiError',
        }),
        level: 'warning',
        tags: {
          area: 'auth',
          errorCode: 'flow_state_expired',
          errorType: 'flow-state-expired',
          flow: 'oauth-callback',
        },
      },
    );
  });

  it('reports code challenge mismatch errors as Sentry warnings', async () => {
    const exchangeError = Object.assign(
      new Error('code challenge does not match previously saved code verifier'),
      { name: 'AuthApiError' },
    );
    const exchangeCodeForSession = vi.fn().mockResolvedValue({
      data: { user: null },
      error: exchangeError,
    });

    vi.mocked(createClient).mockResolvedValueOnce({
      auth: { exchangeCodeForSession },
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    const response = await GET(
      new Request(
        'https://sexyvoice.ai/auth/callback?code=abc123&redirect_to=%2Fen%2Fdashboard',
        {
          headers: {
            cookie:
              'sb-test-auth-token=token; sb-test-auth-token-code-verifier=verifier',
          },
        },
      ),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/en/login?error=link_failed',
    );
    expect(captureException).not.toHaveBeenCalled();
    expect(captureMessage).toHaveBeenCalledWith(
      'OAuth callback code challenge mismatch.',
      {
        extra: expect.objectContaining({
          errorName: 'AuthApiError',
          hasSupabaseCodeVerifierCookie: true,
          locale: 'en',
        }),
        level: 'warning',
        tags: {
          area: 'auth',
          errorType: 'code-challenge-mismatch',
          flow: 'oauth-callback',
        },
      },
    );
  });

  it('sends a failed reset link back to reset-password without logging the email', async () => {
    const exchangeError = new Error('PKCE code verifier not found in storage.');
    exchangeError.name = 'AuthPKCECodeVerifierMissingError';
    vi.mocked(createClient).mockResolvedValueOnce({
      auth: {
        exchangeCodeForSession: vi.fn().mockResolvedValue({
          data: { user: null },
          error: exchangeError,
        }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    const response = await GET(
      new Request(
        'https://sexyvoice.ai/auth/callback?code=abc123&redirect_to=/it/protected/update-password&email=reset-user%40example.com',
      ),
    );

    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/it/reset-password?error=link_failed',
    );
    expect(captureMessage).toHaveBeenCalledWith(
      'OAuth callback missing PKCE code verifier.',
      expect.objectContaining({
        extra: expect.objectContaining({
          locale: 'it',
          redirectPath: '/it/protected/update-password',
        }),
        level: 'warning',
        tags: expect.objectContaining({
          errorType: 'pkce-code-verifier-missing',
        }),
      }),
    );
    expect(JSON.stringify(vi.mocked(captureMessage).mock.calls)).not.toContain(
      'reset-user',
    );
  });

  it('sends a failed signup link to login with the link error', async () => {
    const exchangeError = Object.assign(
      new Error('invalid flow state, no valid flow state found'),
      { code: 'flow_state_not_found', name: 'AuthApiError' },
    );
    vi.mocked(createClient).mockResolvedValueOnce({
      auth: {
        exchangeCodeForSession: vi.fn().mockResolvedValue({
          data: { user: null },
          error: exchangeError,
        }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    const response = await GET(
      new Request('https://sexyvoice.ai/auth/callback?code=abc123'),
    );

    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/en/login?error=link_failed',
    );
    expect(captureMessage).toHaveBeenCalledWith(
      'OAuth callback flow state expired.',
      expect.objectContaining({ level: 'warning' }),
    );
  });

  it('logs the Supabase error code when the link arrives without a code', async () => {
    const response = await GET(
      new Request(
        'https://sexyvoice.ai/auth/callback?redirect_to=/de/protected/update-password&email=reset-user%40example.com&error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
      ),
    );

    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/de/reset-password?error=link_failed',
    );
    expect(createClient).not.toHaveBeenCalled();
    expect(captureMessage).toHaveBeenCalledWith(
      'Auth callback received no code.',
      {
        extra: expect.objectContaining({
          hasCode: false,
          locale: 'de',
          redirectPath: '/de/protected/update-password',
          supabaseError: 'access_denied',
          supabaseErrorCode: 'otp_expired',
          supabaseErrorDescription: 'Email link is invalid or has expired',
        }),
        level: 'warning',
        tags: {
          area: 'auth',
          errorCode: 'otp_expired',
          errorType: 'missing-code',
          flow: 'oauth-callback',
        },
      },
    );
    expect(JSON.stringify(vi.mocked(captureMessage).mock.calls)).not.toContain(
      'reset-user',
    );
  });

  it('keeps a cancelled Google sign-in on plain login', async () => {
    const response = await GET(
      new Request(
        'https://sexyvoice.ai/auth/callback?redirect_to=%2Ffr%2Fdashboard%2Fgenerate&error=access_denied&error_description=The+user+denied+access',
      ),
    );

    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/fr/login',
    );
    expect(captureMessage).toHaveBeenCalledWith(
      'Auth callback received an OAuth provider error.',
      expect.objectContaining({
        extra: expect.objectContaining({
          supabaseError: 'access_denied',
          supabaseErrorCode: null,
        }),
        tags: {
          area: 'auth',
          errorType: 'oauth-provider-error',
          flow: 'oauth-callback',
        },
      }),
    );
  });

  it('keeps an unexpected error_code out of the Sentry tags', async () => {
    await GET(
      new Request(
        'https://sexyvoice.ai/auth/callback?error=access_denied&error_code=%3Cscript%3E+not+a+code',
      ),
    );

    expect(captureMessage).toHaveBeenCalledWith(
      'Auth callback received no code.',
      expect.objectContaining({
        extra: expect.objectContaining({
          supabaseErrorCode: '<script> not a code',
        }),
        tags: {
          area: 'auth',
          errorType: 'missing-code',
          flow: 'oauth-callback',
        },
      }),
    );
  });

  it('reports a bare callback without a code', async () => {
    const response = await GET(
      new Request('https://sexyvoice.ai/auth/callback'),
    );

    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/en/login?error=link_failed',
    );
    expect(captureMessage).toHaveBeenCalledWith(
      'Auth callback received no code.',
      expect.objectContaining({
        extra: expect.objectContaining({ supabaseErrorCode: null }),
        tags: {
          area: 'auth',
          errorType: 'missing-code',
          flow: 'oauth-callback',
        },
      }),
    );
  });

  it('keeps the link message off failures after a successful exchange', async () => {
    vi.mocked(createClient).mockResolvedValueOnce({
      auth: {
        exchangeCodeForSession: vi.fn().mockResolvedValue({
          data: {
            user: {
              app_metadata: { provider: 'email' },
              email: 'reset-user@example.com',
              id: 'test-user',
            },
          },
          error: null,
        }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);
    const { createOrRetrieveCustomer } = await import(
      '@/lib/stripe/stripe-admin'
    );
    vi.mocked(createOrRetrieveCustomer).mockRejectedValueOnce(
      new Error('Stripe is down'),
    );

    const response = await GET(
      new Request(
        'https://sexyvoice.ai/auth/callback?code=abc123&redirect_to=/it/protected/update-password',
      ),
    );

    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/it/login',
    );
    expect(captureException).toHaveBeenCalledOnce();
  });

  it('sends a successful reset link to update-password', async () => {
    vi.mocked(createClient).mockResolvedValueOnce({
      auth: {
        exchangeCodeForSession: vi.fn().mockResolvedValue({
          data: {
            user: {
              app_metadata: { provider: 'email' },
              email: 'reset-user@example.com',
              id: 'test-user',
            },
          },
          error: null,
        }),
      },
    } as unknown as Awaited<ReturnType<typeof createClient>>);

    const response = await GET(
      new Request(
        'https://sexyvoice.ai/auth/callback?code=abc123&redirect_to=/it/protected/update-password&email=reset-user%40example.com',
      ),
    );

    expect(response.headers.get('location')).toBe(
      'https://sexyvoice.ai/it/protected/update-password',
    );
    expect(captureMessage).not.toHaveBeenCalled();
  });
});
