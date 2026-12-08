import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@/app/auth/signup/route';

const { signUp } = vi.hoisted(() => ({ signUp: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { signUp } }),
}));

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://example.com');
  signUp.mockReset();
  signUp.mockResolvedValue({ data: { user: { id: 'user' } }, error: null });
});

afterEach(() => vi.unstubAllEnvs());

describe('signup demo continuation', () => {
  it('includes the selected take in the email confirmation callback', async () => {
    const response = await POST(
      new Request('https://example.com/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          email: 'voice@gmail.com',
          password: 'password123',
          redirectTo: '/de/dashboard/clone?demo=heike&take=calmSlow',
        }),
      }),
    );
    expect(response.status).toBe(201);
    const callback = new URL(signUp.mock.calls[0][0].options.emailRedirectTo);
    expect(callback.pathname).toBe('/auth/callback');
    expect(callback.searchParams.get('redirect_to')).toBe(
      '/de/dashboard/clone?demo=heike&take=calmSlow',
    );
  });

  it.each([
    undefined,
    'https://evil.com',
    '//evil.com',
    '/en/dashboard/clone?demo=bad&take=natural',
    '/en/dashboard/clone?demo=kat&take=natural#evil',
  ])(
    'uses the default callback for unsupported redirects: %s',
    async (redirectTo) => {
      const response = await POST(
        new Request('https://example.com/auth/signup', {
          method: 'POST',
          body: JSON.stringify({
            email: 'voice@gmail.com',
            password: 'password123',
            redirectTo,
          }),
        }),
      );
      expect(response.status).toBe(201);
      expect(signUp.mock.calls[0][0].options.emailRedirectTo).toBe(
        `${process.env.NEXT_PUBLIC_SITE_URL}/auth/callback`,
      );
    },
  );

  it('sends the new user to the dashboard in their signup language', async () => {
    await POST(
      new Request('https://example.com/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          email: 'voice@gmail.com',
          locale: 'de',
          password: 'password123',
        }),
      }),
    );
    const { options } = signUp.mock.calls[0][0];
    const callback = new URL(options.emailRedirectTo);
    expect(callback.searchParams.get('redirect_to')).toBe('/de/dashboard');
    expect(options.data).toEqual({ locale: 'de' });
  });

  it.each([
    [
      'en',
      '/de/dashboard/clone?demo=heike&take=calmSlow',
      '/de/dashboard/clone?demo=heike&take=calmSlow',
    ],
    ['de', 'https://evil.com', '/de/dashboard'],
    ['en', '/de/dashboard/call', '/de/dashboard/call'],
    ['de', '/xx/dashboard/call', '/de/dashboard'],
    ['de', '/de/dashboard/call?x=1', '/de/dashboard'],
    ['de', '/de/dashboard/generate', '/de/dashboard'],
    ['de', '//evil.com/de/dashboard/call', '/de/dashboard'],
  ])(
    'with locale %s, redirect %s returns to %s',
    async (locale, redirectTo, expected) => {
      await POST(
        new Request('https://example.com/auth/signup', {
          method: 'POST',
          body: JSON.stringify({
            email: 'voice@gmail.com',
            locale,
            password: 'password123',
            redirectTo,
          }),
        }),
      );
      const callback = new URL(signUp.mock.calls[0][0].options.emailRedirectTo);
      expect(callback.searchParams.get('redirect_to')).toBe(expected);
    },
  );

  it('ignores an unsupported locale', async () => {
    const response = await POST(
      new Request('https://example.com/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          email: 'voice@gmail.com',
          locale: 'xx',
          password: 'password123',
        }),
      }),
    );
    expect(response.status).toBe(201);
    const { options } = signUp.mock.calls[0][0];
    expect(options.emailRedirectTo).toBe(
      `${process.env.NEXT_PUBLIC_SITE_URL}/auth/callback`,
    );
    expect(options.data).toBeUndefined();
  });
});
