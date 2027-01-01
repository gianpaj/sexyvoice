'use client';

import { useCompletion } from '@ai-sdk/react';
import { useQueryClient } from '@tanstack/react-query';
import { CircleStop, Download, Loader2, RotateCcw } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useFFmpegJoiner } from '@/app/[lang]/tools/audio-joiner/hooks/use-ffmpeg-joiner';
import { useAudio } from '@/components/audio-provider';
import { AudioVoteButtons } from '@/components/audio-vote-buttons';
import { toast } from '@/components/services/toast';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  DEFAULT_GENERATION_SETTINGS,
  type GenerationSettings,
} from '@/hooks/use-generation-settings';
import { getCharactersLimit, getGeminiStyleCharacterLimit } from '@/lib/ai';
import { invalidateCredits } from '@/lib/credits-query';
import { downloadUrl } from '@/lib/download';
import { APIError } from '@/lib/error-ts';
import { resolveErrorMessage } from '@/lib/errors/resolve-error-message';
import { resizeTextarea } from '@/lib/react-textarea-autosize';
import { cn, getTtsProvider } from '@/lib/utils';
import { getVoiceDisplayName } from '@/lib/voice-names';
import { AudioFeedback } from './audio-feedback';
import { useGenerationProgressToast } from './audio-generator/hooks/use-generation-progress-toast';
import { useSplitSegments } from './audio-generator/hooks/use-split-segments';
import { SplitSegmentsPanel } from './audio-generator/split-segments-panel';
import {
  generateRetrySeed,
  SPLIT_SEGMENT_MAX_COUNT,
  splitLongTextIntoSegments,
} from './audio-generator/split-segments-utils';
import {
  type AudioPlayerControls,
  AudioPlayerWithContext,
} from './audio-player-with-context';
import { GenerateButton } from './generate-button';
import { type ExampleChoice, TtsExamples, trackExample } from './tts-examples';

const NonGrokPromptEditor = dynamic(
  () => import('./non-grok-editor').then((mod) => mod.NonGrokPromptEditor),
  { ssr: false },
);

import { GrokTTSEditor } from './grok-tts-editor';
import { Alert, AlertDescription } from './ui/alert';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from './ui/tooltip';

interface CreditEstimatorProps {
  buttonLabel: string;
  estimatedCredits: number | null;
  isEstimating: boolean;
  isGenerating: boolean;
  onEstimateCredits: () => void;
  text: string;
  textIsOverLimit: boolean;
}

function CreditEstimator({
  buttonLabel,
  estimatedCredits,
  isEstimating,
  isGenerating,
  onEstimateCredits,
  text,
  textIsOverLimit,
}: CreditEstimatorProps) {
  return (
    <div className="border-input flex items-center justify-between rounded-lg border border-dashed p-3 sm:p-2">
      <Button
        className="h-8 text-xs"
        disabled={
          !text.trim() || isEstimating || isGenerating || textIsOverLimit
        }
        onClick={onEstimateCredits}
        size="sm"
        variant="secondary"
      >
        {isEstimating ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          buttonLabel
        )}
      </Button>
      {estimatedCredits !== null && (
        <div className="text-muted-foreground text-xs">
          ~{estimatedCredits.toString()}
        </div>
      )}
    </div>
  );
}

interface GenerateVoiceResult {
  audioFileId?: string;
  cached?: boolean;
  expiresAt: number;
  url: string;
}

interface AudioGeneratorProps {
  hasEnoughCredits: boolean;
  isPaidUser: boolean;
  selectedStyle?: string;
  selectedVoice?: Tables<'voices'>;
  settings?: GenerationSettings;
}

type ErrorCodesTranslator = ReturnType<typeof useTranslations<'errorCodes'>>;
type GenerateTranslator = ReturnType<typeof useTranslations<'generate'>>;

function resolveGenerateVoiceErrorMessage(
  t: GenerateTranslator,
  translateErrorCode: ErrorCodesTranslator,
  data: {
    details?: unknown;
    error?: string;
    errorCode?: string;
    serverMessage?: string;
  },
): string {
  const serverFallback = data.error || data.serverMessage || t('error');
  if (data.errorCode === 'PROVIDER_UNAVAILABLE') {
    return resolveErrorMessage(
      translateErrorCode,
      data.errorCode,
      data.details,
      serverFallback,
    );
  }

  if (data.errorCode) {
    const messageKey = data.errorCode as Parameters<typeof t>[0];
    if (t.has(messageKey)) {
      return t(messageKey);
    }
  }

  return serverFallback;
}

function handleGenerateVoiceError(t: GenerateTranslator, error: unknown) {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return;
  }

  if (error instanceof APIError) {
    toast.error(error.message || t('error'));
    return;
  }

  toast.error(t('error'));
}

export function AudioGenerator({
  hasEnoughCredits,
  isPaidUser,
  selectedStyle,
  selectedVoice,
  settings = DEFAULT_GENERATION_SETTINGS,
}: AudioGeneratorProps) {
  const queryClient = useQueryClient();
  const t = useTranslations('generate');
  const translateErrorCode = useTranslations('errorCodes');
  const [text, setText] = useState('');
  const [textImproved, setTextImproved] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [audioResult, setAudioResult] = useState<GenerateVoiceResult>();
  const audioURL = audioResult?.url;
  const [isEnhancingText, setIsEnhancingText] = useState(false);
  const [isEstimating, setIsEstimating] = useState(false);
  const [estimatedCredits, setEstimatedCredits] = useState<number | null>(null);
  const [splitTextAudios, setSplitTextAudios] = useState(false);
  const [isDownloadingAllSegments, setIsDownloadingAllSegments] =
    useState(false);
  const [playerControls, setPlayerControls] =
    useState<AudioPlayerControls | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [selectedGrokLanguage, setSelectedGrokLanguage] = useState('auto');

  const editorContainer = useRef<HTMLDivElement>(null);
  const example = useRef<ExampleChoice | null>(null);
  const textRevisionRef = useRef(0);

  const handleTextChange = (value: string) => {
    textRevisionRef.current += 1;
    setText(value);
    setEstimatedCredits(null);
    if (!value.trim()) setTextImproved(false);
  };

  const handleEditorChange = (value: string) => {
    if (example.current && value !== text) {
      if (value.trim()) trackExample('edited', example.current);
      example.current = null;
    }
    handleTextChange(value);
  };

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortController = useRef<AbortController | null>(null);
  const retryAbortController = useRef<AbortController | null>(null);

  const audio = useAudio();
  const {
    join: joinSegments,
    isProcessing: isJoiningSegments,
    isLoading: isJoinerLoading,
  } = useFFmpegJoiner();

  const provider = getTtsProvider(selectedVoice?.model);
  const isGeminiVoice = provider === 'gemini';
  const isGrokVoice = provider === 'grok';
  const showEnhanceButton = provider === 'replicate' || isGeminiVoice;
  const canEstimateCredits = isGeminiVoice || isGrokVoice;

  const styleText = isGeminiVoice ? (selectedStyle ?? '') : '';
  const charactersLimit = getCharactersLimit(
    selectedVoice?.model || '',
    isPaidUser,
  );
  const splitSegmentTexts = useMemo(
    () =>
      splitLongTextIntoSegments(text, {
        preserveGrokWrappingTags: isGrokVoice,
      }),
    [text, isGrokVoice],
  );
  const splitGenerationContext = useMemo(
    () =>
      JSON.stringify({
        language: isGrokVoice ? selectedGrokLanguage : '',
        seed: isGeminiVoice ? (settings.seed ?? undefined) : undefined,
        speed: isGrokVoice ? (settings.speed ?? undefined) : undefined,
        temperature: isGeminiVoice
          ? (settings.temperature ?? undefined)
          : undefined,
        styleVariant: isGeminiVoice ? selectedStyle : '',
      }),
    [
      isGeminiVoice,
      isGrokVoice,
      selectedGrokLanguage,
      selectedStyle,
      settings.seed,
      settings.speed,
      settings.temperature,
    ],
  );
  const previewSplitSegmentTexts = useMemo(
    () => splitSegmentTexts.slice(0, SPLIT_SEGMENT_MAX_COUNT),
    [splitSegmentTexts],
  );
  const shouldDisableCharactersLimit = isPaidUser && splitTextAudios;
  const shouldUseSplitMode =
    shouldDisableCharactersLimit && splitSegmentTexts.length > 1;
  const styleCharacterLimit = getGeminiStyleCharacterLimit(isPaidUser);
  const styleIsOverLimit =
    isGeminiVoice && styleText.length > styleCharacterLimit;
  const textIsOverLimit =
    !shouldDisableCharactersLimit && text.length > charactersLimit;
  const inputIsOverLimit = textIsOverLimit || styleIsOverLimit;
  const {
    splitSegments,
    allSegmentsGenerated,
    isCurrentSplitInput,
    markSegmentGenerating,
    markSegmentIdle,
    markSegmentSuccess,
    markSegmentFailed,
    updateSegmentText,
  } = useSplitSegments({
    generationContext: splitGenerationContext,
    selectedVoiceName: selectedVoice?.name,
    shouldUseSplitMode,
    splitSegmentTexts: previewSplitSegmentTexts,
    text,
  });
  const { showGenerationProgressToast, dismissGenerationProgressToast } =
    useGenerationProgressToast(
      selectedVoice ? getVoiceDisplayName(selectedVoice) : undefined,
    );

  let textareaRightPadding = 'pr-16';

  if (isGeminiVoice) {
    textareaRightPadding = 'pr-10';
  } else if (showEnhanceButton) {
    textareaRightPadding = 'pr-20';
  }

  const requestGenerateVoiceJson = useCallback(
    async (
      segmentText: string,
      signal: AbortSignal,
      seed?: number,
      split = false,
    ): Promise<GenerateVoiceResult> => {
      if (!selectedVoice) {
        throw new APIError(t('error'), new Response(null, { status: 400 }));
      }

      // An explicit seed argument (e.g. a segment retry re-roll) wins; otherwise
      // fall back to the user's pinned seed — but only for Gemini, which is the
      // only provider that uses it. Sending it on Grok/Replicate would do
      // nothing but fragment their cache and force needless regenerations.
      const effectiveSeed =
        seed ?? (isGeminiVoice ? (settings.seed ?? undefined) : undefined);

      const response = await fetch('/api/generate-voice', {
        body: JSON.stringify({
          language: isGrokVoice ? selectedGrokLanguage : undefined,
          styleVariant: isGeminiVoice ? selectedStyle : '',
          text: segmentText,
          textImproved,
          voiceId: selectedVoice.id,
          ...(effectiveSeed === undefined ? {} : { seed: effectiveSeed }),
          ...(isGeminiVoice && settings.temperature !== null
            ? { temperature: settings.temperature }
            : {}),
          ...(isGrokVoice && settings.speed !== null
            ? { speed: settings.speed }
            : {}),
          split,
        }),
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
        signal,
      });

      const data = await response.json();
      if (!response.ok) {
        throw new APIError(
          resolveGenerateVoiceErrorMessage(t, translateErrorCode, data),
          response,
        );
      }

      return data as GenerateVoiceResult;
    },
    [
      t,
      translateErrorCode,
      textImproved,
      isGeminiVoice,
      isGrokVoice,
      selectedGrokLanguage,
      selectedStyle,
      selectedVoice,
      settings.seed,
      settings.speed,
      settings.temperature,
    ],
  );

  const requestGenerateVoice = useCallback(
    async (
      segmentText: string,
      signal: AbortSignal,
      seed?: number,
      split = false,
    ): Promise<GenerateVoiceResult> => {
      let cached = false;
      try {
        const result = await requestGenerateVoiceJson(
          segmentText,
          signal,
          seed,
          split,
        );
        cached = result.cached === true;
        return result;
      } finally {
        // An aborted fetch cannot confirm settlement. Refreshing can race a refund;
        // skipping it can miss a late charge. See ARCHITECTURE.md#credit-balance-sync.
        if (!(cached || signal.aborted)) {
          invalidateCredits(queryClient).catch(() => undefined);
        }
      }
    },
    [queryClient, requestGenerateVoiceJson],
  );

  const generateSingleAudio = useCallback(async () => {
    if (!selectedVoice) return;

    abortController.current = new AbortController();
    const result = await requestGenerateVoice(
      text,
      abortController.current.signal,
    );
    setAudioResult(result);
    toast.success(t('success'));
  }, [requestGenerateVoice, selectedVoice, text, t]);

  const generateSplitAudios = useCallback(async () => {
    if (!(selectedVoice && splitSegments.length > 0)) return;

    const currentSegmentTexts = splitSegments.map((segment) =>
      segment.text.trim(),
    );
    if (currentSegmentTexts.some((segmentText) => !segmentText)) {
      toast.error(t('split.segmentCannotBeEmpty'));
      return;
    }

    abortController.current = new AbortController();
    setAudioResult(undefined);
    let encounteredFailure = false;

    // Only surface the progress toast when more than one segment will actually
    // be generated. Segments that already succeeded are skipped below, so a
    // retry-via-generate run that resolves to a single pending segment must
    // not show the progress modal.
    const pendingSegmentCount = currentSegmentTexts.reduce(
      (count, _segmentText, segmentIndex) => {
        const existing = splitSegments[segmentIndex];
        const willSkip = existing?.status === 'success' && !!existing.audioUrl;
        return willSkip ? count : count + 1;
      },
      0,
    );
    const showProgress = pendingSegmentCount > 1;
    let pendingProgressIndex = 0;

    for (let index = 0; index < currentSegmentTexts.length; index++) {
      const existing = splitSegments[index];
      if (existing?.status === 'success' && existing.audioUrl) {
        continue;
      }
      pendingProgressIndex += 1;

      markSegmentGenerating(index);
      const isLastPendingSegment = pendingProgressIndex === pendingSegmentCount;
      if (showProgress) {
        showGenerationProgressToast(pendingProgressIndex, pendingSegmentCount);
      }

      try {
        const result = await requestGenerateVoice(
          currentSegmentTexts[index],
          abortController.current.signal,
          existing.retrySeed,
          true,
        );
        if (!isCurrentSplitInput()) return;

        markSegmentSuccess(index, currentSegmentTexts[index], {
          ...result,
          retrySeed: existing.retrySeed,
        });
        if (isLastPendingSegment && showProgress) {
          showGenerationProgressToast(
            pendingProgressIndex,
            pendingSegmentCount,
            true,
          );
        }
      } catch (error) {
        if (!isCurrentSplitInput()) return;

        if (error instanceof DOMException && error.name === 'AbortError') {
          markSegmentIdle(index);
          throw error;
        }

        markSegmentFailed(index);

        if (error instanceof APIError) {
          toast.error(error.message || t('error'));
        } else {
          toast.error(
            t('split.segmentFailed').replace('__INDEX__', String(index + 1)),
          );
        }

        encounteredFailure = true;
        break;
      }
    }

    if (!encounteredFailure) {
      toast.success(t('success'));
    }
  }, [
    isCurrentSplitInput,
    markSegmentFailed,
    markSegmentGenerating,
    markSegmentIdle,
    markSegmentSuccess,
    requestGenerateVoice,
    selectedVoice,
    showGenerationProgressToast,
    splitSegments,
    t,
  ]);

  const handleGenerate = useCallback(async () => {
    if (!selectedVoice) return;

    if (
      shouldUseSplitMode &&
      splitSegmentTexts.length > SPLIT_SEGMENT_MAX_COUNT
    ) {
      toast.error(
        t('split.tooManySegments').replace(
          '__COUNT__',
          String(SPLIT_SEGMENT_MAX_COUNT),
        ),
      );
      return;
    }

    setIsGenerating(true);
    // Clear the previous result before a new generation.
    setAudioResult(undefined);
    try {
      if (shouldUseSplitMode) {
        await generateSplitAudios();
        return;
      }

      await generateSingleAudio();
    } catch (error) {
      handleGenerateVoiceError(t, error);
    } finally {
      dismissGenerationProgressToast();
      setIsGenerating(false);
    }
  }, [
    dismissGenerationProgressToast,
    generateSingleAudio,
    generateSplitAudios,
    selectedVoice,
    shouldUseSplitMode,
    splitSegmentTexts.length,
    t,
  ]);

  const handleCancel = useCallback(() => {
    setIsGenerating(false);
    abortController.current?.abort();
    retryAbortController.current?.abort();
  }, []);

  const handleRetrySegment = useCallback(
    async (segmentIndex: number) => {
      const segment = splitSegments[segmentIndex];
      if (!segment || isGenerating || !selectedVoice) {
        return;
      }

      const seed = generateRetrySeed();
      retryAbortController.current = new AbortController();

      setIsGenerating(true);
      markSegmentGenerating(segmentIndex);
      showGenerationProgressToast(segmentIndex + 1, splitSegments.length);

      try {
        const result = await requestGenerateVoice(
          segment.text,
          retryAbortController.current.signal,
          seed,
          true,
        );
        if (!isCurrentSplitInput()) return;

        markSegmentSuccess(segmentIndex, segment.text, {
          ...result,
          retrySeed: seed,
        });
        showGenerationProgressToast(
          segmentIndex + 1,
          splitSegments.length,
          true,
        );
        toast.success(
          t('split.segmentGenerated').replace(
            '__INDEX__',
            String(segmentIndex + 1),
          ),
        );
      } catch (error) {
        if (!isCurrentSplitInput()) return;

        if (error instanceof DOMException && error.name === 'AbortError') {
          markSegmentIdle(segmentIndex);
          return;
        }

        markSegmentFailed(segmentIndex);
        if (error instanceof APIError) {
          toast.error(error.message || t('error'));
        } else {
          toast.error(
            t('split.segmentRetryFailed').replace(
              '__INDEX__',
              String(segmentIndex + 1),
            ),
          );
        }
      } finally {
        setIsGenerating(false);
        dismissGenerationProgressToast();
      }
    },
    [
      dismissGenerationProgressToast,
      isCurrentSplitInput,
      isGenerating,
      markSegmentFailed,
      markSegmentGenerating,
      markSegmentIdle,
      markSegmentSuccess,
      requestGenerateVoice,
      selectedVoice,
      showGenerationProgressToast,
      splitSegments,
      t,
    ],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();

        if (
          !isGenerating &&
          text.trim() &&
          selectedVoice &&
          hasEnoughCredits &&
          !inputIsOverLimit
        ) {
          handleGenerate().catch((error) => {
            console.error('Keyboard shortcut generation failed:', error);
          });
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    handleGenerate,
    hasEnoughCredits,
    isGenerating,
    selectedVoice,
    text,
    inputIsOverLimit,
  ]);

  const resetPlayer = () => {
    if (playerControls) {
      playerControls.reset();
      return;
    }

    if (audio) {
      audio.reset();
    }
  };

  const downloadSegmentAudio = async (segmentUrl: string) => {
    try {
      await downloadUrl(segmentUrl, document.createElement('a'));
    } catch {
      toast.error(t('error'));
    }
  };

  const downloadAudio = async () => {
    if (!audioURL) return;

    try {
      await downloadUrl(audioURL, document.createElement('a'));
    } catch {
      toast.error(t('error'));
    }
  };

  const getAudioDurationSeconds = (file: File) =>
    new Promise<number>((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const element = new Audio(objectUrl);

      const cleanup = () => {
        URL.revokeObjectURL(objectUrl);
        element.removeEventListener('loadedmetadata', onLoadedMetadata);
        element.removeEventListener('error', onError);
      };

      const onLoadedMetadata = () => {
        const duration = element.duration;
        if (!Number.isFinite(duration) || duration <= 0) {
          cleanup();
          reject(new Error('Unable to read segment duration'));
          return;
        }
        cleanup();
        resolve(duration);
      };

      const onError = () => {
        cleanup();
        reject(new Error('Unable to read segment duration'));
      };

      element.addEventListener('loadedmetadata', onLoadedMetadata);
      element.addEventListener('error', onError);
      element.load();
    });

  const handleDownloadAllSegments = async () => {
    if (!allSegmentsGenerated || isDownloadingAllSegments) {
      return;
    }

    setIsDownloadingAllSegments(true);
    try {
      const segmentInputs: Array<{
        file: File;
        startSec: number;
        endSec: number;
      }> = [];

      for (let index = 0; index < splitSegments.length; index++) {
        const currentSegment = splitSegments[index];

        if (!currentSegment.audioUrl) {
          throw new Error('Missing segment URL');
        }

        const response = await fetch(currentSegment.audioUrl);
        if (!response.ok) {
          throw new Error('Could not fetch generated segment');
        }

        const blob = await response.blob();
        const mimeType = blob.type || 'audio/wav';
        const extension = mimeType.includes('mpeg') ? 'mp3' : 'wav';
        const file = new File([blob], `segment-${index + 1}.${extension}`, {
          type: mimeType,
        });
        const durationSec = await getAudioDurationSeconds(file);

        segmentInputs.push({
          endSec: durationSec,
          file,
          startSec: 0,
        });
      }

      const outputFormat = isGrokVoice ? 'mp3' : 'wav';
      const outputBlob = await joinSegments(segmentInputs, outputFormat);
      const outputUrl = URL.createObjectURL(outputBlob);
      const anchor = document.createElement('a');
      anchor.href = outputUrl;
      anchor.download = `generated-audio.${outputFormat}`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(outputUrl), 5000);
    } catch (error) {
      console.error('Failed to download all segments:', error);
      toast.error(t('split.downloadAllFailed'));
    } finally {
      setIsDownloadingAllSegments(false);
    }
  };

  const { complete } = useCompletion({
    api: '/api/generate-text',
    streamProtocol: 'text',
  });

  const handleEnhanceText = async () => {
    if (!(text.trim() && selectedVoice)) return;

    const originalText = text;
    const originalTextImproved = textImproved;
    const originalTextRevision = textRevisionRef.current;
    setIsEnhancingText(true);

    try {
      const enhancedText = await complete(originalText, {
        body: {
          selectedVoiceLanguage: selectedVoice.language,
          ttsProvider: provider,
          voiceModel: selectedVoice.model,
        },
      });

      if (enhancedText && textRevisionRef.current === originalTextRevision) {
        handleTextChange(enhancedText);
        setTextImproved(true);
        toast('Text enhanced with emotion tags!', {
          action: {
            label: 'Undo',
            onClick: () => {
              handleTextChange(originalText);
              setTextImproved(originalTextImproved);
            },
          },
        });
      }
    } catch (error) {
      console.error('Error enhancing text:', error);
      toast.error('Failed to enhance text');
    } finally {
      setIsEnhancingText(false);
    }
  };

  const handleControlsReady = useCallback((controls: AudioPlayerControls) => {
    setPlayerControls(controls);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset estimate when voice changes
  useEffect(() => {
    setEstimatedCredits(null);
  }, [selectedVoice]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: textarea should resize when text or fullscreen changes
  useEffect(() => {
    if (textareaRef.current && !isFullscreen) {
      resizeTextarea(textareaRef.current, 6);
    }
  }, [text, isFullscreen]);

  const requestEstimateCredits = useCallback(
    async (textToEstimate: string) => {
      if (!(selectedVoice && canEstimateCredits)) {
        throw new APIError(
          t('errorEstimating'),
          new Response(null, { status: 400 }),
        );
      }

      const response = await fetch('/api/estimate-credits', {
        body: JSON.stringify({
          styleVariant: isGeminiVoice ? selectedStyle : '',
          text: textToEstimate,
          voiceId: selectedVoice.id,
        }),
        headers: {
          'Content-Type': 'application/json',
        },
        method: 'POST',
      });

      const data = await response.json();

      if (!response.ok) {
        throw new APIError(data.error || t('error'), response);
      }

      const value = Number(data.estimatedCredits);
      if (!Number.isFinite(value)) {
        throw new APIError(t('errorEstimating'), response);
      }

      return value;
    },
    [canEstimateCredits, isGeminiVoice, selectedStyle, selectedVoice, t],
  );

  const handleEstimateCredits = async () => {
    if (!(selectedVoice && canEstimateCredits && text.trim())) return;

    setIsEstimating(true);
    try {
      if (shouldUseSplitMode) {
        const creditPromises = splitSegments.map((segment) =>
          requestEstimateCredits(segment.text),
        );
        const creditsPerSegment = await Promise.all(creditPromises);
        const totalEstimatedCredits = creditsPerSegment.reduce(
          (total, credits) => total + credits,
          0,
        );
        setEstimatedCredits(totalEstimatedCredits);
      } else {
        const nextEstimatedCredits = await requestEstimateCredits(text);
        setEstimatedCredits(nextEstimatedCredits);
      }
    } catch (error) {
      if (error instanceof APIError) {
        toast.error(error.message || t('error'));
      } else {
        toast.error(t('errorEstimating'));
      }
    } finally {
      setIsEstimating(false);
    }
  };

  return (
    <Card data-testid="audio-generator-card">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2" ref={editorContainer}>
          {isGrokVoice ? (
            <GrokTTSEditor
              charactersLimit={charactersLimit}
              enforceCharactersLimit={!shouldDisableCharactersLimit}
              isPaidUser={isPaidUser}
              onChange={handleEditorChange}
              placeholder={t('textAreaPlaceholder')}
              selectedGrokLanguage={selectedGrokLanguage}
              setSelectedGrokLanguage={setSelectedGrokLanguage}
              value={text}
            />
          ) : (
            <NonGrokPromptEditor
              characterCountText={
                shouldUseSplitMode
                  ? `${text.length} chars -> ${splitSegmentTexts.length} segments`
                  : undefined
              }
              charactersLimit={charactersLimit}
              isEnhancingText={isEnhancingText}
              isFullscreen={isFullscreen}
              isGenerating={isGenerating}
              isPaidUser={isPaidUser}
              onEnhanceText={handleEnhanceText}
              onTextChange={handleEditorChange}
              onToggleFullscreen={() => setIsFullscreen(!isFullscreen)}
              showEnhanceButton={showEnhanceButton}
              text={text}
              textareaMaxLength={
                shouldDisableCharactersLimit ? null : undefined
              }
              textareaRef={textareaRef}
              textareaRightPadding={textareaRightPadding}
              textIsOverLimit={textIsOverLimit}
            />
          )}
          {!(text || isFullscreen) && (
            <TtsExamples
              onPick={(choice, keyboard) => {
                handleTextChange(choice.text);
                example.current = choice;
                if (keyboard)
                  editorContainer.current
                    ?.querySelector<HTMLElement>('textarea, [role="textbox"]')
                    ?.focus();
              }}
            />
          )}

          <TooltipProvider>
            <Tooltip delayDuration={100}>
              <TooltipTrigger asChild>
                <div className="border-input flex items-center justify-between rounded-lg border border-dashed px-3 py-2">
                  <Label
                    className={cn('text-sm', {
                      'cursor-not-allowed': !isPaidUser,
                    })}
                    htmlFor="split-text-audios"
                  >
                    {t('split.splitToggleLabel')}
                  </Label>
                  <Checkbox
                    checked={splitTextAudios}
                    disabled={!isPaidUser}
                    id="split-text-audios"
                    onCheckedChange={(checked) =>
                      setSplitTextAudios(Boolean(checked))
                    }
                  />
                </div>
              </TooltipTrigger>
              {!isPaidUser && (
                <TooltipContent>
                  <p>{t('split.splitToggleDisabled')}</p>
                </TooltipContent>
              )}
            </Tooltip>
          </TooltipProvider>

          {canEstimateCredits && (
            <CreditEstimator
              buttonLabel={t('estimateCreditsButton')}
              estimatedCredits={estimatedCredits}
              isEstimating={isEstimating}
              isGenerating={isGenerating}
              onEstimateCredits={handleEstimateCredits}
              text={text}
              textIsOverLimit={inputIsOverLimit}
            />
          )}
        </div>

        <div
          className={cn(
            'grid grid-cols-1 justify-start gap-3 sm:grid-cols-[1fr_2fr]',
            hasEnoughCredits ? '' : 'flex flex-col items-start',
          )}
        >
          {!hasEnoughCredits && (
            <Alert className="w-fit" variant="destructive">
              <AlertDescription>{t('notEnoughCredits')}</AlertDescription>
            </Alert>
          )}
          <div className="flex grow-0 gap-2">
            <GenerateButton
              className="h-10 w-full sm:w-fit"
              ctaText={
                shouldUseSplitMode ? t('ctaButtonPlural') : t('ctaButton')
              }
              data-testid="generate-button"
              disabled={
                isGenerating ||
                !text.trim() ||
                !selectedVoice ||
                !hasEnoughCredits ||
                inputIsOverLimit
              }
              generatingText={`${t('generating')}...`}
              isGenerating={isGenerating}
              onClick={handleGenerate}
              size="lg"
            />
            {isGenerating && (
              <Button
                aria-label={t('cancel')}
                className="cursor-pointer border-none p-0 text-gray-300 hover:bg-transparent hover:text-white"
                icon={() => <CircleStop className="size-8!" name="cancel" />}
                iconPlacement="right"
                onClick={handleCancel}
                size="icon"
                title={t('cancel')}
                variant="outline"
              />
            )}
          </div>

          <div className="flex flex-wrap items-start justify-start gap-2 sm:w-full">
            {!shouldUseSplitMode && audioURL && (
              <>
                <AudioPlayerWithContext
                  autoPlay
                  className="rounded-md"
                  onControlsReady={handleControlsReady}
                  playAudioTitle={t('playAudio')}
                  progressColor="#8b5cf6"
                  showWaveform
                  url={audioURL}
                  waveColor="#888888"
                  waveformClassName="w-48"
                />
                <Button
                  onClick={resetPlayer}
                  size="icon"
                  title={t('resetPlayer')}
                  variant="secondary"
                >
                  <RotateCcw className="size-6" />
                </Button>
                <Button
                  onClick={downloadAudio}
                  size="icon"
                  title={t('downloadAudio')}
                  variant="secondary"
                >
                  <Download className="size-6" />
                </Button>
                <AudioVoteButtons audioUrl={audioURL} key={audioURL} />
              </>
            )}
            {!shouldUseSplitMode && audioResult?.audioFileId && (
              <AudioFeedback
                audioFileId={audioResult.audioFileId}
                key={audioResult.audioFileId}
              />
            )}
          </div>
        </div>
        {shouldUseSplitMode && (
          <SplitSegmentsPanel
            allSegmentsGenerated={allSegmentsGenerated}
            isDownloadingAllSegments={isDownloadingAllSegments}
            isGenerating={isGenerating}
            isJoinerLoading={isJoinerLoading}
            isJoiningSegments={isJoiningSegments}
            onDownloadAllSegments={handleDownloadAllSegments}
            onDownloadSegment={downloadSegmentAudio}
            onRetrySegment={handleRetrySegment}
            onSegmentTextChange={updateSegmentText}
            segments={splitSegments}
          />
        )}
      </CardContent>
    </Card>
  );
}
