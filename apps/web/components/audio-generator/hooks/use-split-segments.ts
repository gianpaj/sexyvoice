'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import {
  buildSplitGeneratedByTextKey,
  buildSplitStorageKey,
  type PersistedSplitSegments,
  type SplitGeneratedAudio,
  type SplitSegmentItem,
} from '../split-segments-utils';

// A Redis hit can be just one day away from R2 deletion.
const SEGMENT_CACHE_MS = 24 * 60 * 60 * 1000;

// Returns a stable UUID for each unique segment text, generating one on first
// encounter and reusing it on subsequent renders. This prevents React from
// unmounting/remounting segment components when surrounding text changes but
// the segment content itself hasn't.
function useStableSegmentIds() {
  const idMapRef = useRef<Map<string, string>>(new Map());

  return useCallback((segmentText: string): string => {
    const existing = idMapRef.current.get(segmentText);
    if (existing) return existing;
    const id = crypto.randomUUID();
    idMapRef.current.set(segmentText, id);
    return id;
  }, []);
}

interface UseSplitSegmentsParams {
  generationContext?: string;
  selectedVoiceName?: string;
  shouldUseSplitMode: boolean;
  splitSegmentTexts: string[];
  text: string;
}

export function useSplitSegments({
  generationContext = '',
  selectedVoiceName,
  text,
  shouldUseSplitMode,
  splitSegmentTexts,
}: UseSplitSegmentsParams) {
  const [splitSegments, setSplitSegments] = useState<SplitSegmentItem[]>([]);
  const [splitGeneratedByText, setSplitGeneratedByText] = useState<
    Record<string, SplitGeneratedAudio>
  >({});

  const splitInput =
    shouldUseSplitMode && selectedVoiceName && text.trim()
      ? JSON.stringify({ generationContext, selectedVoiceName, text })
      : '';
  const [splitInputState, setSplitInputState] = useState({ input: splitInput });
  const committedSplitInput = useRef<typeof splitInputState | null>(null);
  const [resolvedStorage, setResolvedStorage] = useState<{
    input: string;
    key: string;
  }>();
  const splitStorageKey =
    resolvedStorage?.input === splitInput ? resolvedStorage.key : '';
  const saved = useRef({ text, selectedVoiceName, keys: new Set<string>() });
  const getStableId = useStableSegmentIds();

  // A style edit must invalidate split results in the same render. Resetting
  // from an effect keeps React updates pending during rapid typing.
  if (splitInputState.input !== splitInput) {
    setSplitInputState({ input: splitInput });
    setSplitSegments([]);
    setSplitGeneratedByText({});
  }

  // A request becomes stale on any committed input change, even if the user
  // returns to the same style and text before the response arrives.
  useLayoutEffect(() => {
    committedSplitInput.current = splitInputState;
    return () => {
      committedSplitInput.current = null;
    };
  }, [splitInputState]);
  const isCurrentSplitInput = () =>
    committedSplitInput.current === splitInputState;

  useEffect(() => {
    if (!(splitInput && selectedVoiceName)) {
      return;
    }
    let cancelled = false;
    buildSplitStorageKey(selectedVoiceName, text, generationContext)
      .then((key) => {
        if (!cancelled) {
          // Keep retry seeds when settings change, but discard the previous script.
          if (
            saved.current.text !== text ||
            saved.current.selectedVoiceName !== selectedVoiceName
          ) {
            for (const previousKey of saved.current.keys) {
              window.localStorage.removeItem(previousKey);
            }
            saved.current = { text, selectedVoiceName, keys: new Set() };
          }
          setResolvedStorage({ input: splitInput, key });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [generationContext, selectedVoiceName, splitInput, text]);

  useEffect(() => {
    if (!splitStorageKey) return;

    const baseSegments = splitSegmentTexts.map((segmentText) => ({
      audioUrl: '',
      id: getStableId(segmentText),
      status: 'idle' as const,
      text: segmentText,
    }));

    if (typeof window === 'undefined') {
      setSplitSegments(baseSegments);
      return;
    }

    try {
      const raw = window.localStorage.getItem(splitStorageKey);
      if (!raw) {
        setSplitSegments(baseSegments);
        setSplitGeneratedByText({});
        return;
      }

      const parsed = JSON.parse(raw) as PersistedSplitSegments;
      const now = Date.now();
      const generatedByText = Object.fromEntries(
        Object.entries(parsed.generatedByText ?? {}).filter(
          ([, audio]) => audio?.expiresAt > now,
        ),
      );
      if (!parsed.segments || parsed.segments.length !== baseSegments.length) {
        setSplitSegments(baseSegments);
        setSplitGeneratedByText(generatedByText);
        return;
      }

      const merged = baseSegments.map((segment, index) => {
        const persistedSegment = parsed.segments[index];
        const generatedByTextKey = buildSplitGeneratedByTextKey(
          segment.text,
          generationContext,
        );
        if (
          persistedSegment?.text === segment.text &&
          persistedSegment.status === 'success' &&
          persistedSegment.audioUrl &&
          (persistedSegment.expiresAt ?? 0) > now
        ) {
          return {
            ...segment,
            audioFileId: persistedSegment.audioFileId,
            audioUrl: persistedSegment.audioUrl,
            expiresAt: persistedSegment.expiresAt,
            retrySeed: persistedSegment.retrySeed,
            status: 'success' as const,
          };
        }

        // The URL expires before the retry's Redis entry. Keep its cache key.
        if (
          persistedSegment?.text === segment.text &&
          persistedSegment.retrySeed !== undefined
        ) {
          return { ...segment, retrySeed: persistedSegment.retrySeed };
        }

        const cached = generatedByText[generatedByTextKey];
        if (cached?.url) {
          return {
            ...segment,
            audioFileId: cached.audioFileId,
            audioUrl: cached.url,
            expiresAt: cached.expiresAt,
            retrySeed: cached.retrySeed,
            status: 'success' as const,
          };
        }

        return segment;
      });

      setSplitSegments(merged);
      setSplitGeneratedByText(generatedByText);
    } catch {
      setSplitSegments(baseSegments);
      setSplitGeneratedByText({});
    }
  }, [generationContext, getStableId, splitStorageKey, splitSegmentTexts]);

  useEffect(() => {
    if (
      !(shouldUseSplitMode && splitStorageKey) ||
      typeof window === 'undefined'
    ) {
      return;
    }

    // Moving a slider can visit many settings without generating any audio.
    if (
      !splitSegments.some(
        (segment) => segment.audioUrl || segment.retrySeed !== undefined,
      ) &&
      Object.keys(splitGeneratedByText).length === 0
    )
      return;

    const payload: PersistedSplitSegments = {
      generatedByText: splitGeneratedByText,
      segments: splitSegments.map((segment) => ({
        audioFileId: segment.audioFileId,
        audioUrl: segment.audioUrl || undefined,
        expiresAt: segment.expiresAt,
        retrySeed: segment.retrySeed,
        status: segment.status,
        text: segment.text,
      })),
    };

    try {
      window.localStorage.setItem(splitStorageKey, JSON.stringify(payload));
      saved.current.keys.add(splitStorageKey);
    } catch {
      // Keep the generated audio playable if browser storage is full or disabled.
    }
  }, [
    shouldUseSplitMode,
    splitStorageKey,
    splitSegments,
    splitGeneratedByText,
  ]);

  const allSegmentsGenerated =
    splitSegments.length > 0 &&
    splitSegments.every(
      (segment) => segment.status === 'success' && Boolean(segment.audioUrl),
    );

  const markSegmentGenerating = (index: number) => {
    setSplitSegments((current) =>
      current.map((item, currentIndex) =>
        currentIndex === index
          ? {
              ...item,
              audioFileId: undefined,
              audioUrl: '',
              status: 'generating',
            }
          : item,
      ),
    );
  };

  const markSegmentSuccess = (
    index: number,
    textValue: string,
    { audioFileId, retrySeed, url }: Omit<SplitGeneratedAudio, 'expiresAt'>,
  ) => {
    const expiresAt = Date.now() + SEGMENT_CACHE_MS;
    setSplitSegments((current) =>
      current.map((item, currentIndex) =>
        currentIndex === index
          ? {
              ...item,
              audioFileId,
              audioUrl: url,
              expiresAt,
              retrySeed,
              status: 'success',
            }
          : item,
      ),
    );
    setSplitGeneratedByText((current) => ({
      ...current,
      [buildSplitGeneratedByTextKey(textValue, generationContext)]: {
        audioFileId,
        expiresAt,
        retrySeed,
        url,
      },
    }));
  };

  const markSegmentIdle = (index: number) => {
    setSplitSegments((current) =>
      current.map((item, currentIndex) =>
        currentIndex === index
          ? { ...item, audioFileId: undefined, audioUrl: '', status: 'idle' }
          : item,
      ),
    );
  };

  const markSegmentFailed = (index: number) => {
    setSplitSegments((current) =>
      current.map((item, currentIndex) =>
        currentIndex === index ? { ...item, status: 'failed' } : item,
      ),
    );
  };

  const updateSegmentText = (index: number, nextText: string) => {
    const now = Date.now();
    setSplitSegments((current) =>
      current.map((item, currentIndex) => {
        if (currentIndex !== index) {
          return item;
        }

        const cached =
          splitGeneratedByText[
            buildSplitGeneratedByTextKey(nextText, generationContext)
          ];
        if (cached?.url && cached.expiresAt > now) {
          return {
            ...item,
            audioFileId: cached.audioFileId,
            audioUrl: cached.url,
            expiresAt: cached.expiresAt,
            retrySeed: cached.retrySeed,
            status: 'success',
            text: nextText,
          };
        }

        return {
          ...item,
          audioFileId: undefined,
          audioUrl: '',
          retrySeed: undefined,
          status: 'idle',
          text: nextText,
        };
      }),
    );
  };

  return {
    allSegmentsGenerated,
    isCurrentSplitInput,
    markSegmentFailed,
    markSegmentGenerating,
    markSegmentIdle,
    markSegmentSuccess,
    splitSegments,
    updateSegmentText,
  };
}
