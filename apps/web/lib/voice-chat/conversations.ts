import { captureException } from '@sentry/nextjs';

import { hasUserPaid } from '@/lib/supabase/queries';
import { listVoiceChatCharacters } from '@/lib/voice-chat/characters';
import { createChatDb } from '@/lib/voice-chat/chat';

export async function createCharacterConversation(
  userId: string,
  {
    characterId,
    language,
    scene,
  }: {
    characterId: string;
    language: string;
    scene?: string | null;
  },
) {
  try {
    const character = (await listVoiceChatCharacters(userId)).find(
      ({ id }) => id === characterId,
    );
    if (!character) return null;
    // Scenes need a paid account, as they do for calls.
    if (scene?.trim() && !(await hasUserPaid(userId))) return null;
    const { data, error } = await createChatDb()
      .from('conversations')
      .insert({
        user_id: userId,
        character_id: character.id,
        character_name: character.name,
        language,
        ...(scene !== undefined && { scene_instructions: scene ?? '' }),
      })
      .select('id')
      .single();
    if (error) throw error;
    return data.id;
  } catch (error) {
    const code =
      error &&
      typeof error === 'object' &&
      'code' in error &&
      typeof error.code === 'string' &&
      /^[A-Z0-9]{5}$/.test(error.code)
        ? error.code
        : undefined;
    captureException(new Error('Could not create character conversation'), {
      extra: { code },
    });
    return null;
  }
}
