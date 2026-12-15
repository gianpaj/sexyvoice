import { NonRetriableError } from 'inngest';

import { decodeMp3 } from '@/lib/audio/mp3';
import { findWavChunk, isWav } from '@/lib/audio/wav';
import {
  MAX_SPEECH_GENERATION_PCM_BYTES,
  SPEECH_GENERATION_SAMPLE_RATE,
} from './encode';

interface SpeechSamples {
  frames: number;
  monoPcm?: Buffer;
  readMonoSample: (frame: number) => number;
  sampleRate: number;
}

function readPcm16(
  buffer: Buffer,
  sampleRate: number,
  channels: number,
): SpeechSamples {
  const blockAlign = channels * 2;
  if (
    !(channels && sampleRate && buffer.length) ||
    buffer.length % blockAlign
  ) {
    throw new Error('Speech provider returned incomplete PCM');
  }
  return {
    sampleRate,
    frames: buffer.length / blockAlign,
    monoPcm: channels === 1 ? buffer : undefined,
    readMonoSample(frame) {
      let sum = 0;
      for (let channel = 0; channel < channels; channel++) {
        sum += buffer.readInt16LE(frame * blockAlign + channel * 2);
      }
      return sum / channels;
    },
  };
}

function readWav(buffer: Buffer): SpeechSamples {
  if (!isWav(buffer)) {
    throw new Error('Speech provider returned an invalid WAV');
  }
  const format = findWavChunk(buffer, 'fmt ');
  const data = findWavChunk(buffer, 'data');
  if (!(format && data) || format.size < 16) {
    throw new Error('Speech provider returned an incomplete WAV');
  }

  const { dataStart } = format;
  const formatTag = buffer.readUInt16LE(dataStart);
  const channels = buffer.readUInt16LE(dataStart + 2);
  const sampleRate = buffer.readUInt32LE(dataStart + 4);
  const bitsPerSample = buffer.readUInt16LE(dataStart + 14);
  if (formatTag !== 1 || bitsPerSample !== 16) {
    throw new NonRetriableError('Speech provider must return 16-bit PCM WAV');
  }
  return readPcm16(
    buffer.subarray(data.dataStart, data.dataStart + data.size),
    sampleRate,
    channels,
  );
}

async function readMp3(buffer: Buffer): Promise<SpeechSamples> {
  const { channelData, errors, sampleRate, samplesDecoded } =
    await decodeMp3(buffer);
  if (
    errors.length > 0 ||
    !(samplesDecoded && sampleRate && channelData.length) ||
    channelData.some((channel) => channel.length !== samplesDecoded)
  ) {
    throw new Error('Speech provider returned incomplete MP3 audio');
  }
  return {
    sampleRate,
    frames: samplesDecoded,
    readMonoSample(frame) {
      const sum = channelData.reduce(
        (total, channel) => total + channel[frame],
        0,
      );
      return (sum / channelData.length) * 32_768;
    },
  };
}

/** Normalize provider audio to the mono PCM format consumed by the assembler. */
export async function normalizeSpeechAudio(
  buffer: Buffer,
  mimeType: string,
): Promise<Buffer> {
  const normalizedType = mimeType.toLowerCase();
  // Replicate's Orpheus variants can return WAV or MP3.
  const format = isWav(buffer)
    ? 'audio/wav'
    : normalizedType.split(';', 1)[0].trim();
  let samples: SpeechSamples;
  switch (format) {
    case 'audio/l16': {
      const rate = normalizedType.match(/rate=(\d+)/);
      const sampleRate = rate ? Number.parseInt(rate[1], 10) : 24_000;
      const channels = Number(normalizedType.match(/channels=(\d+)/)?.[1] ?? 1);
      samples = readPcm16(buffer, sampleRate, channels);
      break;
    }
    case 'audio/wav':
    case 'audio/x-wav':
      samples = readWav(buffer);
      break;
    case 'audio/mpeg':
      samples = await readMp3(buffer);
      break;
    default:
      throw new NonRetriableError(
        'Speech provider returned an unsupported audio format',
      );
  }

  const { frames, monoPcm, readMonoSample, sampleRate } = samples;
  const step = sampleRate / SPEECH_GENERATION_SAMPLE_RATE;
  const outputFrames = Math.max(1, Math.round(frames / step));
  const outputBytes = outputFrames * 2;
  if (outputBytes > MAX_SPEECH_GENERATION_PCM_BYTES) {
    throw new NonRetriableError('Generated speech exceeds eight minutes');
  }
  if (monoPcm && sampleRate === SPEECH_GENERATION_SAMPLE_RATE) return monoPcm;

  const pcm = Buffer.allocUnsafe(outputBytes);
  for (let frame = 0; frame < outputFrames; frame++) {
    const position = Math.min(frame * step, frames - 1);
    const left = Math.floor(position);
    const right = Math.min(left + 1, frames - 1);
    const fraction = position - left;
    const value =
      readMonoSample(left) * (1 - fraction) + readMonoSample(right) * fraction;
    pcm.writeInt16LE(
      Math.round(Math.min(32_767, Math.max(-32_768, value))),
      frame * 2,
    );
  }
  return pcm;
}
