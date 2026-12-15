import { beforeEach, expect, it, vi } from 'vitest';

import { hasUserPaid } from '@/lib/supabase/queries';
import { listVoiceChatCharacters } from '@/lib/voice-chat/characters';
import { createChatDb } from '@/lib/voice-chat/chat';
import { createCharacterConversation } from '@/lib/voice-chat/conversations';

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/lib/supabase/queries', () => ({ hasUserPaid: vi.fn() }));
vi.mock('@/lib/voice-chat/characters', () => ({
  listVoiceChatCharacters: vi.fn(),
}));
vi.mock('@/lib/voice-chat/chat', () => ({ createChatDb: vi.fn() }));

const characterId = '1ee6535f-a9c0-47c0-a7cd-d4dafa4e04e0';
const query = {
  insert: vi.fn(),
  select: vi.fn(),
  single: vi.fn(),
};

beforeEach(() => {
  vi.resetAllMocks();
  query.insert.mockReturnThis();
  query.select.mockReturnThis();
  query.single.mockResolvedValue({ data: { id: 'thread' }, error: null });
  vi.mocked(createChatDb).mockReturnValue({ from: () => query } as never);
  vi.mocked(listVoiceChatCharacters).mockResolvedValue([
    { id: characterId, name: 'Nova' },
  ]);
});

it.each([
  { paid: false, scene: 'A rooftop at night', thread: null },
  { paid: true, scene: 'A rooftop at night', thread: 'thread' },
  { paid: false, scene: null, thread: 'thread' },
  { paid: false, scene: '', thread: 'thread' },
])(
  'saves a scene only for paid accounts (paid=$paid, scene=$scene)',
  async ({ paid, scene, thread }) => {
    vi.mocked(hasUserPaid).mockResolvedValue(paid);

    expect(
      await createCharacterConversation('user', {
        characterId,
        language: 'en',
        scene,
      }),
    ).toBe(thread);
    if (thread) expect(query.insert).toHaveBeenCalledOnce();
    else expect(query.insert).not.toHaveBeenCalled();
  },
);
