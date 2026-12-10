/** 16-bit PCM WAV files from float samples (tests, and the headless "render a few sounds" check). Pure. */

/** A WAV file of `channels` (each -1..1, all the same length) at `rate`. Samples outside -1..1 are clipped. */
export function encodeWav(channels: readonly Float32Array[], rate: number): Uint8Array {
  const nch = channels.length;
  const frames = nch ? channels[0].length : 0;
  const dataBytes = frames * nch * 2;
  const out = new Uint8Array(44 + dataBytes);
  const v = new DataView(out.buffer);
  const str = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, nch, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * nch * 2, true);
  v.setUint16(32, nch * 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, dataBytes, true);
  let at = 44;
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < nch; c++) {
      const x = Math.max(-1, Math.min(1, channels[c][i]));
      v.setInt16(at, Math.round(x * 32767), true);
      at += 2;
    }
  return out;
}

/** Simple level readings of a signal: peak, RMS and how many samples sit at full scale (clipped). */
export function levels(samples: Float32Array): { peak: number; rms: number; clipped: number } {
  let peak = 0;
  let sum = 0;
  let clipped = 0;
  for (const x of samples) {
    const a = Math.abs(x);
    if (a > peak) peak = a;
    if (a >= 0.999) clipped++;
    sum += x * x;
  }
  return { peak, rms: samples.length ? Math.sqrt(sum / samples.length) : 0, clipped };
}
