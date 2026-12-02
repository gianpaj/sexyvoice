import { Mp3Encoder } from '@breezystack/lamejs';
import { NonRetriableError } from 'inngest';

export const SPEECH_GENERATION_SAMPLE_RATE = 24_000;
export const MAX_SPEECH_GENERATION_PCM_BYTES =
  SPEECH_GENERATION_SAMPLE_RATE * 2 * 60 * 8;
const SAMPLES_PER_FRAME = 1152;

export async function encodeSpeechMp3(
  segments: AsyncIterable<Uint8Array>,
): Promise<{ mp3: Buffer; durationSeconds: number }> {
  const encoder = new Mp3Encoder(1, SPEECH_GENERATION_SAMPLE_RATE, 64);
  const frames: Uint8Array[] = [];
  const samples = new Int16Array(SAMPLES_PER_FRAME);
  let sampleCount = 0;
  let byteCount = 0;

  for await (const segment of segments) {
    byteCount += segment.length;
    if (
      !segment.length ||
      segment.length % 2 !== 0 ||
      byteCount > MAX_SPEECH_GENERATION_PCM_BYTES
    ) {
      throw new NonRetriableError(
        'Generated PCM is invalid or exceeds the assembly limit',
      );
    }

    const pcm = new DataView(
      segment.buffer,
      segment.byteOffset,
      segment.byteLength,
    );
    for (let offset = 0; offset < pcm.byteLength; offset += 2) {
      samples[sampleCount] = pcm.getInt16(offset, true);
      sampleCount += 1;
      if (sampleCount === samples.length) {
        frames.push(encoder.encodeBuffer(samples));
        sampleCount = 0;
      }
    }
  }

  if (!byteCount)
    throw new NonRetriableError('Speech generation produced no audio');
  if (sampleCount)
    frames.push(encoder.encodeBuffer(samples.subarray(0, sampleCount)));
  frames.push(encoder.flush());
  return {
    durationSeconds: byteCount / 2 / SPEECH_GENERATION_SAMPLE_RATE,
    mp3: Buffer.concat(frames.map((frame) => Buffer.from(frame))),
  };
}
