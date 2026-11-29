import type { FFmpeg } from '@ffmpeg/ffmpeg';

const CORE_URL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm';

async function fetchCoreAsset(
  path: string,
  type: string,
  signal?: AbortSignal,
) {
  const response = await fetch(`${CORE_URL}/${path}`, { signal });
  if (!response.ok)
    throw new Error(`FFmpeg core download failed (${response.status})`);
  const blob = await response.blob();
  return blob.slice(0, blob.size, type);
}

export async function loadFFmpegCore(ffmpeg: FFmpeg, signal?: AbortSignal) {
  const [core, wasm] = await Promise.all([
    fetchCoreAsset('ffmpeg-core.js', 'text/javascript', signal),
    fetchCoreAsset('ffmpeg-core.wasm', 'application/wasm', signal),
  ]);
  signal?.throwIfAborted();

  const coreURL = URL.createObjectURL(core);
  const wasmURL = URL.createObjectURL(wasm);
  try {
    await ffmpeg.load({ coreURL, wasmURL });
  } finally {
    URL.revokeObjectURL(coreURL);
    URL.revokeObjectURL(wasmURL);
  }
}
