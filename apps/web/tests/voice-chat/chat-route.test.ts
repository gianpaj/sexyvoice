import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET, POST } from '@/app/api/voice-chat/chat/route';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { hasUserPaid } from '@/lib/supabase/queries';
import { listVoiceChatCharacters } from '@/lib/voice-chat/characters';
import { chatRunId, createChatDb } from '@/lib/voice-chat/chat';

vi.mock('@/lib/supabase/auth', () => ({ getVerifiedClaims: vi.fn() }));
vi.mock('@/lib/supabase/queries', () => ({ hasUserPaid: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/voice-chat/characters', () => ({
  listVoiceChatCharacters: vi.fn(),
}));
vi.mock('@/lib/voice-chat/chat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/voice-chat/chat')>();
  return { ...actual, createChatDb: vi.fn(actual.createChatDb) };
});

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
const threadId = '7fcfa021-c5a5-4251-a6ab-0fae9393f90c';
const characterId = '1ee6535f-a9c0-47c0-a7cd-d4dafa4e04e0';
const runId = 'test-run';
const newTurn = () =>
  POST(
    new Request(url, {
      method: 'POST',
      headers: { origin },
      body: JSON.stringify({
        threadId,
        runId,
        messages: [{ role: 'user', content: 'Hello' }],
      }),
    }),
  );

const characterThread = {
  character_id: characterId,
  uses_default_character: false,
};
function stubThread(
  data:
    | typeof characterThread
    | { character_id: null; uses_default_character: boolean }
    | null,
) {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data }),
  };
  const db = {
    from: vi.fn().mockReturnValue(query),
    rpc: vi.fn().mockResolvedValue({ data: false }),
  };
  vi.mocked(createChatDb).mockReturnValueOnce(db as never);
  return { ...db, query };
}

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
    vi.mocked(listVoiceChatCharacters).mockReset();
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

  it('admits a hosted thread for a character with an eligible voice', async () => {
    vi.stubEnv('XAI_API_KEY', 'test-key');
    const { from, query, rpc } = stubThread(characterThread);
    vi.mocked(listVoiceChatCharacters).mockResolvedValueOnce([
      { id: characterId, name: 'Mira' },
    ]);

    expect((await newTurn()).status).toBe(303);
    expect(from).toHaveBeenCalledExactlyOnceWith('conversations');
    expect(query.eq).toHaveBeenNthCalledWith(1, 'user_id', 'paid-user');
    expect(query.eq).toHaveBeenNthCalledWith(2, 'id', threadId);
    expect(listVoiceChatCharacters).toHaveBeenCalledExactlyOnceWith(
      'paid-user',
    );
    expect(rpc).toHaveBeenCalledExactlyOnceWith('start_voice_chat', {
      p_user_id: 'paid-user',
      p_conversation_id: threadId,
      p_run_id: chatRunId(runId),
      p_text: 'Hello',
    });
  });

  it.each([
    { name: 'missing or unowned', data: null },
    {
      name: 'default character',
      data: { character_id: null, uses_default_character: true },
    },
    {
      name: 'deleted character',
      data: { character_id: null, uses_default_character: false },
    },
    { name: 'character without an eligible voice', data: characterThread },
  ])(
    'rejects a hosted thread with $name before reserving credits',
    async ({ data }) => {
      vi.stubEnv('XAI_API_KEY', 'test-key');
      const { rpc } = stubThread(data);
      vi.mocked(listVoiceChatCharacters).mockResolvedValueOnce([]);

      expect((await newTurn()).status).toBe(404);
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it('lets the local demo start a default thread', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('VERCEL_ENV', 'development');
    vi.stubEnv('XAI_API_KEY', 'test-key');
    const { from, rpc } = stubThread(null);

    expect((await newTurn()).status).toBe(303);
    expect(from).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledOnce();
  });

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
    vi.mocked(hasUserPaid).mockRejectedValue(new Error('Unavailable'));
    expect((await send()).status).toBe(503);
    expect((await read()).status).toBe(503);
  });

  it('rejects cross-origin sends', async () => {
    expect((await send('https://different.example.test')).status).toBe(403);
    expect(getVerifiedClaims).not.toHaveBeenCalled();
  });
});
