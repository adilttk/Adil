import { readFileSync } from 'node:fs';
/** 16 bit PCM mono WAV okur, Float32Array dondurur. */
export function readWav(path) {
  const b = readFileSync(path);
  let off = 12, sr = 16000, data = null;
  while (off < b.length - 8) {
    const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') sr = b.readUInt32LE(off + 12);
    if (id === 'data') { data = b.subarray(off + 8, off + 8 + size); break; }
    off += 8 + size + (size % 2);
  }
  const out = new Float32Array(data.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = data.readInt16LE(i * 2) / 32768;
  return { samples: out, sampleRate: sr };
}
