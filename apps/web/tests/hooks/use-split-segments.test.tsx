// @vitest-environment jsdom

import { randomUUID } from 'node:crypto';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { expect, it, vi } from 'vitest';

import { useSplitSegments } from '@/components/audio-generator/hooks/use-split-segments';

it('keeps empty split state stable when the style changes with split mode off', () => {
  const text = 'Texto de prueba';
  const splitSegmentTexts = [text];
  const { result, rerender } = renderHook(
    ({ style }: { style: string }) =>
      useSplitSegments({
        generationContext: JSON.stringify({ styleVariant: style }),
        selectedVoiceName: 'achernar',
        shouldUseSplitMode: false,
        splitSegmentTexts,
        text,
      }),
    { initialProps: { style: '' } },
  );
  const emptySegments = result.current.splitSegments;

  rerender({ style: 'Lee con calma.' });

  expect(result.current.splitSegments).toBe(emptySegments);
});

it('clears the old segments in the commit that changes the style in split mode', async () => {
  Object.assign(globalThis.crypto, { randomUUID });
  const splitSegmentTexts = ['Primera parte.', 'Segunda parte.'];
  const text = splitSegmentTexts.join(' ');
  const committedSegmentCounts: number[] = [];
  const { result, rerender } = renderHook(
    ({ style }: { style: string }) => {
      const split = useSplitSegments({
        generationContext: JSON.stringify({ styleVariant: style }),
        selectedVoiceName: 'achernar',
        shouldUseSplitMode: true,
        splitSegmentTexts,
        text,
      });
      useLayoutEffect(() => {
        committedSegmentCounts.push(split.splitSegments.length);
      });
      return split;
    },
    { initialProps: { style: '' } },
  );
  await waitFor(() => expect(result.current.splitSegments).toHaveLength(2));
  committedSegmentCounts.length = 0;

  rerender({ style: 'Lee con calma.' });

  expect(committedSegmentCounts[0]).toBe(0);
  await waitFor(() => expect(result.current.splitSegments).toHaveLength(2));
});

it('ignores a split storage key that resolves after the style changes', async () => {
  Object.assign(globalThis.crypto, { randomUUID });
  const splitSegmentsUtils = await import(
    '@/components/audio-generator/split-segments-utils'
  );
  const oldKey = Promise.withResolvers<string>();
  const currentKey = Promise.withResolvers<string>();
  const buildStorageKey = vi
    .spyOn(splitSegmentsUtils, 'buildSplitStorageKey')
    .mockReturnValueOnce(oldKey.promise)
    .mockReturnValueOnce(currentKey.promise);
  const splitSegmentTexts = ['Primera parte.', 'Segunda parte.'];
  const text = splitSegmentTexts.join(' ');
  try {
    const { result, rerender } = renderHook(
      ({ style }: { style: string }) =>
        useSplitSegments({
          generationContext: JSON.stringify({ styleVariant: style }),
          selectedVoiceName: 'achernar',
          shouldUseSplitMode: true,
          splitSegmentTexts,
          text,
        }),
      { initialProps: { style: '' } },
    );
    rerender({ style: 'Lee con calma.' });
    expect(buildStorageKey).toHaveBeenCalledTimes(2);

    await act(async () => {
      oldKey.resolve('old-split-key');
    });
    expect(result.current.splitSegments).toHaveLength(0);
    expect(window.localStorage.getItem('old-split-key')).toBeNull();

    await act(async () => {
      currentKey.resolve('current-split-key');
    });
    expect(result.current.splitSegments).toHaveLength(2);
    expect(window.localStorage.getItem('current-split-key')).not.toBeNull();
  } finally {
    buildStorageKey.mockRestore();
    window.localStorage.removeItem('current-split-key');
  }
});

it('restores only unexpired split audio without renewing its lifetime', async () => {
  Object.assign(globalThis.crypto, { randomUUID });
  const utils = await import(
    '@/components/audio-generator/split-segments-utils'
  );
  const storageKey = 'retention-split-key';
  const buildStorageKey = vi
    .spyOn(utils, 'buildSplitStorageKey')
    .mockResolvedValue(storageKey);
  const splitSegmentTexts = ['Old', 'Expired', 'Fresh'];
  const options = {
    selectedVoiceName: 'achernar',
    shouldUseSplitMode: true,
    splitSegmentTexts,
    text: splitSegmentTexts.join(' '),
  };
  const now = Date.now();
  const segments = splitSegmentTexts.map((text, index) => ({
    audioUrl: `https://example.test/${text}`,
    expiresAt: [undefined, now - 1, now + 60_000][index],
    status: 'success',
    text,
  }));
  const generatedByText = Object.fromEntries(
    segments.map(({ text, audioUrl, expiresAt }) => [
      utils.buildSplitGeneratedByTextKey(text),
      expiresAt ? { url: audioUrl, expiresAt } : audioUrl,
    ]),
  );
  window.localStorage.setItem(
    storageKey,
    JSON.stringify({ segments, generatedByText }),
  );
  try {
    const { result } = renderHook(() => useSplitSegments(options));
    await waitFor(() =>
      expect(result.current.splitSegments.map((s) => s.status)).toEqual([
        'idle',
        'idle',
        'success',
      ]),
    );
    expect(result.current.splitSegments[2].expiresAt).toBe(now + 60_000);
    act(() =>
      result.current.markSegmentSuccess(0, 'Old', {
        url: 'https://example.test/new',
      }),
    );
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}');
    expect(saved.segments[0].expiresAt).toBeGreaterThanOrEqual(
      now + 86_400_000,
    );
    expect(
      saved.generatedByText[utils.buildSplitGeneratedByTextKey('Expired')],
    ).toBeUndefined();
    expect(saved.segments[2].expiresAt).toBe(now + 60_000);
  } finally {
    buildStorageKey.mockRestore();
    window.localStorage.removeItem(storageKey);
  }
});
