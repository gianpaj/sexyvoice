'use client';

import { type MotionValue, useMotionValue } from 'motion/react';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

import { trackPlaybackProgress } from '@/lib/media-playback';

interface SamplePlayer {
  /** Key of the sample that is playing, or null. */
  playingKey: string | null;
  /** The active sample's playback position on a 0 to 1 scale. */
  progress: MotionValue<number>;
  stop: () => void;
  /** Plays `url` under `key`, or stops it if `key` is already playing. */
  toggle: (key: string, url: string | null | undefined) => void;
}

const SamplePlayerContext = createContext<SamplePlayer | undefined>(undefined);

/**
 * One audio element for every voice sample under it, so starting a sample
 * stops the one before it.
 */
export function SamplePlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playbackIdRef = useRef(0);
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const progress = useMotionValue(0);

  const stop = () => {
    playbackIdRef.current += 1;
    audioRef.current?.pause();
    setPlayingKey(null);
  };

  const toggle = (key: string, url: string | null | undefined) => {
    if (playingKey === key) {
      stop();
      return;
    }
    if (!url) return;

    audioRef.current ??= new Audio();
    const audio = audioRef.current;
    const playbackId = ++playbackIdRef.current;
    audio.pause();
    audio.src = url;
    progress.set(0);
    // Interrupted play requests can reject after the same sample restarts.
    const clear = () => {
      if (playbackIdRef.current === playbackId) setPlayingKey(null);
    };
    audio.onended = clear;
    audio.onerror = clear;
    setPlayingKey(key);
    audio.play().catch(clear);
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!(playingKey && audio)) return;
    return trackPlaybackProgress(audio, (value) => progress.set(value));
  }, [playingKey, progress]);

  useEffect(
    () => () => {
      playbackIdRef.current += 1;
      audioRef.current?.pause();
    },
    [],
  );

  return (
    <SamplePlayerContext.Provider
      value={{ playingKey, progress, stop, toggle }}
    >
      {children}
    </SamplePlayerContext.Provider>
  );
}

export function useSamplePlayer(): SamplePlayer {
  const context = useContext(SamplePlayerContext);
  if (!context) {
    throw new Error('useSamplePlayer must be used within SamplePlayerProvider');
  }
  return context;
}
