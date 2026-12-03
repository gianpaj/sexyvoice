// @vitest-environment jsdom

import type { FFmpeg } from '@ffmpeg/ffmpeg';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  cloneStateReducer,
  initialCloneState,
} from '@/app/[lang]/(dashboard)/dashboard/clone/clone-state';
import { useFFmpeg } from '@/app/[lang]/tools/audio-converter/hooks/use-ffmpeg';

const ffmpegMocks = vi.hoisted(() => {
  const instances: unknown[] = [];
  const load = vi.fn<() => Promise<void>>();

  class FFmpegMock {
    deleteFile = vi.fn();
    exec = vi.fn(async () => 0);
    load = load;
    on = vi.fn();
    readFile = vi.fn();
    writeFile = vi.fn();

    constructor() {
      instances.push(this);
    }
  }

  return {
    FFmpegMock,
    instances,
    load,
  };
});

vi.mock('@ffmpeg/ffmpeg', () => ({
  FFmpeg: ffmpegMocks.FFmpegMock,
}));

vi.mock('@ffmpeg/util', () => ({
  fetchFile: vi.fn(),
}));

vi.mock('@/lib/browser-ffmpeg', () => ({
  loadFFmpegCore: (ffmpeg: FFmpeg) => ffmpeg.load(),
}));

describe('useFFmpeg', () => {
  beforeEach(() => {
    ffmpegMocks.instances.length = 0;
    ffmpegMocks.load.mockReset();
  });

  it('keeps ensureLoaded stable after a failed lazy preload updates state', async () => {
    ffmpegMocks.load.mockRejectedValueOnce(new Error('network'));

    const { result } = renderHook(() => useFFmpeg({ lazyLoad: true }));
    const firstEnsureLoaded = result.current.ensureLoaded;
    let loadError: unknown;

    await act(async () => {
      try {
        await result.current.ensureLoaded();
      } catch (error) {
        loadError = error;
      }
    });

    expect(loadError).toBeInstanceOf(Error);
    expect(result.current.error).toBe('Failed to load FFmpeg: network');
    expect(result.current.ensureLoaded).toBe(firstEnsureLoaded);
  });

  it('shares a single in-flight FFmpeg load between concurrent calls', async () => {
    let resolveLoad!: () => void;
    ffmpegMocks.load.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveLoad = resolve;
        }),
    );

    const { result } = renderHook(() => useFFmpeg({ lazyLoad: true }));
    let firstLoad!: Promise<void>;
    let secondLoad!: Promise<void>;

    act(() => {
      firstLoad = result.current.ensureLoaded();
      secondLoad = result.current.ensureLoaded();
    });

    expect(ffmpegMocks.instances).toHaveLength(1);
    await waitFor(() => {
      expect(ffmpegMocks.load).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      resolveLoad();
      await Promise.all([firstLoad, secondLoad]);
    });

    expect(result.current.error).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it('returns the converted audio and cleans up after a successful run', async () => {
    ffmpegMocks.load.mockResolvedValueOnce();
    const { result } = renderHook(() => useFFmpeg({ lazyLoad: true }));

    await act(async () => {
      await result.current.ensureLoaded();
    });

    const ffmpeg = ffmpegMocks.instances[0] as InstanceType<
      typeof ffmpegMocks.FFmpegMock
    >;
    ffmpeg.readFile.mockResolvedValueOnce(new Uint8Array([1, 2, 3]));

    const blob = await result.current.convert(new Blob(['audio']), 'wav');

    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(3);
    expect(ffmpeg.readFile).toHaveBeenCalledWith('output-0.wav');
    expect(ffmpeg.deleteFile).toHaveBeenCalledWith('input-0');
    expect(ffmpeg.deleteFile).toHaveBeenCalledWith('output-0.wav');
  });

  it('rejects and cleans up when FFmpeg cannot decode the input', async () => {
    ffmpegMocks.load.mockResolvedValueOnce();
    const { result } = renderHook(() => useFFmpeg({ lazyLoad: true }));

    await act(async () => {
      await result.current.ensureLoaded();
    });

    const ffmpeg = ffmpegMocks.instances[0] as InstanceType<
      typeof ffmpegMocks.FFmpegMock
    >;
    ffmpeg.exec.mockResolvedValueOnce(1);
    ffmpeg.deleteFile.mockRejectedValueOnce(new Error('ENOENT'));

    await expect(
      result.current.convert(new Blob(['not audio']), 'mp3'),
    ).rejects.toThrow('FFmpeg exited with code 1');
    expect(ffmpeg.readFile).not.toHaveBeenCalled();
    expect(ffmpeg.deleteFile).toHaveBeenCalledWith('input-0');
    expect(ffmpeg.deleteFile).toHaveBeenCalledWith('output-0.mp3');
  });

  it('keeps overlapping conversions in separate worker files', async () => {
    const { result } = renderHook(() => useFFmpeg({ lazyLoad: true }));
    await act(result.current.ensureLoaded);
    const ffmpeg = ffmpegMocks.instances[0] as InstanceType<
      typeof ffmpegMocks.FFmpegMock
    >;
    ffmpeg.readFile.mockResolvedValue(new Uint8Array([1, 2, 3]));

    const file = new File(['audio'], 'reference.m4a');
    await Promise.all([
      result.current.convert(file, 'mp3'),
      result.current.convert(file, 'mp3'),
    ]);

    const inputs = ffmpeg.writeFile.mock.calls.map(([name]) => name);
    const outputs = ffmpeg.readFile.mock.calls.map(([name]) => name);
    expect(new Set([...inputs, ...outputs]).size).toBe(4);
    expect(ffmpeg.deleteFile.mock.calls.flat().sort()).toEqual(
      [...inputs, ...outputs].sort(),
    );
  });
});

describe('cloneStateReducer', () => {
  it('preserves state identity for no-op patches', () => {
    const nextState = cloneStateReducer(initialCloneState, {
      patch: { ffmpegError: null },
      type: 'patch',
    });

    expect(nextState).toBe(initialCloneState);
  });

  it('returns a new state for changed patches', () => {
    const nextState = cloneStateReducer(initialCloneState, {
      patch: { text: 'hello' },
      type: 'patch',
    });

    expect(nextState).not.toBe(initialCloneState);
    expect(nextState.text).toBe('hello');
  });
});
