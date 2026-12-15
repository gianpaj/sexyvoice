import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadFFmpegCore } from '@/lib/browser-ffmpeg';

function mockWorker() {
  return {
    load: vi.fn<Parameters<typeof loadFFmpegCore>[0]['load']>(),
    terminate: vi.fn(),
  };
}

describe('loadFFmpegCore', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses typed asset URLs and revokes them after the worker loads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('asset')),
    );
    const create = vi.spyOn(URL, 'createObjectURL');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const worker = mockWorker();
    worker.load.mockResolvedValue(true);

    await loadFFmpegCore(worker);

    expect(create.mock.calls.map(([asset]) => (asset as Blob).type)).toEqual([
      'text/javascript',
      'application/wasm',
    ]);
    expect(revoke.mock.calls.map(([url]) => url)).toEqual(
      create.mock.results.map(({ value }) => value),
    );
    expect(worker.terminate).not.toHaveBeenCalled();
  });

  it('reports an unsuccessful asset download without starting the worker', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(null, { status: 503 })),
    );
    const worker = mockWorker();

    await expect(loadFFmpegCore(worker)).rejects.toThrow('(503)');
    expect(worker.load).not.toHaveBeenCalled();
  });

  it.each(['timeout', 'cancel'] as const)(
    'terminates the worker and revokes asset URLs on load %s',
    async (reason) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('asset')),
      );
      const worker = mockWorker();
      const caller = new AbortController();
      const timeout = new AbortController();
      vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);
      const revoke = vi.spyOn(URL, 'revokeObjectURL');
      const entered = Promise.withResolvers<void>();
      worker.load.mockImplementation(
        (_, { signal } = {}) =>
          new Promise((_, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason), {
              once: true,
            });
            entered.resolve();
          }),
      );
      const loading = loadFFmpegCore(worker, caller.signal);
      await entered.promise;
      const abortReason = new Error(reason);
      (reason === 'timeout' ? timeout : caller).abort(abortReason);

      await expect(loading).rejects.toBe(abortReason);
      expect(worker.terminate).toHaveBeenCalledOnce();
      expect(revoke).toHaveBeenCalledTimes(2);
    },
  );
});
