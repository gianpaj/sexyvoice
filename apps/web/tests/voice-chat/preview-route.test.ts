import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/voice-chat/chat/route';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { hasUserPaid } from '@/lib/supabase/queries';
import { canUseCallChat } from '@/lib/voice-chat/access';

vi.mock('@/lib/supabase/auth', () => ({ getVerifiedClaims: vi.fn() }));
vi.mock('@/lib/supabase/queries', () => ({ hasUserPaid: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
const origin = 'https://preview.example.test';
const request = (requestOrigin = origin) =>
  new Request(new URL('/api/voice-chat/chat', origin), {
    method: 'POST',
    headers: { origin: requestOrigin },
    body: '{}',
  });

describe('hosted voice chat admission', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('VOICE_CHAT_PREVIEW_USER_IDS', 'preview-user');
    vi.stubEnv('VOICE_CHAT_USER_IDS', 'local-user');
    vi.mocked(getVerifiedClaims).mockResolvedValue({
      sub: 'preview-user',
    } as never);
    vi.mocked(hasUserPaid).mockResolvedValue(true);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it('only uses the dedicated preview allowlist', async () => {
    expect(canUseCallChat('local-user')).toBe(false);
    expect(canUseCallChat('preview-user')).toBe(true);
    // Reaching validation proves admission without invoking a model or writing.
    expect((await POST(request())).status).toBe(400);

    vi.stubEnv('VOICE_CHAT_PREVIEW_USER_IDS', '');
    expect((await POST(request())).status).toBe(404);
  });

  it('rejects nonpaid and unauthenticated accounts', async () => {
    vi.mocked(hasUserPaid).mockResolvedValueOnce(false);
    expect((await POST(request())).status).toBe(404);
    vi.mocked(getVerifiedClaims).mockResolvedValueOnce(null);
    expect((await POST(request())).status).toBe(401);
  });

  it('rejects cross-origin requests and disables the feature in production', async () => {
    expect((await POST(request('https://different.example.test'))).status).toBe(
      403,
    );
    vi.stubEnv('VERCEL_ENV', 'production');
    expect(canUseCallChat('preview-user')).toBe(false);
    expect((await POST(request())).status).toBe(404);
    expect(getVerifiedClaims).not.toHaveBeenCalled();
  });
});
