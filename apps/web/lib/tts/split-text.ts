import { GROK_WRAPPING_TAGS } from '@/lib/tts-editor';

export const SPLIT_SEGMENT_MAX_LENGTH = 500;

interface SplitLongTextOptions {
  maxSegmentLength?: number;
  preserveGrokWrappingTags?: boolean;
}

interface SplitChunk {
  canSplit: boolean;
  text: string;
}

const GROK_WRAPPER_OPEN_TO_CLOSE = new Map<string, string>(GROK_WRAPPING_TAGS);
const GROK_WRAPPER_CLOSE_TAGS = new Set<string>(
  GROK_WRAPPING_TAGS.map(([, closeTag]) => closeTag),
);
const SORTED_GROK_WRAPPING_TAGS = GROK_WRAPPING_TAGS.flat().sort(
  (a, b) => b.length - a.length,
);

function getGrokWrappingTagAt(input: string, index: number): string | null {
  for (const tag of SORTED_GROK_WRAPPING_TAGS) {
    if (input.startsWith(tag, index)) {
      return tag;
    }
  }

  return null;
}

function readProtectedGrokWrappingChunk(
  input: string,
  startIndex: number,
): string | null {
  const openTag = getGrokWrappingTagAt(input, startIndex);
  const closeTag = openTag ? GROK_WRAPPER_OPEN_TO_CLOSE.get(openTag) : null;
  if (!(openTag && closeTag)) {
    return null;
  }

  const closeStack = [closeTag];
  let cursor = startIndex + openTag.length;

  while (cursor < input.length) {
    const tag = getGrokWrappingTagAt(input, cursor);
    if (!tag) {
      cursor += 1;
      continue;
    }

    const nestedCloseTag = GROK_WRAPPER_OPEN_TO_CLOSE.get(tag);
    if (nestedCloseTag) {
      closeStack.push(nestedCloseTag);
      cursor += tag.length;
      continue;
    }

    if (GROK_WRAPPER_CLOSE_TAGS.has(tag)) {
      const expectedCloseTag = closeStack.at(-1);
      if (tag === expectedCloseTag) {
        closeStack.pop();
        cursor += tag.length;
        if (closeStack.length === 0) {
          return input.slice(startIndex, cursor);
        }
        continue;
      }

      cursor += tag.length;
      continue;
    }

    cursor += tag.length;
  }

  return null;
}

function splitIntoGrokProtectedChunks(text: string): SplitChunk[] {
  const chunks: SplitChunk[] = [];
  let cursor = 0;
  let currentText = '';

  const pushCurrentText = () => {
    if (!currentText) {
      return;
    }

    chunks.push({
      canSplit: true,
      text: currentText,
    });
    currentText = '';
  };

  while (cursor < text.length) {
    const protectedChunk = readProtectedGrokWrappingChunk(text, cursor);
    if (protectedChunk) {
      pushCurrentText();
      chunks.push({
        canSplit: false,
        text: protectedChunk,
      });
      cursor += protectedChunk.length;
      continue;
    }

    currentText += text[cursor] ?? '';
    cursor += 1;
  }

  pushCurrentText();
  return chunks;
}

// Inline tags such as `<short pause>` or `[speaking slowly]` can contain
// spaces. A cut inside one leaves each half as plain text, which the provider
// reads aloud.
const INLINE_TAG_PATTERN = /<[^<>\s][^<>\n]{0,40}>|\[[^[\]\s][^[\]\n]{0,40}\]/g;

function getInlineTagSpans(text: string): [start: number, end: number][] {
  return [...text.matchAll(INLINE_TAG_PATTERN)].map((match) => [
    match.index,
    match.index + match[0].length,
  ]);
}

function getHardSplitIndex(text: string, maxSegmentLength: number): number {
  const tagSpans = getInlineTagSpans(text);
  const isInsideTag = (index: number) =>
    tagSpans.some(([start, end]) => index > start && index < end);

  const splitWindow = text.slice(0, maxSegmentLength + 1);
  const whitespaceMatches = [...splitWindow.matchAll(/\s+/g)];
  const lastWhitespaceIndex = whitespaceMatches
    .map((match) => match.index ?? -1)
    .filter(
      (index) => index > 0 && index <= maxSegmentLength && !isInsideTag(index),
    )
    .at(-1);
  if (lastWhitespaceIndex !== undefined) {
    return lastWhitespaceIndex;
  }

  // No usable whitespace: cut before a tag that crosses the limit.
  const crossingTag = tagSpans.find(
    ([start, end]) =>
      start > 0 && start < maxSegmentLength && end > maxSegmentLength,
  );
  return crossingTag?.[0] ?? maxSegmentLength;
}

function splitPlainTextIntoUnits(
  text: string,
  maxSegmentLength: number,
): string[] {
  const trimmedText = text.trim();
  if (!trimmedText) {
    return [];
  }

  const sentenceLikeChunks =
    trimmedText
      .match(/[^.!?]+[.!?]*/g)
      ?.map((chunk) => chunk.trim())
      .filter(Boolean) ?? [];

  const units: string[] = [];

  for (const sentence of sentenceLikeChunks) {
    if (sentence.length <= maxSegmentLength) {
      units.push(sentence);
      continue;
    }

    let remaining = sentence;
    while (remaining.length > maxSegmentLength) {
      const splitIndex = getHardSplitIndex(remaining, maxSegmentLength);
      units.push(remaining.slice(0, splitIndex).trim());
      remaining = remaining.slice(splitIndex).trim();
    }

    if (remaining) {
      units.push(remaining);
    }
  }

  return units;
}

function splitPlainTextIntoSegments(
  text: string,
  maxSegmentLength: number,
): string[] {
  const segments: string[] = [];
  let currentSegment = '';

  const pushCurrentSegment = () => {
    const cleaned = currentSegment.trim();
    if (cleaned) {
      segments.push(cleaned);
    }
    currentSegment = '';
  };

  for (const unit of splitPlainTextIntoUnits(text, maxSegmentLength)) {
    const candidate = currentSegment
      ? `${currentSegment} ${unit}`.trim()
      : unit;

    if (candidate.length <= maxSegmentLength) {
      currentSegment = candidate;
      continue;
    }

    pushCurrentSegment();
    currentSegment = unit;
  }

  pushCurrentSegment();
  return segments;
}

export function splitLongTextIntoSegments(
  text: string,
  options: SplitLongTextOptions = {},
): string[] {
  const maxSegmentLength = options.maxSegmentLength ?? SPLIT_SEGMENT_MAX_LENGTH;
  if (!options.preserveGrokWrappingTags) {
    return splitPlainTextIntoSegments(text, maxSegmentLength);
  }

  const trimmedText = text.trim();
  if (!trimmedText) {
    return [];
  }

  const segments: string[] = [];
  let currentSegment = '';

  const pushCurrentSegment = () => {
    const cleaned = currentSegment.trim();
    if (cleaned) {
      segments.push(cleaned);
    }
    currentSegment = '';
  };

  for (const chunk of splitIntoGrokProtectedChunks(trimmedText)) {
    if (chunk.canSplit) {
      for (const segment of splitPlainTextIntoUnits(
        chunk.text,
        maxSegmentLength,
      )) {
        const candidate = currentSegment
          ? `${currentSegment} ${segment}`.trim()
          : segment;

        if (candidate.length <= maxSegmentLength) {
          currentSegment = candidate;
        } else {
          pushCurrentSegment();
          currentSegment = segment;
        }
      }
      continue;
    }

    const protectedText = chunk.text.trim();
    if (!protectedText) {
      continue;
    }

    const candidate = currentSegment
      ? `${currentSegment} ${protectedText}`.trim()
      : protectedText;

    if (candidate.length <= maxSegmentLength) {
      currentSegment = candidate;
      continue;
    }

    pushCurrentSegment();
    currentSegment = protectedText;
  }

  pushCurrentSegment();
  return segments;
}
