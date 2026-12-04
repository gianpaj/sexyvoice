import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET, POST } from '@/app/api/voice-chat/chat/route';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { hasUserPaid } from '@/lib/supabase/queries';

vi.mock('@/lib/supabase/auth', () => ({ getVerifiedClaims: vi.fn() }));
vi.mock('@/lib/supabase/queries', () => ({ hasUserPaid: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

const origin = 'https://example.test';
const url = new URL('/api/voice-chat/chat', origin);
const send = (requestOrigin = origin) =>
  POST(
    new Request(url, {
      method: 'POST',
      headers: { origin: requestOrigin },
      body: '{}',
    }),
  );
const read = () => GET(new Request(new URL('?threadId=invalid', url)));

describe('voice chat admission', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('VOICE_CHAT_PREVIEW_USER_IDS', undefined);
    vi.mocked(getVerifiedClaims).mockResolvedValue({
      sub: 'paid-user',
    } as never);
    vi.mocked(hasUserPaid).mockResolvedValue(true);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it.each(['production', 'preview', 'development'])(
    'admits paid accounts in %s without an allowlist',
    async (environment) => {
      vi.stubEnv('VERCEL_ENV', environment);
      if (environment === 'development') vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('VOICE_CHAT_LOCAL_SUPABASE_URL', undefined);
      vi.stubEnv(
        'NEXT_PUBLIC_SUPABASE_URL',
        environment === 'development'
          ? 'http://127.0.0.1:55321'
          : 'https://example.supabase.co',
      );
      vi.stubEnv('SUPABASE_SECRET_KEY', 'test-service-key');

      // Reaching validation proves admission without invoking a model or writing.
      expect((await send()).status).toBe(400);
      expect((await read()).status).toBe(400);
      expect(hasUserPaid).toHaveBeenNthCalledWith(1, 'paid-user');
      expect(hasUserPaid).toHaveBeenNthCalledWith(2, 'paid-user');
    },
  );

  it('rejects free accounts', async () => {
    vi.mocked(hasUserPaid).mockResolvedValue(false);
    expect((await send()).status).toBe(404);
    expect((await read()).status).toBe(404);
  });

  it('rejects unauthenticated accounts', async () => {
    vi.mocked(getVerifiedClaims).mockResolvedValue(null);
    expect((await send()).status).toBe(401);
    expect((await read()).status).toBe(401);
    expect(hasUserPaid).not.toHaveBeenCalled();
  });

  it('fails closed when the paid status lookup fails', async () => {
    vi.mocked(hasUserPaid).mockRejectedValueOnce(new Error('Unavailable'));
    expect((await send()).status).toBe(503);
  });

  it('rejects cross-origin sends', async () => {
    expect((await send('https://different.example.test')).status).toBe(403);
    expect(getVerifiedClaims).not.toHaveBeenCalled();
  });
});
