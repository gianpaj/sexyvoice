// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import WaveSurfer from 'wavesurfer.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('destroy() during a download leaves no unhandled rejection', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  try {
    const error = new DOMException('The operation was aborted.', 'AbortError');
    const read = vi.fn(() => new Promise(() => undefined));
    // A vi.fn() wrapper hides this rejection from the unhandledRejection event.
    const cancel = () => Promise.reject(error);
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      clone: () => ({
        body: { getReader: () => ({ read, cancel }) },
        headers: new Headers(),
      }),
      blob: () => new Promise(() => undefined),
    });
    vi.stubGlobal('fetch', fetchMock);

    const ws = WaveSurfer.create({
      container: document.createElement('div'),
      url: '/audio.wav',
    });
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    const { signal } = fetchMock.mock.calls[0][1] as RequestInit;
    expect(signal?.aborted).toBe(false);
    ws.destroy();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(signal?.aborted).toBe(true);
    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});
