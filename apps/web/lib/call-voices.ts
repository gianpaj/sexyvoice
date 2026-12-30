import { DEFAULT_MODEL_ID, ModelId, type ModelIdValue } from '@/data/models';
import type { Preset } from '@/data/presets';
import type { SessionConfig } from '@/data/session-config';
import { getVoiceDisplayName } from '@/lib/voice-names';

export type SavedCallVoice = Pick<
  Tables<'audio_references'>,
  'id' | 'name' | 'locale' | 'provider'
>;

/**
 * Who speaks a call voice. Built-in voices are public `voices` rows whose
 * `model` names the provider; saved voices are `audio_references` rows.
 */
export type CallVoiceProvider = 'xai' | 'inworld' | 'gemini-live';

export function callVoiceProvider(model: string): CallVoiceProvider {
  if (model === ModelId.INWORLD_TTS) return 'inworld';
  if (model === ModelId.GEMINI_LIVE_1) return 'gemini-live';
  return 'xai';
}

/** The call model that speaks a provider's voices. */
export function callModel(provider: string): ModelIdValue {
  if (provider === 'inworld') return ModelId.INWORLD_TTS;
  if (provider === 'gemini-live') return ModelId.GEMINI_LIVE_1;
  return DEFAULT_MODEL_ID;
}

/** A voice a character can use: saved by reference ID, built-in by name. */
interface CallVoiceChoice {
  name: string;
  provider: string;
  savedId?: string;
}

/** Names of the characters that use each saved voice, by voice ID. */
export function savedVoiceUsers(
  characters: { name: string; session_config: unknown }[],
) {
  const users: Record<string, string[]> = {};
  for (const { name, session_config } of characters) {
    const id = (session_config as { audioReferenceId?: unknown } | null)
      ?.audioReferenceId;
    if (typeof id === 'string') {
      users[id] ??= [];
      users[id].push(name);
    }
  }
  return users;
}

// The shared cloned-audio voice row satisfies legacy voices foreign keys.
// The actual profile is identified by session_config.audioReferenceId.
export const CLONED_VOICE_ID = '420c4014-7d6d-44ef-b87d-962a3124a170';

/**
 * A deleted saved voice leaves a character without one until it is edited,
 * so it cannot call.
 */
function savedVoiceMissing(
  config: Pick<SessionConfig, 'audioReferenceId' | 'model'>,
  savedVoices: Pick<SavedCallVoice, 'id' | 'provider'>[],
) {
  return (
    Boolean(config.audioReferenceId) &&
    !savedVoices.some(
      ({ id, provider }) =>
        id === config.audioReferenceId &&
        provider === callVoiceProvider(config.model),
    )
  );
}

/**
 * What stops a character from calling. The panel's Start call and a card's
 * Call both use this, so they never disagree.
 */
export function callReadiness(
  preset: Pick<Preset, 'isPublic' | 'sessionConfig'>,
  instructions: string,
  savedVoices: Pick<SavedCallVoice, 'id' | 'provider'>[],
) {
  const voiceMissing = savedVoiceMissing(preset.sessionConfig, savedVoices);
  // Public characters keep their prompts on the server.
  const personalityMissing = !(preset.isPublic || instructions.trim());
  return {
    canCall: !(voiceMissing || personalityMissing),
    personalityMissing,
    voiceMissing,
  };
}

/**
 * Inworld calls share a thread with text chat, so an Inworld character that
 * can call can also chat. The Call page, its panel, and the chat routes all
 * use this rule.
 */
export function canChat(
  preset: Pick<Preset, 'instructions' | 'isPublic' | 'sessionConfig'>,
  savedVoices: Pick<SavedCallVoice, 'id' | 'provider'>[],
) {
  return (
    preset.sessionConfig.model === ModelId.INWORLD_TTS &&
    callReadiness(preset, preset.instructions, savedVoices).canCall
  );
}

/** Owner-checked proxy for a saved voice's reference audio. */
export const savedVoiceSampleUrl = (id: string) =>
  `/api/audio-references/${id}/sample`;

/** Points a session config at a voice. Its provider sets the model. */
export function withCallVoice(
  config: SessionConfig,
  voice: CallVoiceChoice,
): SessionConfig {
  return {
    ...config,
    audioReferenceId: voice.savedId,
    model: callModel(voice.provider),
    voice: voice.name,
  };
}

type VoiceConfig = Pick<SessionConfig, 'audioReferenceId' | 'model' | 'voice'>;
type BuiltInVoice = Pick<Tables<'voices'>, 'model' | 'name'>;

/** The built-in voice a session config uses, if any. */
export function findCallVoice<Voice extends BuiltInVoice>(
  config: VoiceConfig,
  callVoices: Voice[],
) {
  return callVoices.find((voice) =>
    usesCallVoice(config, { name: voice.name, provider: voice.model }),
  );
}

/**
 * The name people see for a config's voice. A built-in voice's stored name
 * is the provider's voice ID; a saved voice's is the name its owner chose.
 */
export function callVoiceLabel(
  config: VoiceConfig,
  builtInVoice?: BuiltInVoice,
) {
  return builtInVoice ? getVoiceDisplayName(builtInVoice) : config.voice;
}

const hasInworldVoice = (callVoices: BuiltInVoice[]) =>
  callVoices.some((voice) => voice.model === 'inworld');

/**
 * Built-in voices a character can pick. Inworld clones replace the Grok
 * voices; Gemini Live voices have no clone, so they stay. `keep` is a saved
 * character's voice, so editing it keeps the voice it has. Until an Inworld
 * voice exists, every voice stays.
 */
export function offeredCallVoices<Voice extends BuiltInVoice>(
  callVoices: Voice[],
  keep?: VoiceConfig,
) {
  if (!hasInworldVoice(callVoices)) return callVoices;
  return callVoices.filter(
    (voice) =>
      voice.model === 'inworld' ||
      voice.model === 'gemini-live' ||
      (keep !== undefined &&
        usesCallVoice(keep, { name: voice.name, provider: voice.model })),
  );
}

/**
 * Moves a new character off a voice the picker does not offer: to the
 * offered voice with the same name, such as Inworld Ara for Grok Ara, else
 * one of the same type, so a male voice stays male, else the first one.
 * Saved voices stay.
 */
export function withOfferedCallVoice(
  config: SessionConfig,
  callVoices: (BuiltInVoice & Pick<Tables<'voices'>, 'type'>)[],
): SessionConfig {
  const offered = offeredCallVoices(callVoices);
  if (
    config.audioReferenceId ||
    !hasInworldVoice(callVoices) ||
    findCallVoice(config, offered)
  ) {
    return config;
  }
  const current = findCallVoice(config, callVoices);
  const label = callVoiceLabel(config, current);
  const voice =
    offered.find((option) => getVoiceDisplayName(option) === label) ??
    offered.find((option) => current?.type && option.type === current.type) ??
    offered[0];
  return withCallVoice(config, { name: voice.name, provider: voice.model });
}

/** Whether a session config uses this voice. */
export function usesCallVoice(config: VoiceConfig, voice: CallVoiceChoice) {
  return voice.savedId
    ? config.audioReferenceId === voice.savedId
    : !config.audioReferenceId &&
        config.voice === voice.name &&
        config.model === callModel(voice.provider);
}
