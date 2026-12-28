'use client';

export {
  SPLIT_SEGMENT_MAX_LENGTH,
  splitLongTextIntoSegments,
} from '@/lib/tts/split-text';

export const SPLIT_SEGMENT_MAX_COUNT = 20;
const SPLIT_STORAGE_PREFIX = 'generate-split-segments-v1';

export type SplitSegmentStatus = 'idle' | 'generating' | 'success' | 'failed';

export interface SplitGeneratedAudio {
  audioFileId?: string;
  expiresAt: number;
  retrySeed?: number;
  url: string;
}

export interface SplitSegmentItem {
  audioFileId?: string;
  audioUrl: string;
  expiresAt?: number;
  id: string;
  retrySeed?: number;
  status: SplitSegmentStatus;
  text: string;
}

export interface PersistedSplitSegments {
  generatedByText?: Record<string, SplitGeneratedAudio>;
  segments: Array<{
    audioFileId?: string;
    audioUrl?: string;
    expiresAt?: number;
    retrySeed?: number;
    status: SplitSegmentStatus;
    text: string;
  }>;
}

async function hashText(text: string): Promise<string> {
  const msgUint8 = new TextEncoder().encode(text);
  const hashBuffer = await window.crypto.subtle.digest('SHA-256', msgUint8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function buildSplitStorageKey(
  voiceName: string,
  text: string,
  generationContext = '',
): Promise<string> {
  const hash = await hashText(JSON.stringify({ generationContext, text }));
  return `${SPLIT_STORAGE_PREFIX}:${voiceName}:${hash}`;
}

export function buildSplitGeneratedByTextKey(
  text: string,
  generationContext = '',
): string {
  return JSON.stringify({ generationContext, text });
}

export type SplitSegmentStatusLabelKey =
  | 'split.statusGenerated'
  | 'split.statusGenerating'
  | 'split.statusFailed'
  | 'split.statusPending';

export function getSplitSegmentStatusLabelKey(
  status: SplitSegmentStatus,
): SplitSegmentStatusLabelKey {
  switch (status) {
    case 'success':
      return 'split.statusGenerated';
    case 'generating':
      return 'split.statusGenerating';
    case 'failed':
      return 'split.statusFailed';
    default:
      return 'split.statusPending';
  }
}

export function generateRetrySeed(): number {
  return Math.floor(1_000_000 + Math.random() * 9_000_000);
}
