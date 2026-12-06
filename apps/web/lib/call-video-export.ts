import { type FFFSType, FFmpeg } from '@ffmpeg/ffmpeg';

import { loadFFmpegCore } from '@/lib/browser-ffmpeg';

export async function convertCallVideo(
  url: string,
  signal: AbortSignal,
  onProgress: (encodedMs: number) => void,
) {
  signal.throwIfAborted();
  const ffmpeg = new FFmpeg();
  signal.addEventListener('abort', ffmpeg.terminate, { once: true });

  try {
    await loadFFmpegCore(ffmpeg, signal);
    const source = await fetch(url, { signal });
    if (!source.ok) throw new Error('Call recording is unavailable');
    const input = await source.blob();
    signal.throwIfAborted();
    await ffmpeg.createDir('/input');
    // WORKERFS lets FFmpeg read slices of the recording from the original blob.
    const mounted = await ffmpeg.mount(
      'WORKERFS' as FFFSType,
      { blobs: [{ name: 'recording', data: input }] },
      '/input',
    );
    if (!mounted) throw new Error('Could not open the call recording');

    ffmpeg.on('progress', ({ time }) => onProgress(time / 1000));
    const status = await ffmpeg.exec([
      '-i',
      '/input/recording',
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-profile:v',
      'baseline',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '23',
      '-maxrate',
      '1M',
      '-bufsize',
      '2M',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      '-movflags',
      '+faststart',
      'recording.mp4',
    ]);
    if (status !== 0)
      throw new Error(`Call video encoding exited with ${status}`);

    const output = await ffmpeg.readFile('recording.mp4', 'binary');
    if (typeof output === 'string' || !output.byteLength) {
      throw new Error('Call video encoding returned no video');
    }
    return new Blob([output as Uint8Array<ArrayBuffer>], { type: 'video/mp4' });
  } finally {
    signal.removeEventListener('abort', ffmpeg.terminate);
    ffmpeg.terminate();
  }
}
