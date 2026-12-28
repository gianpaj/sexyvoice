import { afterEach, describe, expect, it, vi } from 'vitest';
import Fetcher from 'wavesurfer.js/dist/fetcher.js';

const abortError = () =>
  new DOMException('The operation was aborted.', 'AbortError');

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WaveSurfer fetchBlob progress reader', () => {
  it.each([false, true])(
    'leaves cancellation to fetch (signal already aborted: %s)',
    async (alreadyAborted) => {
      const controller = new AbortController();
      const error = abortError();
      let rejectRead: (reason: Error) => void = () => undefined;
      const cancel = vi.fn().mockResolvedValue(undefined);
      const read = vi.fn(
        () =>
          new Promise((_, reject) => {
            rejectRead = reject;
          }),
      );
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          status: 200,
          clone: () => ({
            body: { getReader: () => ({ read, cancel }) },
            headers: new Headers(),
          }),
          blob: () => Promise.reject(error),
        }),
      );
      if (alreadyAborted) controller.abort();

      await expect(
        Fetcher.fetchBlob('/audio.wav', vi.fn(), { signal: controller.signal }),
      ).rejects.toBe(error);
      controller.abort();
      rejectRead(error);
      await Promise.resolve();

      expect(cancel).not.toHaveBeenCalled();
    },
  );

  it('reports progress and aborts without an unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      const controller = new AbortController();
      const error = abortError();
      let source: ReadableStreamDefaultController<Uint8Array> | undefined;
      const response = new Response(
        new ReadableStream<Uint8Array>({
          start(stream) {
            source = stream;
          },
        }),
        { headers: { 'Content-Length': '4' } },
      );
      // Mirrors fetch, which errors the response body when its signal aborts.
      controller.signal.addEventListener('abort', () => source?.error(error));
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
      const progress = vi.fn();

      const result = Fetcher.fetchBlob('/audio.wav', progress, {
        signal: controller.signal,
      });
      const rejected = expect(result).rejects.toBe(error);
      await vi.waitFor(() => expect(source).toBeDefined());
      source?.enqueue(new Uint8Array([1, 2]));
      await vi.waitFor(() => expect(progress).toHaveBeenCalledWith(50));
      controller.abort();
      await rejected;
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
