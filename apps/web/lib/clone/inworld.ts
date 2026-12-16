import { z } from 'zod';

import { getDollarCost } from '@/lib/utils';
import { CALL_VOICE_SAMPLE_TEXT } from './call-voice-sample';
import { resolveBaseCloneLocale } from './constants';
import { saveCallVoiceProfile } from './save-call-voice-profile';

const cloneResponse = z.object({
  voice: z.object({ voiceId: z.string().min(1) }),
});
const previewResponse = z.object({ audioContent: z.string().min(1) });
// Proto3 JSON omits zero, and may encode counts as strings.
const listVoicesResponse = z.object({
  totalSize: z.coerce.number().int().nonnegative().default(0),
});

/** Inworld names Norwegian Bokmål `nb`; plain `no` is an unevaluated tier. */
function toInworldLanguage(locale: string) {
  const language = resolveBaseCloneLocale(locale);
  return language === 'no' ? 'nb' : language;
}

/**
 * Inworld rejected the request or returned an unusable clone response.
 * `status` holds the HTTP status, including 2xx for an invalid response body.
 */
export class InworldRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'InworldRequestError';
    this.status = status;
  }
}

async function inworldRequest(path: string, init?: RequestInit) {
  const apiKey = process.env.INWORLD_API_KEY;
  if (!apiKey) throw new Error('INWORLD_API_KEY is not configured');
  const response = await fetch(`https://api.inworld.ai${path}`, {
    ...init,
    headers: {
      Authorization: `Basic ${apiKey}`,
      'Content-Type': 'application/json',
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(60_000),
  });
  if (
    !(response.ok || (init?.method === 'DELETE' && response.status === 404))
  ) {
    const reason = await inworldErrorMessage(response);
    throw new InworldRequestError(
      `Inworld voice request failed (${response.status})${reason ? `: ${reason}` : ''}`,
      response.status,
    );
  }
  return response;
}

const inworldError = z.object({ message: z.string().min(1) });

/**
 * Inworld's error `message`, such as a key lacking write access to voices.
 * The rest of the body can echo reference audio, so it never reaches logs.
 */
async function inworldErrorMessage(response: Response) {
  const parsed = inworldError.safeParse(
    await response.json().catch(() => null),
  );
  return parsed.success ? parsed.data.message.slice(0, 300) : null;
}

export async function saveInworldVoice(
  audio: Buffer,
  name: string,
  locale: string,
  userId: string,
  // Inworld warns that noise removal can degrade an already clean sample.
  { removeBackgroundNoise = false } = {},
) {
  const response = await inworldRequest('/voices/v1/voices:clone', {
    method: 'POST',
    body: JSON.stringify({
      displayName: name,
      // Names the owner of a voice found in the shared workspace.
      description: userId,
      languageCode: toInworldLanguage(locale),
      voiceSamples: [{ audioData: audio.toString('base64') }],
      audioProcessingConfig: { removeBackgroundNoise },
    }),
  });
  const parsed = cloneResponse.safeParse(
    await response.json().catch(() => null),
  );
  if (!parsed.success) {
    throw new InworldRequestError(
      'Inworld returned an invalid clone response',
      response.status,
    );
  }
  const { voice } = parsed.data;
  return saveCallVoiceProfile({
    voiceId: voice.voiceId,
    name,
    locale,
    userId,
    provider: 'inworld',
    sample: {
      format: 'mp3',
      model: INWORLD_TTS_MODEL,
      dollarCost: getDollarCost('inworld', 0, CALL_VOICE_SAMPLE_TEXT),
      generate: () =>
        synthesizeInworldSpeech(voice.voiceId, CALL_VOICE_SAMPLE_TEXT),
    },
    deleteVoice: () => deleteInworldVoice(voice.voiceId),
  });
}

export const INWORLD_TTS_MODEL = 'inworld-tts-2';
/** Custom voices allowed in the workspace on the Builder plan. */
export const INWORLD_WORKSPACE_VOICE_LIMIT = 3000;

/** Custom voices in the workspace: clones and designs, not system voices. */
export async function countInworldWorkspaceVoices() {
  const query = new URLSearchParams({
    filter: 'owned = "true"',
    pageSize: '1',
  });
  const response = await inworldRequest(`/voices/v1/voices?${query}`);
  return listVoicesResponse.parse(await response.json()).totalSize;
}

/** Inworld speech is MP3, several times smaller than WAV. */
export const INWORLD_AUDIO_MIME_TYPE = 'audio/mpeg';

/**
 * Speaks `text` in a workspace voice and returns an MP3 file. Without
 * `locale`, Inworld detects the language from the text. A voice can speak
 * languages other than the one it was cloned in, without its accent.
 */
export async function synthesizeInworldSpeech(
  voiceId: string,
  text: string,
  locale?: string,
) {
  const speech = await inworldRequest('/tts/v1/voice', {
    method: 'POST',
    body: JSON.stringify({
      text,
      voiceId,
      ...(locale && { language: toInworldLanguage(locale) }),
      modelId: INWORLD_TTS_MODEL,
      audioConfig: { audioEncoding: 'MP3' },
    }),
  });
  const { audioContent } = previewResponse.parse(await speech.json());
  return Buffer.from(audioContent, 'base64');
}

export async function deleteInworldVoice(voiceId: string) {
  await inworldRequest(`/voices/v1/voices/${encodeURIComponent(voiceId)}`, {
    method: 'DELETE',
  });
}

export async function getInworldVoiceSample(voiceId: string) {
  const query = new URLSearchParams({
    voice_id: voiceId,
    model_id: 'inworld-tts-2',
  });
  const response = await inworldRequest(`/tts/v1/voice:preview?${query}`);
  const { audioContent } = previewResponse.parse(await response.json());
  return Buffer.from(audioContent, 'base64');
}
