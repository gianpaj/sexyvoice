import {
  TTS_MODEL_CATALOG,
  type TtsCatalogModel,
} from '@/lib/tts/model-catalog';
import { splitLongTextIntoSegments } from '@/lib/tts/split-text';

export const MAX_SCRIPT_LENGTH = 6000;
const MAX_SEGMENTS = 16;
// Orpheus returns only audio and has a lower synthesis-token ceiling.
const ORPHEUS_SEGMENT_LENGTH = 240;
const MAX_ORPHEUS_SEGMENTS = 32;

export function canPreviewSpeechGeneration(userId: string): boolean {
  const isPreview = process.env.VERCEL_ENV === 'preview';
  const isLocal =
    !process.env.VERCEL_ENV && process.env.NODE_ENV === 'development';
  return (
    (isPreview || isLocal) &&
    (process.env.SPEECH_GENERATION_TEST_USER_IDS ?? '')
      .split(',')
      .some((id) => id.trim() === userId)
  );
}

export function speechGenerationJobKey(jobId: string, file: string): string {
  return `speech-generation-jobs/${jobId}/${file}`;
}

export function splitSpeechGenerationScript(
  script: string,
  model: TtsCatalogModel,
): string[] | null {
  const { maxInputLength, provider } = TTS_MODEL_CATALOG[model];
  const isOrpheus = model === 'orpheus';
  const segments = splitLongTextIntoSegments(script, {
    maxSegmentLength: isOrpheus ? ORPHEUS_SEGMENT_LENGTH : undefined,
    preserveGrokWrappingTags: provider === 'grok',
  });
  const maxSegments = isOrpheus ? MAX_ORPHEUS_SEGMENTS : MAX_SEGMENTS;
  return segments.length &&
    segments.length <= maxSegments &&
    segments.every((segment) => segment.length <= maxInputLength)
    ? segments
    : null;
}
