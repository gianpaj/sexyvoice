import { MPEGDecoder } from 'mpg123-decoder';

/**
 * Decode MP3 audio to PCM using mpg123-decoder
 */
export async function decodeMp3(audioData: Uint8Array) {
  const decoder = new MPEGDecoder();
  await decoder.ready;

  try {
    return decoder.decode(audioData);
  } finally {
    decoder.free();
  }
}
