export function isWav(buffer: Buffer): boolean {
  return (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WAVE'
  );
}

interface WavChunk {
  chunkStart: number;
  dataStart: number;
  size: number;
}

export function findWavChunk(buffer: Buffer, chunkId: string): WavChunk | null {
  let offset = 12;

  while (offset + 8 <= buffer.length) {
    const id = buffer.subarray(offset, offset + 4).toString('ascii');
    const size = buffer.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;

    if (dataEnd > buffer.length) {
      return null;
    }

    if (id === chunkId) {
      return {
        chunkStart: offset,
        dataStart,
        size,
      };
    }

    offset = dataEnd + (size % 2);
  }

  return null;
}
