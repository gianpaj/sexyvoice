import Replicate, { type Prediction } from 'replicate';

export async function requestReplicateTts({
  model,
  text,
  voiceName,
  signal,
  timeoutSeconds,
  maxNewTokens,
  onProgress,
}: {
  model: string;
  text: string;
  voiceName: string;
  signal?: AbortSignal;
  timeoutSeconds?: number;
  maxNewTokens?: number;
  onProgress?: (prediction: Prediction) => void;
}): Promise<ReadableStream<Uint8Array>> {
  const replicate = new Replicate(
    timeoutSeconds === undefined
      ? undefined
      : { fetch: fetchWithPredictionDeadline(timeoutSeconds) },
  );

  return (await replicate.run(
    model as `${string}/${string}`,
    {
      input: {
        text,
        voice: voiceName,
        ...(maxNewTokens === undefined ? {} : { max_new_tokens: maxNewTokens }),
      },
      ...(signal && { signal }),
    },
    onProgress,
  )) as ReadableStream<Uint8Array>;
}

function fetchWithPredictionDeadline(timeoutSeconds: number) {
  const deadline = AbortSignal.timeout(timeoutSeconds * 1000);
  return (input: Request | URL | string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const url = new URL(input instanceof Request ? input.url : input);
      if (
        url.hostname === 'api.replicate.com' &&
        url.pathname.endsWith('/predictions')
      ) {
        // Replicate enforces this even if the request times out before a
        // prediction ID reaches the worker.
        const headers = new Headers(init.headers);
        headers.set('Cancel-After', String(timeoutSeconds));
        return fetch(input, { ...init, headers, signal: deadline });
      }
    }
    return fetch(input, { ...init, signal: deadline });
  };
}

/** Read generated audio while leaving SDK failures to the route's classifier. */
export async function generateReplicateAudio(
  options: Parameters<typeof requestReplicateTts>[0],
): Promise<{ buffer: Buffer }> {
  const output = await requestReplicateTts(options);
  return { buffer: Buffer.from(await new Response(output).arrayBuffer()) };
}
