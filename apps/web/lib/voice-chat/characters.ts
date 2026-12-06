import { z } from 'zod';

import { ModelId } from '@/data/models';
import { mapCharacterToPreset } from '@/lib/call-presets';
import { canChat } from '@/lib/call-voices';
import { getSavedCallVoices } from '@/lib/supabase/call-voices';
import {
  getPublicCallCharacters,
  getUserCallCharacters,
  hasUserPaid,
} from '@/lib/supabase/queries';

const savedInworldConfig = z.object({
  model: z.literal(ModelId.INWORLD_TTS),
  audioReferenceId: z.uuid(),
});

export function getCharacterVoiceReferenceId(config: unknown) {
  return savedInworldConfig.safeParse(config).data?.audioReferenceId;
}

/**
 * The characters this account can chat with: public ones for everyone, and
 * custom ones for paid accounts, which alone can call them.
 */
export async function listVoiceChatCharacters(userId: string) {
  const [publicCharacters, paid] = await Promise.all([
    getPublicCallCharacters(),
    hasUserPaid(userId),
  ]);
  const [customCharacters, savedVoices] = paid
    ? await Promise.all([
        getUserCallCharacters(userId),
        getSavedCallVoices(userId),
      ])
    : [[], []];
  return [...publicCharacters, ...customCharacters]
    .map(mapCharacterToPreset)
    .filter((preset) => canChat(preset, savedVoices))
    .map(({ id, name }) => ({ id, name }));
}
