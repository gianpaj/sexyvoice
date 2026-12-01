import type { FFmpeg } from '@ffmpeg/ffmpeg';

const CORE_URL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm';
const CORE_LOAD_TIMEOUT_MS = 90_000;

async function fetchCoreAsset(path: string, type: string, signal: AbortSignal) {
  const response = await fetch(`${CORE_URL}/${path}`, { signal });
  if (!response.ok)
    throw new Error(`FFmpeg core download failed (${response.status})`);
  const blob = await response.blob();
  return blob.slice(0, blob.size, type);
}

export async function loadFFmpegCore(
  ffmpeg: Pick<FFmpeg, 'load' | 'terminate'>,
  signal?: AbortSignal,
) {
  const timeout = AbortSignal.timeout(CORE_LOAD_TIMEOUT_MS);
  const loadSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const urls: string[] = [];
  try {
    const assets = await Promise.all([
      fetchCoreAsset('ffmpeg-core.js', 'text/javascript', loadSignal),
      fetchCoreAsset('ffmpeg-core.wasm', 'application/wasm', loadSignal),
    ]);
    loadSignal.throwIfAborted();
    for (const asset of assets) urls.push(URL.createObjectURL(asset));
    const [coreURL, wasmURL] = urls;
    await ffmpeg.load({ coreURL, wasmURL }, { signal: loadSignal });
  } catch (error) {
    ffmpeg.terminate();
    throw error;
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
  }
}
