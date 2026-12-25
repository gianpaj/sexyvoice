// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useAudioAnalyser } from '@/hooks/use-audio-analyser';

const close = vi.fn().mockResolvedValue(undefined);
const disconnect = vi.fn();
const connect = vi.fn();
class FakeAudioContext {
  state = 'running';
  destination = {};
  close = close;
  createMediaElementSource = vi.fn(() => ({ connect, disconnect }));
  createAnalyser = vi.fn(() => ({
    fftSize: 0,
    smoothingTimeConstant: 0,
    frequencyBinCount: 1024,
    connect,
    disconnect,
    getFloatFrequencyData: (data: Float32Array) => data.fill(-10),
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('optional demo audio analysis', () => {
  it('leaves native playback intact without either Web Audio constructor', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    const audio = new Audio();
    const play = vi.spyOn(audio, 'play').mockResolvedValue();
    const { result, unmount } = renderHook(() => useAudioAnalyser(audio));
    expect(result.current).toEqual([]);
    expect(close).not.toHaveBeenCalled();
    void audio.play();
    expect(play).toHaveBeenCalledOnce();
    unmount();
  });

  it.each(['AudioContext', 'webkitAudioContext'])(
    'analyses audio with %s and releases its graph',
    (contextName) => {
      vi.stubGlobal('AudioContext', undefined);
      vi.stubGlobal('webkitAudioContext', undefined);
      vi.stubGlobal(contextName, FakeAudioContext);
      const raf = vi.fn().mockReturnValue(1);
      const cancel = vi.fn();
      vi.stubGlobal('requestAnimationFrame', raf);
      vi.stubGlobal('cancelAnimationFrame', cancel);
      const audio = new Audio();
      const { result, unmount } = renderHook(() => useAudioAnalyser(audio));
      act(() => raf.mock.calls[0][0]());
      expect(result.current).toEqual([1, 1, 1, 1, 1]);
      expect(connect).toHaveBeenCalledTimes(2);
      unmount();
      expect(disconnect).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledOnce();
      expect(cancel).toHaveBeenCalledWith(1);
    },
  );
});
