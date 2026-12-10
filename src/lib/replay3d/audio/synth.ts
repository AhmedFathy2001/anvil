/**
 * The game's synthesised sound effects (cache index 4): each one up to ten instruments, each a few
 * oscillators driven by envelopes (pitch, volume, vibrato, tremolo, gating), an echo and a pole/zero
 * filter, rendered to 16-bit PCM at 22050 Hz the way the game client renders them.
 *
 * The byte layout follows RuneLite's cache loaders (SoundEffectLoader, SoundEffect1/2/3Loader,
 * BSD-2-Clause, see THIRD_PARTY_NOTICES.md); the synthesis is the client's well-known algorithm,
 * written here from its description, integer maths and all, so a sound comes out as the game plays
 * it. Pure: bytes in, samples out.
 */
import { AudioDataError, Reader } from './reader';
import { isVorbisEffect, parseVorbisEffect, type VorbisSample, type VorbisSetup } from './vorbis';

/** The client renders sound effects at this rate. */
export const SYNTH_RATE = 22050;
/** Longest effect rendered (ms of the longest instrument's offset + duration); anything longer is refused. */
export const SYNTH_MAX_MS = 20_000;

// ── Tables (the client's, built the same way) ────────────────────────────────────────────────────

/** java.util.Random(0).nextInt() & 2 - 1, 32768 times: the client's noise table. */
function noiseTable(): Int8Array {
  const out = new Int8Array(32768);
  const mask = (BigInt(1) << BigInt(48)) - BigInt(1);
  const mult = BigInt(0x5deece66d);
  const add = BigInt(0xb);
  const sixteen = BigInt(16);
  let seed = mult & mask;
  for (let i = 0; i < out.length; i++) {
    seed = (seed * mult + add) & mask;
    const next = Number(BigInt.asIntN(32, seed >> sixteen));
    out[i] = (next & 2) - 1;
  }
  return out;
}

let NOISE: Int8Array | null = null;
let SINE: Int32Array | null = null;
function tables(): { noise: Int8Array; sine: Int32Array } {
  if (!NOISE || !SINE) {
    NOISE = noiseTable();
    SINE = new Int32Array(32768);
    for (let i = 0; i < 32768; i++) SINE[i] = Math.trunc(Math.sin(i / 5215.1903) * 16384);
  }
  return { noise: NOISE, sine: SINE };
}

// ── Envelope ─────────────────────────────────────────────────────────────────────────────────────

export class Envelope {
  /** Waveform when this envelope drives an oscillator: 0 off, 1 square, 2 sine, 3 saw, 4 noise. */
  form = 0;
  start = 0;
  end = 0;
  segments = 2;
  durations: number[] = [0, 0xffff];
  phases: number[] = [0, 0xffff];
  private threshold = 0;
  private index = 0;
  private stepSize = 0;
  private amplitude = 0;
  private ticks = 0;

  static decode(r: Reader): Envelope {
    const e = new Envelope();
    e.form = r.u8();
    e.start = r.i32();
    e.end = r.i32();
    e.decodeSegments(r);
    return e;
  }

  decodeSegments(r: Reader): void {
    const n = r.u8();
    this.segments = n;
    this.durations = new Array(n);
    this.phases = new Array(n);
    for (let i = 0; i < n; i++) {
      this.durations[i] = r.u16();
      this.phases[i] = r.u16();
    }
  }

  reset(): void {
    this.threshold = 0;
    this.index = 0;
    this.stepSize = 0;
    this.amplitude = 0;
    this.ticks = 0;
  }

  /** The envelope's value (0..65535) at the next of `period` steps. */
  step(period: number): number {
    if (this.segments <= 0) return 0;
    if (this.ticks >= this.threshold) {
      this.amplitude = this.phases[this.index++] << 15;
      if (this.index >= this.segments) this.index = this.segments - 1;
      this.threshold = Math.trunc((this.durations[this.index] / 65536) * period);
      if (this.threshold > this.ticks) this.stepSize = Math.trunc(((this.phases[this.index] << 15) - this.amplitude) / (this.threshold - this.ticks));
    }
    this.amplitude = (this.amplitude + this.stepSize) | 0;
    this.ticks++;
    return (this.amplitude - this.stepSize) >> 15;
  }
}

// ── Filter ───────────────────────────────────────────────────────────────────────────────────────

const floatCoef: Float64Array[] = [new Float64Array(8), new Float64Array(8)];
const coef: Int32Array[] = [new Int32Array(8), new Int32Array(8)];
let floatInvUnity = 0;
let invUnity = 0;

export class Filter {
  /** Pole/zero pairs per direction (0 feed-forward, 1 feedback), 0..4 each. */
  pairs = [0, 0];
  /** [direction][start/end][pair] */
  frequencies = [
    [new Array(4).fill(0), new Array(4).fill(0)],
    [new Array(4).fill(0), new Array(4).fill(0)],
  ];
  magnitudes = [
    [new Array(4).fill(0), new Array(4).fill(0)],
    [new Array(4).fill(0), new Array(4).fill(0)],
  ];
  unity = [0, 0];

  static decode(r: Reader, envelope: Envelope): Filter {
    const f = new Filter();
    const counts = r.u8();
    f.pairs[0] = counts >> 4;
    f.pairs[1] = counts & 15;
    if (f.pairs[0] > 4 || f.pairs[1] > 4) throw new AudioDataError('filter has more than four pairs');
    if (counts === 0) return f;
    f.unity[0] = r.u16();
    f.unity[1] = r.u16();
    const migrated = r.u8();
    for (let dir = 0; dir < 2; dir++)
      for (let p = 0; p < f.pairs[dir]; p++) {
        f.frequencies[dir][0][p] = r.u16();
        f.magnitudes[dir][0][p] = r.u16();
      }
    for (let dir = 0; dir < 2; dir++)
      for (let p = 0; p < f.pairs[dir]; p++) {
        if (migrated & ((1 << (dir * 4)) << p)) {
          f.frequencies[dir][1][p] = r.u16();
          f.magnitudes[dir][1][p] = r.u16();
        } else {
          f.frequencies[dir][1][p] = f.frequencies[dir][0][p];
          f.magnitudes[dir][1][p] = f.magnitudes[dir][0][p];
        }
      }
    if (migrated !== 0 || f.unity[1] !== f.unity[0]) envelope.decodeSegments(r);
    return f;
  }

  private magnitude(dir: number, i: number, t: number): number {
    let a = this.magnitudes[dir][0][i] + t * (this.magnitudes[dir][1][i] - this.magnitudes[dir][0][i]);
    a *= 0.0015258789;
    return 1 - Math.pow(10, -a / 20);
  }

  private phase(dir: number, i: number, t: number): number {
    let f = this.frequencies[dir][0][i] + t * (this.frequencies[dir][1][i] - this.frequencies[dir][0][i]);
    f *= 0.00012207031;
    const hz = 32.703197 * Math.pow(2, f);
    return (hz * Math.PI) / 11025;
  }

  /** Fills the shared coefficients for direction `dir` at filter position `t` (0..1); returns their count. */
  compute(dir: number, t: number): number {
    if (dir === 0) {
      let u = this.unity[0] + (this.unity[1] - this.unity[0]) * t;
      u *= 0.0030517578;
      floatInvUnity = Math.pow(0.1, u / 20);
      invUnity = Math.trunc(floatInvUnity * 65536);
    }
    const n = this.pairs[dir];
    if (n === 0) return 0;
    const fc = floatCoef[dir];
    const g0 = this.magnitude(dir, 0, t);
    fc[0] = -2 * g0 * Math.cos(this.phase(dir, 0, t));
    fc[1] = g0 * g0;
    for (let k = 1; k < n; k++) {
      const g = this.magnitude(dir, k, t);
      const a = -2 * g * Math.cos(this.phase(dir, k, t));
      const b = g * g;
      fc[k * 2 + 1] = fc[k * 2 - 1] * b;
      fc[k * 2] = fc[k * 2 - 1] * a + fc[k * 2 - 2] * b;
      for (let j = k * 2 - 1; j >= 2; j--) fc[j] += fc[j - 1] * a + fc[j - 2] * b;
      fc[1] += fc[0] * a + b;
      fc[0] += a;
    }
    if (dir === 0) for (let i = 0; i < n * 2; i++) fc[i] *= floatInvUnity;
    for (let i = 0; i < n * 2; i++) coef[dir][i] = Math.trunc(fc[i] * 65536);
    return n * 2;
  }
}

// ── Instrument ───────────────────────────────────────────────────────────────────────────────────

/** Java's (int)((long)a * b >> 16). */
const mul16 = (a: number, b: number) => Math.floor((a * b) / 65536) | 0;

export class Instrument {
  pitch!: Envelope;
  volume!: Envelope;
  pitchMod: Envelope | null = null;
  pitchModAmp: Envelope | null = null;
  volumeMod: Envelope | null = null;
  volumeModAmp: Envelope | null = null;
  release: Envelope | null = null;
  attack: Envelope | null = null;
  oscVolume: number[] = [];
  oscPitch: number[] = [];
  oscDelay: number[] = [];
  delayTime = 0;
  delayDecay = 100;
  /** ms */
  duration = 500;
  /** ms into the effect it starts at. */
  offset = 0;
  filter!: Filter;
  filterEnvelope!: Envelope;

  static decode(r: Reader): Instrument {
    const ins = new Instrument();
    ins.pitch = Envelope.decode(r);
    ins.volume = Envelope.decode(r);
    if (r.peek() !== 0) {
      ins.pitchMod = Envelope.decode(r);
      ins.pitchModAmp = Envelope.decode(r);
    } else r.skip(1);
    if (r.peek() !== 0) {
      ins.volumeMod = Envelope.decode(r);
      ins.volumeModAmp = Envelope.decode(r);
    } else r.skip(1);
    if (r.peek() !== 0) {
      ins.release = Envelope.decode(r);
      ins.attack = Envelope.decode(r);
    } else r.skip(1);
    for (let i = 0; i < 10; i++) {
      const v = r.uSmart();
      if (v === 0) break;
      ins.oscVolume.push(v);
      ins.oscPitch.push(r.sSmart());
      ins.oscDelay.push(r.uSmart());
    }
    ins.delayTime = r.uSmart();
    ins.delayDecay = r.uSmart();
    ins.duration = r.u16();
    ins.offset = r.u16();
    ins.filterEnvelope = new Envelope();
    ins.filter = Filter.decode(r, ins.filterEnvelope);
    return ins;
  }

  /** `steps` samples of this instrument over `ms` milliseconds, in 16-bit range. */
  synthesize(steps: number, ms: number): Int32Array {
    const out = new Int32Array(steps);
    if (ms < 10 || steps <= 0) return out;
    const { noise, sine } = tables();
    const wave = (amp: number, phase: number, form: number): number => {
      if (form === 1) return (phase & 0x7fff) < 16384 ? amp : -amp;
      if (form === 2) return Math.imul(sine[phase & 0x7fff], amp) >> 14;
      if (form === 3) return (Math.imul(phase & 0x7fff, amp) >> 14) - amp;
      if (form === 4) return Math.imul(noise[((phase / 2607) | 0) & 0x7fff], amp);
      return 0;
    };
    const d = steps / ms;
    this.pitch.reset();
    this.volume.reset();
    let pmStep = 0;
    let pmBase = 0;
    let pmPhase = 0;
    if (this.pitchMod && this.pitchModAmp) {
      this.pitchMod.reset();
      this.pitchModAmp.reset();
      pmStep = Math.trunc(((this.pitchMod.end - this.pitchMod.start) * 32.768) / d);
      pmBase = Math.trunc((this.pitchMod.start * 32.768) / d);
    }
    let vmStep = 0;
    let vmBase = 0;
    let vmPhase = 0;
    if (this.volumeMod && this.volumeModAmp) {
      this.volumeMod.reset();
      this.volumeModAmp.reset();
      vmStep = Math.trunc(((this.volumeMod.end - this.volumeMod.start) * 32.768) / d);
      vmBase = Math.trunc((this.volumeMod.start * 32.768) / d);
    }
    const n = Math.min(5, this.oscVolume.length);
    const phases = new Int32Array(n);
    const delays = new Int32Array(n);
    const volSteps = new Int32Array(n);
    const pitchSteps = new Int32Array(n);
    const pitchBase = new Int32Array(n);
    for (let j = 0; j < n; j++) {
      if (this.oscVolume[j] === 0) continue;
      delays[j] = Math.trunc(this.oscDelay[j] * d);
      volSteps[j] = Math.trunc((this.oscVolume[j] << 14) / 100);
      pitchSteps[j] = Math.trunc(((this.pitch.end - this.pitch.start) * 32.768 * Math.pow(1.0057929410678534, this.oscPitch[j])) / d);
      pitchBase[j] = Math.trunc((this.pitch.start * 32.768) / d);
    }
    for (let k = 0; k < steps; k++) {
      let pitchChange = this.pitch.step(steps);
      let volChange = this.volume.step(steps);
      if (this.pitchMod && this.pitchModAmp) {
        const mod = this.pitchMod.step(steps);
        const amp = this.pitchModAmp.step(steps);
        pitchChange += wave(amp, pmPhase, this.pitchMod.form) >> 1;
        pmPhase = (pmPhase + (Math.imul(mod, pmStep) >> 16) + pmBase) | 0;
      }
      if (this.volumeMod && this.volumeModAmp) {
        const mod = this.volumeMod.step(steps);
        const amp = this.volumeModAmp.step(steps);
        volChange = Math.imul(volChange, (wave(amp, vmPhase, this.volumeMod.form) >> 1) + 32768) >> 15;
        vmPhase = (vmPhase + (Math.imul(mod, vmStep) >> 16) + vmBase) | 0;
      }
      for (let j = 0; j < n; j++) {
        if (this.oscVolume[j] === 0) continue;
        const at = k + delays[j];
        if (at < steps) {
          out[at] = (out[at] + wave(Math.imul(volChange, volSteps[j]) >> 15, phases[j], this.pitch.form)) | 0;
          phases[j] = (phases[j] + (Math.imul(pitchChange, pitchSteps[j]) >> 16) + pitchBase[j]) | 0;
        }
      }
    }
    if (this.release && this.attack) {
      this.release.reset();
      this.attack.reset();
      let counter = 0;
      let muted = true;
      const span = this.release.end - this.release.start;
      for (let i = 0; i < steps; i++) {
        const on = this.release.step(steps);
        const off = this.attack.step(steps);
        const threshold = (Math.imul(muted ? on : off, span) >> 8) + this.release.start;
        counter += 256;
        if (counter >= threshold) {
          counter = 0;
          muted = !muted;
        }
        if (muted) out[i] = 0;
      }
    }
    if (this.delayTime > 0 && this.delayDecay > 0) {
      const delay = Math.trunc(this.delayTime * d);
      for (let i = delay; i < steps; i++) out[i] = (out[i] + Math.trunc(Math.imul(out[i - delay], this.delayDecay) / 100)) | 0;
    }
    if (this.filter.pairs[0] > 0 || this.filter.pairs[1] > 0) this.applyFilter(out, steps);
    for (let i = 0; i < steps; i++) {
      if (out[i] < -32768) out[i] = -32768;
      else if (out[i] > 32767) out[i] = 32767;
    }
    return out;
  }

  private applyFilter(out: Int32Array, steps: number): void {
    const env = this.filterEnvelope;
    env.reset();
    let t = env.step(steps + 1);
    let m = this.filter.compute(0, t / 65536);
    let nn = this.filter.compute(1, t / 65536);
    if (steps < m + nn) return;
    const c0 = coef[0];
    const c1 = coef[1];
    let i = 0;
    let until = Math.min(nn, steps - m);
    for (; i < until; i++) {
      let y = mul16(out[i + m], invUnity);
      for (let k = 0; k < m; k++) y += mul16(out[i + m - 1 - k], c0[k]);
      for (let k = 0; k < i; k++) y -= mul16(out[i - 1 - k], c1[k]);
      out[i] = y | 0;
      t = env.step(steps + 1);
    }
    until = 128;
    for (;;) {
      if (until > steps - m) until = steps - m;
      for (; i < until; i++) {
        let y = mul16(out[i + m], invUnity);
        for (let k = 0; k < m; k++) y += mul16(out[i + m - 1 - k], c0[k]);
        for (let k = 0; k < nn; k++) y -= mul16(out[i - 1 - k], c1[k]);
        out[i] = y | 0;
        t = env.step(steps + 1);
      }
      if (i >= steps - m) {
        for (; i < steps; i++) {
          let y = 0;
          for (let k = i + m - steps; k < m; k++) y += mul16(out[i + m - 1 - k], c0[k]);
          for (let k = 0; k < nn; k++) y -= mul16(out[i - 1 - k], c1[k]);
          out[i] = y | 0;
          env.step(steps + 1);
        }
        return;
      }
      m = this.filter.compute(0, t / 65536);
      nn = this.filter.compute(1, t / 65536);
      until += 128;
    }
  }
}

// ── Sound effect ─────────────────────────────────────────────────────────────────────────────────

export class SoundEffect {
  instruments: (Instrument | null)[] = new Array(10).fill(null);
  /** Loop range, ms (start == end: none). */
  loopStart = 0;
  loopEnd = 0;
  /** Set when the effect is stored as Vorbis (newer effects) rather than synth instruments. */
  vorbis: { setup: VorbisSetup; sample: VorbisSample } | null = null;

  static decode(bytes: Uint8Array): SoundEffect {
    const se = new SoundEffect();
    if (isVorbisEffect(bytes)) {
      se.vorbis = parseVorbisEffect(bytes);
      return se;
    }
    const r = new Reader(bytes);
    for (let i = 0; i < 10; i++) {
      if (r.peek() !== 0) se.instruments[i] = Instrument.decode(r);
      else r.skip(1);
    }
    se.loopStart = r.u16();
    se.loopEnd = r.u16();
    return se;
  }

  /** Length in ms: the latest instrument's offset + duration. */
  get durationMs(): number {
    if (this.vorbis) return Math.trunc((this.vorbis.sample.sampleCount * 1000) / this.vorbis.sample.rate);
    let ms = 0;
    for (const ins of this.instruments) if (ins && ins.duration + ins.offset > ms) ms = ins.duration + ins.offset;
    return ms;
  }
}

/** A rendered effect: mono samples in -1..1 at `rate` (SYNTH_RATE for synth, the sample's own for Vorbis), and its loop range in samples (start == end: none). */
export interface SynthPcm {
  rate: number;
  samples: Float32Array;
  loopStart: number;
  loopEnd: number;
}

/** Renders an effect the way the client mixes its instruments (summed, clipped to 16 bits). */
export function renderEffect(se: SoundEffect): SynthPcm {
  if (se.vorbis) return se.vorbis.sample.decode(se.vorbis.setup);
  const total = se.durationMs;
  if (total <= 0) return { rate: SYNTH_RATE, samples: new Float32Array(0), loopStart: 0, loopEnd: 0 };
  if (total > SYNTH_MAX_MS) throw new AudioDataError(`sound effect is ${total} ms long`);
  const n = Math.trunc((total * SYNTH_RATE) / 1000);
  const mix = new Int32Array(n);
  for (const ins of se.instruments) {
    if (!ins) continue;
    const len = Math.trunc((ins.duration * SYNTH_RATE) / 1000);
    const off = Math.trunc((ins.offset * SYNTH_RATE) / 1000);
    const s = ins.synthesize(len, ins.duration);
    for (let i = 0; i < len && i + off < n; i++) {
      const v = mix[i + off] + s[i];
      mix[i + off] = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
    }
  }
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = mix[i] / 32768;
  let loopStart = Math.trunc((se.loopStart * SYNTH_RATE) / 1000);
  let loopEnd = Math.trunc((se.loopEnd * SYNTH_RATE) / 1000);
  if (loopStart < 0 || loopEnd > n || loopStart >= loopEnd) loopStart = loopEnd = 0;
  return { rate: SYNTH_RATE, samples, loopStart, loopEnd };
}

/** Decodes and renders effect bytes (one index 4 file, synth or Vorbis). Throws AudioDataError on bad data. */
export function synthesizeEffect(bytes: Uint8Array): SynthPcm {
  return renderEffect(SoundEffect.decode(bytes));
}

/** Longest a looped effect is made, ms. */
export const LOOPED_MAX_MS = 30_000;

/**
 * An effect played `loops` times (the sound packet's count): its loop range repeated when it has one
 * (the head before it once, the tail after it once), else the whole sound repeated. Capped at
 * LOOPED_MAX_MS.
 */
export function loopEffect(pcm: SynthPcm, loops: number): Float32Array {
  const times = Math.max(1, Math.floor(loops));
  const s = pcm.samples;
  if (times === 1 || s.length === 0) return s;
  const cap = Math.floor((LOOPED_MAX_MS * pcm.rate) / 1000);
  const looped = pcm.loopEnd > pcm.loopStart;
  const a = looped ? pcm.loopStart : 0;
  const b = looped ? pcm.loopEnd : s.length;
  const span = b - a;
  const total = Math.min(cap, s.length + span * (times - 1));
  const out = new Float32Array(total);
  let w = 0;
  const put = (from: number, to: number) => {
    const n = Math.min(to - from, total - w);
    if (n <= 0) return;
    out.set(s.subarray(from, from + n), w);
    w += n;
  };
  put(0, b);
  for (let i = 1; i < times && w < total; i++) put(a, b);
  put(b, s.length);
  return out;
}
