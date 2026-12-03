import { isTransientProviderFailure } from '@/lib/provider-errors';

export function isTransientXaiTtsFailure(error: unknown): boolean {
  if (error instanceof TypeError) {
    const cause: unknown = error.cause;
    if (
      Error.isError(cause) &&
      'code' in cause &&
      cause.code === 'UND_ERR_HEADERS_TIMEOUT'
    ) {
      return true;
    }
  }

  return isTransientProviderFailure(error);
}

export type XaiTtsCodec = 'mp3' | 'wav';

export interface GenerateXaiTtsInput {
  codec?: XaiTtsCodec;
  language: string;
  signal?: AbortSignal;
  /** Speech speed multiplier. Clamped to the xAI-supported 0.7–1.5 range. */
  speed?: number;
  text: string;
  voiceId: string;
}

const XAI_TTS_MIN_SPEED = 0.7;
const XAI_TTS_MAX_SPEED = 1.5;

/** Clamp a speed multiplier to the range the xAI TTS API accepts. */
export function normalizeXaiTtsSpeed(speed?: number): number | undefined {
  if (typeof speed !== 'number' || Number.isNaN(speed)) {
    return;
  }
  return Math.min(XAI_TTS_MAX_SPEED, Math.max(XAI_TTS_MIN_SPEED, speed));
}

export interface GenerateXaiTtsResult {
  audioBuffer: Buffer;
  codec: XaiTtsCodec;
  contentType: string;
}

const XAI_TTS_URL = 'https://api.x.ai/v1/tts';
const DEFAULT_XAI_TTS_CODEC: XaiTtsCodec = 'mp3';

const XAI_LANGUAGE_MAP: Record<string, string> = {
  ar: 'ar-SA',
  'ar-ae': 'ar-AE',
  'ar-eg': 'ar-EG',
  'ar-sa': 'ar-SA',
  bn: 'bn',
  de: 'de',
  en: 'en',
  es: 'es-ES',
  'es-es': 'es-ES',
  'es-mx': 'es-MX',
  fr: 'fr',
  hi: 'hi',
  id: 'id',
  it: 'it',
  ja: 'ja',
  ko: 'ko',
  pt: 'pt-BR',
  'pt-br': 'pt-BR',
  'pt-pt': 'pt-PT',
  ru: 'ru',
  tr: 'tr',
  vi: 'vi',
  zh: 'zh',
};

export function normalizeXaiTtsCodec(codec?: string): XaiTtsCodec {
  if (codec === 'wav') {
    return 'wav';
  }

  return DEFAULT_XAI_TTS_CODEC;
}

function getXaiContentType(codec: XaiTtsCodec): string {
  switch (codec) {
    case 'wav':
      return 'audio/wav';
    // case 'mp3':
    default:
      return 'audio/mpeg';
  }
}

function normalizeXaiTtsLanguage(language?: string): string {
  if (!language) {
    return 'auto';
  }

  const normalized = language.trim();

  if (!normalized) {
    return 'auto';
  }

  if (normalized.toLowerCase() === 'multiple') {
    return 'auto';
  }

  const directMatch = XAI_LANGUAGE_MAP[normalized.toLowerCase()];
  if (directMatch) {
    return directMatch;
  }

  const primarySubtag = normalized.split('-')[0]?.toLowerCase();
  if (!primarySubtag) {
    return 'auto';
  }

  return XAI_LANGUAGE_MAP[primarySubtag] ?? 'auto';
}

export async function generateXaiTts({
  text,
  voiceId,
  language,
  codec,
  speed,
  signal,
}: GenerateXaiTtsInput): Promise<GenerateXaiTtsResult> {
  const apiKey = process.env.XAI_API_KEY;

  if (!apiKey) {
    throw new Error('Missing XAI_API_KEY', {
      cause: 'XAI_TTS_ERROR',
    });
  }

  const normalizedCodec = normalizeXaiTtsCodec(codec);
  const normalizedLanguage = normalizeXaiTtsLanguage(language);
  const normalizedSpeed = normalizeXaiTtsSpeed(speed);

  const response = await fetch(XAI_TTS_URL, {
    body: JSON.stringify({
      language: normalizedLanguage,
      output_format: {
        codec: normalizedCodec,
      },
      text,
      voice_id: voiceId,
      ...(normalizedSpeed === undefined ? {} : { speed: normalizedSpeed }),
    }),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    method: 'POST',
    signal,
  });

  if (!response.ok) {
    const responseText = await response.text();

    throw Object.assign(
      new Error(
        `xAI TTS request failed with status ${response.status}: ${responseText}`,
        {
          cause: 'XAI_TTS_ERROR',
        },
      ),
      { status: response.status },
    );
  }

  const audioBuffer = Buffer.from(await response.arrayBuffer());

  return {
    audioBuffer,
    codec: normalizedCodec,
    contentType: getXaiContentType(normalizedCodec),
  };
}
