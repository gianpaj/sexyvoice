export type CloneProvider = 'mistral' | 'replicate';

// iOS WebKit maps audio/* to movies in the native picker.
export const CLONE_AUDIO_FILE_ACCEPT =
  '.mp3,.wav,.m4a,.ogg,.oga,.opus,.webm,audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave,audio/vnd.wave,audio/mp4,audio/m4a,audio/x-m4a,audio/ogg,audio/opus,audio/x-opus,audio/webm,video/webm';

/**
 * Shortest reference audio accepted per clone provider, in seconds. The
 * server rejects shorter clips. Each provider has its own entry so one can
 * change without the others.
 */
export const CLONE_MIN_AUDIO_SECONDS: Record<
  CloneProvider | 'inworld',
  number
> = {
  inworld: 10, // technically 3
  mistral: 10, // technically 3
  replicate: 10,
};

export const VOICE_CLONING_MODELS: readonly string[] = [
  'resemble-ai/chatterbox-multilingual',
  'resemble-ai/chatterbox',
  'voxtral-mini-tts-2603',
  'voxtral-mini-tts-3-0',
  'voxtral-mini-tts-3-1',
  // Saved Inworld voices; no other path stores this model.
  'inworld-tts-2',
];

// Confirmed TTS languages; Mistral does not enumerate its full 35-language set.
// https://docs.mistral.ai/studio/audio/specs-and-limits/languages
// Greek is also confirmed at https://mistral.ai/news/voxtral-3/
export const VOXTRAL_SUPPORTED_LOCALE_CODES = new Set([
  'ar',
  'ca',
  'de',
  'el',
  'en',
  'es',
  'fr',
  'hi',
  'hu',
  'it',
  'ja',
  'ko',
  'nl',
  'no',
  'pl',
  'pt',
  'ro',
  'ru',
  'tr',
  'uk',
  'vi',
  'zh',
]);

// https://replicate.com/resemble-ai/chatterbox-multilingual/api/schema
export const CHATTERBOX_SUPPORTED_LOCALE_CODES = new Set([
  'ar',
  'da',
  'de',
  'el',
  'en',
  'es',
  'fi',
  'fr',
  'he',
  'hi',
  'it',
  'ja',
  'ko',
  'ms',
  'nl',
  'no',
  'pl',
  'pt',
  'ru',
  'sv',
  'sw',
  'tr',
  'zh',
]);

export const CLONE_SUPPORTED_LOCALE_CODES = new Set([
  ...CHATTERBOX_SUPPORTED_LOCALE_CODES,
  ...VOXTRAL_SUPPORTED_LOCALE_CODES,
  // Select Chatterbox explicitly for English instead of Voxtral.
  'en-multi',
]);

export const resolveBaseCloneLocale = (code: string) =>
  code === 'en-multi' ? 'en' : code;

// Review this set when CLONE_SUPPORTED_LOCALE_CODES changes, especially for fa/ur.
export const RTL_CLONE_LOCALE_CODES = new Set(['ar', 'he']);

export const CLONE_TEXT_MAX_LENGTH_NON_VOXTRAL = 300;
export const CLONE_TEXT_MAX_LENGTH_VOXTRAL_FREE = 1000;
export const CLONE_TEXT_MAX_LENGTH_VOXTRAL_PAID = 4000;
/** Inworld's non-streaming limit, in UTF-16 code units. */
export const INWORLD_TEXT_MAX_LENGTH = 2000;
