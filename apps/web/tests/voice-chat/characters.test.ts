import { beforeEach, expect, it, vi } from 'vitest';

import { getSavedCallVoices } from '@/lib/supabase/call-voices';
import {
  getPublicCallCharacters,
  getUserCallCharacters,
  hasUserPaid,
} from '@/lib/supabase/queries';
import { listVoiceChatCharacters } from '@/lib/voice-chat/characters';

vi.mock('@/lib/supabase/call-voices', () => ({ getSavedCallVoices: vi.fn() }));
vi.mock('@/lib/supabase/queries', () => ({
  getPublicCallCharacters: vi.fn(),
  getUserCallCharacters: vi.fn(),
  hasUserPaid: vi.fn(),
}));

const reference = '1ee6535f-a9c0-47c0-a7cd-d4dafa4e04e0';

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getPublicCallCharacters).mockResolvedValue([
    {
      id: 'public-inworld',
      is_public: true,
      name: 'Nova',
      session_config: { model: 'inworld-tts' },
    },
    {
      id: 'public-grok',
      is_public: true,
      name: 'Lily',
      session_config: { model: 'grok-voice-think-fast-2.0' },
    },
  ] as never);
  vi.mocked(getUserCallCharacters).mockResolvedValue([
    {
      id: 'custom',
      is_public: false,
      name: 'Mira',
      session_config: { model: 'inworld-tts', audioReferenceId: reference },
      prompts: { prompt: 'You are Mira.' },
    },
    {
      id: 'built-in',
      is_public: false,
      name: 'Ada',
      session_config: { model: 'inworld-tts', voice: 'Ashley' },
      prompts: { prompt: 'You are Ada.' },
    },
    {
      id: 'deleted-voice',
      is_public: false,
      name: 'Zoe',
      session_config: {
        model: 'inworld-tts',
        audioReferenceId: '5c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f',
      },
      prompts: { prompt: 'You are Zoe.' },
    },
  ] as never);
  vi.mocked(getSavedCallVoices).mockResolvedValue([
    { id: reference, provider: 'inworld' },
  ] as never);
});

it('offers free accounts only the public Inworld characters', async () => {
  vi.mocked(hasUserPaid).mockResolvedValue(false);

  expect(await listVoiceChatCharacters('free-user')).toEqual([
    { id: 'public-inworld', name: 'Nova' },
  ]);
  expect(getUserCallCharacters).not.toHaveBeenCalled();
});

it('adds callable custom Inworld characters for paid accounts', async () => {
  vi.mocked(hasUserPaid).mockResolvedValue(true);

  expect(await listVoiceChatCharacters('paid-user')).toEqual([
    { id: 'public-inworld', name: 'Nova' },
    { id: 'custom', name: 'Mira' },
    { id: 'built-in', name: 'Ada' },
  ]);
  expect(getUserCallCharacters).toHaveBeenCalledWith('paid-user');
  expect(getSavedCallVoices).toHaveBeenCalledWith('paid-user');
});
