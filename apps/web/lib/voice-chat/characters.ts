import { z } from 'zod';

import { ModelId } from '@/data/models';
import { getSavedCallVoices } from '@/lib/supabase/call-voices';
import {
  getPublicCallCharacters,
  getUserCallCharacters,
  hasUserPaid,
} from '@/lib/supabase/queries';

const inworldConfig = z.object({ model: z.literal(ModelId.INWORLD_TTS) });
const savedInworldConfig = inworldConfig.extend({ audioReferenceId: z.uuid() });

export function getCharacterVoiceReferenceId(config: unknown) {
  return savedInworldConfig.safeParse(config).data?.audioReferenceId;
}

/**
 * Characters whose calls and text replies share a thread. Every account can
 * use the public Inworld characters; custom characters need a paid account,
 * a saved Inworld voice and a prompt.
 */
export async function listVoiceChatCharacters(userId: string) {
  const [publicCharacters, paid] = await Promise.all([
    getPublicCallCharacters(),
    hasUserPaid(userId),
  ]);
  const shared = publicCharacters.flatMap(({ id, name, session_config }) =>
    inworldConfig.safeParse(session_config).success ? [{ id, name }] : [],
  );
  if (!paid) return shared;

  const [characters, voices] = await Promise.all([
    getUserCallCharacters(userId),
    getSavedCallVoices(userId),
  ]);
  const inworldIds = new Set(
    voices.filter(({ provider }) => provider === 'inworld').map(({ id }) => id),
  );
  return [
    ...shared,
    ...characters.flatMap(({ id, name, session_config, prompts }) => {
      const voice = getCharacterVoiceReferenceId(session_config);
      return voice && inworldIds.has(voice) && prompts?.prompt?.trim()
        ? [{ id, name }]
        : [];
    }),
  ];
}
