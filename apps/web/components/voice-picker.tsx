'use client';

import {
  AudioLines,
  Check,
  ChevronsUpDown,
  Play,
  Search,
  Square,
  X,
} from 'lucide-react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useTransform,
} from 'motion/react';
import { useTranslations } from 'next-intl';
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { IconSwap } from '@/components/motion-primitives/icon-swap';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { attemptPlayback } from '@/lib/media-playback';
import { cn } from '@/lib/utils';
import { getVoiceDisplayName } from '@/lib/voice-names';
import {
  getDisplayModel,
  MODEL_COLORS,
  VOICE_GENDERS,
  VOICE_MODELS,
  type VoiceGender,
  type VoiceModel,
} from '@/lib/voices';

interface VoicePickerProps {
  className?: string;
  onValueChange?: (voiceId: string) => void;
  value?: string;
  voices?: Tables<'voices'>[];
}

function ModelDot({
  model,
  className,
}: {
  model: VoiceModel;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn('inline-block size-2 shrink-0 rounded-full', className)}
      style={{ backgroundColor: MODEL_COLORS[model] }}
    />
  );
}

function FilterChip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-medium text-xs transition-colors',
        active
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-accent-foreground',
      )}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

export function VoicePicker({
  voices = [],
  value,
  onValueChange,
  className,
}: VoicePickerProps) {
  const t = useTranslations('generate.voiceSelector');
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [modelFilter, setModelFilter] = useState<VoiceModel | null>(null);
  const [genderFilter, setGenderFilter] = useState<VoiceGender | null>(null);
  const [internalValue, setInternalValue] = useState<string | undefined>(value);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const openedWithTouch = useRef(false);
  const previewProgress = useMotionValue(0);
  // A round cap on a zero-length stroke still paints a dot.
  const previewLinecap = useTransform(previewProgress, (progress) =>
    progress > 0 ? 'round' : 'butt',
  );

  const selectedId = value ?? internalValue;
  const selected = voices.find((v) => v.id === selectedId);

  // Start / stop audio preview when playingId changes
  useEffect(() => {
    if (!playingId) return;
    previewProgress.set(0);
    const voice = voices.find((v) => v.id === playingId);
    if (!voice?.sample_url) {
      setPlayingId(null);
      return;
    }
    const audio = new Audio(voice.sample_url);
    audioRef.current = audio;
    let frameId: number;

    const updateProgress = () => {
      previewProgress.set(
        Number.isFinite(audio.duration) && audio.duration > 0
          ? Math.min(1, Math.max(0, audio.currentTime / audio.duration))
          : 0,
      );
      frameId = requestAnimationFrame(updateProgress);
    };
    const stopPreview = () => {
      if (audioRef.current === audio) setPlayingId(null);
    };

    audio.addEventListener('ended', stopPreview);
    audio.addEventListener('error', stopPreview);
    attemptPlayback(() => audio.play(), stopPreview).catch(() => undefined);
    frameId = requestAnimationFrame(updateProgress);

    return () => {
      cancelAnimationFrame(frameId);
      audio.removeEventListener('ended', stopPreview);
      audio.removeEventListener('error', stopPreview);
      audioRef.current = null;
      audio.pause();
    };
  }, [playingId, voices, previewProgress]);

  // Stop audio when popover closes; reset highlight
  useEffect(() => {
    if (!open) {
      setPlayingId(null);
      setHighlightedIndex(-1);
    }
  }, [open]);

  const handleSelect = (id: string) => {
    if (value === undefined) setInternalValue(id);
    onValueChange?.(id);
    setOpen(false);
  };

  const togglePreview = (id: string) => {
    setPlayingId((prev) => (prev === id ? null : id));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setHighlightedIndex((prev) => {
          if (filtered.length === 0) return -1;
          return prev < filtered.length - 1 ? prev + 1 : 0;
        });
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlightedIndex((prev) => {
          if (filtered.length === 0) return -1;
          return prev > 0 ? prev - 1 : filtered.length - 1;
        });
        break;
      case 'Enter':
        e.preventDefault();
        if (highlightedIndex >= 0 && filtered[highlightedIndex]) {
          handleSelect(filtered[highlightedIndex].id);
        }
        break;
      case 'Escape':
        e.preventDefault();
        setOpen(false);
        break;
      case 'Home':
        e.preventDefault();
        if (filtered.length > 0) setHighlightedIndex(0);
        break;
      case 'End':
        e.preventDefault();
        if (filtered.length > 0) setHighlightedIndex(filtered.length - 1);
        break;
      default:
        break;
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return voices.filter((v) => {
      const displayModel = getDisplayModel(v.model);
      const gender = v.type ?? '';
      if (modelFilter && displayModel !== modelFilter) return false;
      if (genderFilter && gender !== genderFilter) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        getVoiceDisplayName(v).toLowerCase().includes(q) ||
        (v.description ?? '').toLowerCase().includes(q) ||
        displayModel.toLowerCase().includes(q) ||
        gender.toLowerCase().includes(q)
      );
    });
  }, [voices, query, modelFilter, genderFilter]);

  // Reset highlight whenever the filtered list changes
  useEffect(() => {
    setHighlightedIndex(-1);
  }, []);

  // Scroll highlighted item into view
  useEffect(() => {
    if (highlightedIndex < 0 || !listRef.current) return;
    const items =
      listRef.current.querySelectorAll<HTMLElement>('[data-voice-item]');
    items[highlightedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [highlightedIndex]);

  const activeFilterCount = (modelFilter ? 1 : 0) + (genderFilter ? 1 : 0);

  const clearFilters = () => {
    setModelFilter(null);
    setGenderFilter(null);
  };

  // Only show model filter chips that are represented in the voices list
  const presentModels = useMemo(
    () =>
      VOICE_MODELS.filter((m) =>
        voices.some((v) => getDisplayModel(v.model) === m),
      ),
    [voices],
  );

  const presentGenders = useMemo(
    () => VOICE_GENDERS.filter((g) => voices.some((v) => v.type === g)),
    [voices],
  );

  const selectedModel = selected ? getDisplayModel(selected.model) : null;

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <Button
          aria-expanded={open}
          aria-label={t('selectVoicePlaceholder')}
          className={cn(
            'h-auto min-h-12 w-full justify-between whitespace-normal px-3 py-2 text-left',
            className,
          )}
          onClick={(event) => {
            // Keyboard activation dispatches a click with detail zero.
            if (event.detail === 0) openedWithTouch.current = false;
          }}
          onPointerDown={(event) => {
            openedWithTouch.current = event.pointerType === 'touch';
          }}
          role="combobox"
          variant="outline"
        >
          {selected ? (
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
                <AudioLines className="size-4 text-muted-foreground" />
              </span>
              <span className="flex min-w-0 flex-col items-start">
                <span className="min-w-0 max-w-full break-words font-medium text-sm leading-tight">
                  {getVoiceDisplayName(selected)}
                </span>
                <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
                  {selectedModel && <ModelDot model={selectedModel} />}
                  <span className="min-w-0 max-w-full break-words">
                    {selectedModel} &middot; {selected.description ?? ''}
                  </span>
                </span>
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground">
              {t('selectVoicePlaceholder')}
            </span>
          )}
          <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex max-h-(--radix-popover-content-available-height) w-[max(20rem,var(--radix-popover-trigger-width))] max-w-(--radix-popover-content-available-width) flex-col overflow-y-auto p-0"
        collisionPadding={8}
        onOpenAutoFocus={(event) => {
          if (!openedWithTouch.current) return;
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus({ preventScroll: true });
          }
        }}
      >
        {/* Search */}
        <div className="shrink-0 border-b p-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-activedescendant={
                highlightedIndex >= 0 && filtered[highlightedIndex]
                  ? `voice-item-${filtered[highlightedIndex].id}`
                  : undefined
              }
              aria-autocomplete="list"
              aria-controls="voice-picker-listbox"
              className="pl-8"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={t('searchPlaceholder')}
              role="combobox"
              value={query}
            />
          </div>
        </div>

        {/* Filters */}
        {(presentModels.length > 0 || presentGenders.length > 0) && (
          <div className="min-h-0 space-y-2 overflow-y-auto border-b p-2">
            {presentModels.length > 0 && (
              <>
                <div className="flex items-center justify-between">
                  <span className="font-medium text-muted-foreground text-xs">
                    {t('filterModelLabel')}
                  </span>
                  {activeFilterCount > 0 && (
                    <button
                      className="inline-flex items-center gap-1 text-muted-foreground text-xs hover:text-foreground"
                      onClick={clearFilters}
                      type="button"
                    >
                      <X className="size-3" />
                      {t('clearFilters')}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {presentModels.map((model) => (
                    <FilterChip
                      active={modelFilter === model}
                      key={model}
                      onClick={() =>
                        setModelFilter((prev) =>
                          prev === model ? null : model,
                        )
                      }
                    >
                      <ModelDot model={model} />
                      {model}
                    </FilterChip>
                  ))}
                </div>
              </>
            )}
            {presentGenders.length > 0 && (
              <>
                <span className="font-medium text-muted-foreground text-xs">
                  {t('filterGenderLabel')}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {presentGenders.map((gender) => (
                    <FilterChip
                      active={genderFilter === gender}
                      key={gender}
                      onClick={() =>
                        setGenderFilter((prev) =>
                          prev === gender ? null : gender,
                        )
                      }
                    >
                      {gender}
                    </FilterChip>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Results */}
        <ScrollArea className="h-64 min-h-16 sm:h-72">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1 px-4 py-10 text-center">
              <Search className="size-5 text-muted-foreground" />
              <p className="font-medium text-sm">{t('noVoicesFound')}</p>
              <p className="text-muted-foreground text-xs">
                {t('noVoicesFoundHint')}
              </p>
            </div>
          ) : (
            <div
              aria-label={t('voiceListLabel')}
              className="p-1"
              id="voice-picker-listbox"
              ref={listRef}
              role="listbox"
            >
              {filtered.map((voice, index) => {
                const isSelected = voice.id === selectedId;
                const isPlaying = voice.id === playingId;
                const isHighlighted = index === highlightedIndex;
                const displayModel = getDisplayModel(voice.model);
                const hasSample = Boolean(voice.sample_url);
                return (
                  <div
                    aria-selected={isSelected}
                    className={cn(
                      'group flex w-full items-center gap-2.5 rounded-md px-2 py-2 transition-colors',
                      isSelected || isHighlighted
                        ? 'bg-accent'
                        : 'hover:bg-accent',
                    )}
                    data-voice-item
                    id={`voice-item-${voice.id}`}
                    key={voice.id}
                    role="option"
                    tabIndex={-1}
                  >
                    {hasSample ? (
                      <button
                        aria-label={
                          isPlaying
                            ? t('stopPreview', {
                                name: getVoiceDisplayName(voice),
                              })
                            : t('previewVoice', {
                                name: getVoiceDisplayName(voice),
                              })
                        }
                        className="hit-area-1.5 relative flex size-8 shrink-0 items-center justify-center rounded-full bg-background text-foreground transition-[scale] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:active:scale-[0.96] motion-reduce:transition-none"
                        onClick={() => togglePreview(voice.id)}
                        type="button"
                      >
                        <svg
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 size-full -rotate-90"
                          fill="none"
                          viewBox="0 0 32 32"
                        >
                          <circle
                            className="text-border"
                            cx="16"
                            cy="16"
                            r="14.5"
                            stroke="currentColor"
                          />
                          <AnimatePresence>
                            {isPlaying && (
                              <motion.circle
                                animate={{ opacity: 1 }}
                                cx="16"
                                cy="16"
                                exit={{ opacity: 0 }}
                                key="progress"
                                r="14.5"
                                stroke="currentColor"
                                strokeLinecap={previewLinecap}
                                strokeWidth="2"
                                style={{ pathLength: previewProgress }}
                                transition={{ duration: 0.3 }}
                              />
                            )}
                          </AnimatePresence>
                        </svg>
                        <IconSwap swapKey={isPlaying ? 'stop' : 'play'}>
                          {isPlaying ? (
                            <Square className="size-3.5 fill-current" />
                          ) : (
                            <Play className="size-3.5 translate-x-px fill-current" />
                          )}
                        </IconSwap>
                      </button>
                    ) : (
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-transparent" />
                    )}

                    <button
                      className="flex min-w-0 flex-1 items-center text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => handleSelect(voice.id)}
                      type="button"
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex flex-wrap items-baseline gap-x-2">
                          <span className="min-w-0 max-w-full break-words font-medium text-sm">
                            {getVoiceDisplayName(voice)}
                          </span>
                          {voice.description && (
                            <span className="min-w-0 max-w-full break-words text-muted-foreground text-xs">
                              {voice.description}
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-muted-foreground text-xs">
                          <ModelDot model={displayModel} />
                          {displayModel}
                          {voice.type && (
                            <>
                              <span className="text-border">|</span>
                              {voice.type}
                            </>
                          )}
                        </span>
                      </span>

                      <Check
                        aria-hidden
                        className={cn(
                          'size-4 shrink-0 text-primary transition-opacity',
                          isSelected ? 'opacity-100' : 'opacity-0',
                        )}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </ScrollArea>

        {/* Footer count */}
        <div className="flex items-center justify-between border-t px-3 py-2 text-muted-foreground text-xs">
          <span>
            {t('footerCount', {
              filtered: filtered.length,
              total: voices.length,
            })}
          </span>
        </div>
      </PopoverContent>
    </Popover>
  );
}
