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
