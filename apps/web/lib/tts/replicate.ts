import Replicate, { type Prediction } from 'replicate';

export async function requestReplicateTts({
  model,
  text,
  voiceName,
  signal,
  deadline,
  maxNewTokens,
  onProgress,
}: {
  model: string;
  text: string;
  voiceName: string;
  signal?: AbortSignal;
  deadline?: AbortSignal;
  maxNewTokens?: number;
  onProgress?: (prediction: Prediction) => void;
}): Promise<ReadableStream<Uint8Array>> {
  // The SDK's run signal controls polling. Pass the deadline to the
  // transport as well so it covers the prediction request and output download.
  const replicate = new Replicate(
    deadline
      ? { fetch: (input, init) => fetch(input, { ...init, signal: deadline }) }
      : undefined,
  );
  const runSignal = deadline ?? signal;

  return (await replicate.run(
    model as `${string}/${string}`,
    {
      input: {
        text,
        voice: voiceName,
        ...(maxNewTokens === undefined ? {} : { max_new_tokens: maxNewTokens }),
      },
      ...(runSignal && { signal: runSignal }),
    },
    onProgress,
  )) as ReadableStream<Uint8Array>;
}
