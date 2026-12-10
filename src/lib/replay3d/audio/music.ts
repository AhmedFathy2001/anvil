/**
 * Music: a decoded track (track.ts) played through a small stand-in synthesiser, rendered to stereo
 * PCM in one go (so playing, seeking and exporting are all just "play this buffer from here").
 *
 * What it is NOT: the game's own instruments. The client plays tracks through its patches (cache
 * index 15), whose samples are Ogg Vorbis (index 14) and synth effects (index 4). Decoding the patch
 * format and Vorbis is not done here, so each General MIDI program gets a family timbre instead
 * (piano, organ, strings, brass, ...) built from a few harmonics and an envelope, and the drum channel
 * gets synthesised kit pieces. Notes, timing, tempo, volume, expression, pan, sustain pedal and
 * pitch bend (at note start) follow the track. Pure.
 */
import type { MidiSong } from './track';

export const MUSIC_RATE = 22050;
/** Most notes rendered from one song. */
export const MUSIC_MAX_NOTES = 60_000;

export interface MusicPcm {
  rate: number;
  left: Float32Array;
  right: Float32Array;
  /** Seconds. */
  duration: number;
}

interface Note {
  ch: number;
  note: number;
  vel: number;
  start: number;
  end: number;
  program: number;
  gain: number;
  pan: number;
  bend: number;
}

/**
 * Longest a note let go under the sustain pedal keeps ringing (seconds). Some tracks press the pedal
 * once and never lift it: held to the song's end, thousands of notes would each sound for minutes
 * (and take minutes to render).
 */
export const PEDAL_HOLD_MAX_S = 6;

/** The notes of a song with their channel state applied, offs matched to ons (sustain pedal honoured). */
export function songNotes(song: MidiSong): Note[] {
  const prog = new Array(16).fill(0);
  const vol = new Array(16).fill(100);
  const expr = new Array(16).fill(127);
  const pan = new Array(16).fill(64);
  const bend = new Array(16).fill(0);
  const pedal = new Array(16).fill(false);
  const open = new Map<number, Note[]>();
  const held: Note[][] = Array.from({ length: 16 }, () => []);
  const notes: Note[] = [];
  const close = (n: Note, t: number) => {
    n.end = Math.max(n.start + 0.02, t);
  };
  /** Lets go of a channel's held notes at `t` (each at most PEDAL_HOLD_MAX_S past its own off). */
  const release = (ch: number, t: number, keep?: (n: Note) => boolean) => {
    const still: Note[] = [];
    for (const n of held[ch]) {
      if (keep?.(n)) still.push(n);
      else close(n, Math.min(t, n.end));
    }
    held[ch] = still;
  };
  for (const e of song.events) {
    if (notes.length >= MUSIC_MAX_NOTES) break;
    if (e.kind === 'program') prog[e.ch] = e.program;
    else if (e.kind === 'bend') bend[e.ch] = (e.value / 8192) * 2;
    else if (e.kind === 'cc') {
      if (e.cc === 7) vol[e.ch] = e.value;
      else if (e.cc === 11) expr[e.ch] = e.value;
      else if (e.cc === 10) pan[e.ch] = e.value;
      else if (e.cc === 64) {
        pedal[e.ch] = e.value >= 64;
        if (!pedal[e.ch]) release(e.ch, e.t);
      } else if (e.cc === 120 || e.cc === 123) {
        for (const [k, list] of open) if (k >> 7 === e.ch) for (const n of list) close(n, e.t);
        for (const k of [...open.keys()]) if (k >> 7 === e.ch) open.delete(k);
      }
    } else if (e.kind === 'on') {
      // The same key struck again stops the one the pedal still holds.
      if (held[e.ch].length) release(e.ch, e.t, (h) => h.note !== e.note);
      const n: Note = {
        ch: e.ch,
        note: e.note,
        vel: e.vel,
        start: e.t,
        end: Infinity,
        program: prog[e.ch],
        gain: (e.vel / 127) * (vol[e.ch] / 127) * (expr[e.ch] / 127),
        pan: pan[e.ch] / 127,
        bend: bend[e.ch],
      };
      const k = (e.ch << 7) | e.note;
      const list = open.get(k) ?? [];
      list.push(n);
      open.set(k, list);
      notes.push(n);
    } else if (e.kind === 'off') {
      const k = (e.ch << 7) | e.note;
      const list = open.get(k);
      const n = list?.shift();
      if (!n) continue;
      if (!list!.length) open.delete(k);
      if (pedal[e.ch]) {
        // Rings on until the pedal lifts, the key is struck again, or PEDAL_HOLD_MAX_S, whichever is first.
        n.end = e.t + PEDAL_HOLD_MAX_S;
        held[e.ch].push(n);
      } else close(n, e.t);
    }
  }
  // Still sounding at the end: let go there (drums ring out on their own anyway).
  for (const n of notes) if (!Number.isFinite(n.end)) n.end = Math.max(n.start + 0.05, song.duration);
  return notes;
}

// ── Timbres ──────────────────────────────────────────────────────────────────────────────────────

interface Timbre {
  harmonics: number[];
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  /** Seconds for the sustained level to halve (Infinity: holds). */
  halfLife: number;
  gain: number;
}

const T = (harmonics: number[], attack: number, decay: number, sustain: number, release: number, halfLife: number, gain = 1): Timbre => ({ harmonics, attack, decay, sustain, release, halfLife, gain });

/** One timbre per General MIDI family (program >> 3). */
const FAMILIES: Timbre[] = [
  T([1, 0.5, 0.3, 0.15, 0.08, 0.04], 0.005, 0.3, 0.5, 0.25, 1.2), // piano
  T([1, 0.3, 0.6, 0.1, 0.2], 0.002, 0.2, 0.3, 0.3, 0.6), // chromatic percussion
  T([1, 0.8, 0.6, 0.3, 0.4, 0.2, 0.2], 0.02, 0.05, 0.9, 0.08, Infinity, 0.8), // organ
  T([1, 0.6, 0.4, 0.25, 0.15, 0.1], 0.004, 0.25, 0.35, 0.2, 0.8), // guitar
  T([1, 0.7, 0.3, 0.15], 0.006, 0.2, 0.6, 0.12, 2, 1.2), // bass
  T([1, 0.5, 0.33, 0.25, 0.2, 0.16, 0.14], 0.12, 0.2, 0.85, 0.35, Infinity, 0.7), // strings
  T([1, 0.5, 0.33, 0.25, 0.2, 0.16], 0.15, 0.2, 0.85, 0.45, Infinity, 0.7), // ensemble
  T([1, 0.8, 0.6, 0.45, 0.3, 0.2], 0.05, 0.15, 0.8, 0.15, Infinity, 0.75), // brass
  T([1, 0.1, 0.5, 0.1, 0.3, 0.05], 0.04, 0.1, 0.85, 0.12, Infinity, 0.8), // reed
  T([1, 0.2, 0.05], 0.05, 0.1, 0.85, 0.15, Infinity, 0.9), // pipe
  T([1, 0.5, 0.33, 0.25, 0.2], 0.01, 0.15, 0.75, 0.15, Infinity, 0.7), // synth lead
  T([1, 0.4, 0.2, 0.1], 0.3, 0.3, 0.8, 0.6, Infinity, 0.7), // synth pad
  T([1, 0.3, 0.2, 0.1], 0.1, 0.3, 0.6, 0.5, 3, 0.7), // synth effects
  T([1, 0.5, 0.4, 0.2, 0.1], 0.004, 0.3, 0.3, 0.25, 0.7), // ethnic
  T([1, 0.2, 0.1], 0.002, 0.15, 0.2, 0.15, 0.3), // percussive
  T([1, 0.3], 0.05, 0.2, 0.5, 0.3, 1), // sound effects
];

const TABLE = 2048;
const tableCache = new Map<number, Float32Array>();
function waveTable(family: number): Float32Array {
  let t = tableCache.get(family);
  if (t) return t;
  const h = FAMILIES[family].harmonics;
  t = new Float32Array(TABLE);
  let peak = 0;
  for (let i = 0; i < TABLE; i++) {
    let v = 0;
    for (let k = 0; k < h.length; k++) v += h[k] * Math.sin((2 * Math.PI * (k + 1) * i) / TABLE);
    t[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i < TABLE; i++) t[i] /= peak || 1;
  tableCache.set(family, t);
  return t;
}

/** A small deterministic noise source (xorshift), so a render is the same every time. */
function noise(seed: number): () => number {
  let s = seed | 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2147483648 - 1;
  };
}

/** Adds one tonal note into the mix. */
function tone(n: Note, L: Float32Array, R: Float32Array, rate: number): void {
  const tim = FAMILIES[Math.max(0, Math.min(15, n.program >> 3))];
  const table = waveTable(Math.max(0, Math.min(15, n.program >> 3)));
  const freq = 440 * Math.pow(2, (n.note - 69 + n.bend) / 12);
  if (freq > rate / 2) return;
  const len = n.end - n.start;
  const total = Math.ceil((len + tim.release) * rate);
  const i0 = Math.floor(n.start * rate);
  const step = (freq / rate) * TABLE;
  const g = n.gain * tim.gain * 0.16;
  const gl = g * Math.cos((n.pan * Math.PI) / 2) * Math.SQRT2;
  const gr = g * Math.sin((n.pan * Math.PI) / 2) * Math.SQRT2;
  const relAt = Math.floor(len * rate);
  const att = Math.max(1, Math.floor(tim.attack * rate));
  const dec = Math.max(1, Math.floor(tim.decay * rate));
  const fall = Number.isFinite(tim.halfLife) ? Math.pow(0.5, 1 / (tim.halfLife * rate)) : 1;
  const rel = Math.max(1, Math.floor(tim.release * rate));
  let phase = 0;
  let level = 0;
  let relStep = 0;
  const mask = TABLE - 1;
  const stop = Math.min(total, L.length - i0);
  for (let i = 0; i < stop; i++) {
    if (i < relAt) {
      if (i < att) level = i / att;
      else if (i < att + dec) level = 1 - (1 - tim.sustain) * ((i - att) / dec);
      else if (i === att + dec) level = tim.sustain;
      else level *= fall;
    } else {
      if (i === relAt || relStep === 0) relStep = level / rel;
      level -= relStep;
      if (level <= 0) break;
    }
    const v = table[(phase | 0) & mask] * level;
    phase += step;
    if (phase >= TABLE) phase -= TABLE;
    const at = i0 + i;
    L[at] += v * gl;
    R[at] += v * gr;
  }
}

/** Adds one drum hit (General MIDI kit numbers, roughly) into the mix. */
function drum(n: Note, L: Float32Array, R: Float32Array, rate: number): void {
  const k = n.note;
  const rnd = noise(n.note * 7919 + Math.floor(n.start * 1000));
  const g = n.gain * 0.22;
  const gl = g * Math.cos((n.pan * Math.PI) / 2) * Math.SQRT2;
  const gr = g * Math.sin((n.pan * Math.PI) / 2) * Math.SQRT2;
  const kick = k === 35 || k === 36;
  const snare = k === 38 || k === 40 || k === 37 || k === 39;
  const hat = k === 42 || k === 44 || k === 46;
  const cymbal = k === 49 || k === 51 || k === 52 || k === 55 || k === 57 || k === 59;
  const tom = k === 41 || k === 43 || k === 45 || k === 47 || k === 48 || k === 50;
  const dur = kick ? 0.35 : snare ? 0.22 : hat ? (k === 46 ? 0.35 : 0.06) : cymbal ? 1.2 : tom ? 0.4 : 0.15;
  const n0 = Math.floor(n.start * rate);
  const total = Math.ceil(dur * rate);
  let phase = 0;
  let prev = 0;
  for (let i = 0; i < total; i++) {
    const at = n0 + i;
    if (at >= L.length) break;
    const t = i / rate;
    const env = Math.exp((-t * 5) / dur);
    let v: number;
    if (kick || tom) {
      const f0 = kick ? 110 : 90 + (k - 41) * 18;
      const f = f0 * (0.45 + 0.55 * Math.exp(-t * 18));
      phase += (2 * Math.PI * f) / rate;
      v = Math.sin(phase) * (kick ? 1.2 : 0.8);
    } else if (snare) {
      phase += (2 * Math.PI * 190) / rate;
      v = rnd() * 0.7 + Math.sin(phase) * 0.4 * Math.exp(-t * 30);
    } else {
      // Hats and cymbals: noise with its lows taken off.
      const x = rnd();
      v = (x - prev) * (cymbal ? 0.5 : 0.6);
      prev = x;
    }
    v *= env;
    L[at] += v * gl;
    R[at] += v * gr;
  }
}

/** Renders a song to stereo PCM. Loud songs are scaled down to fit, never clipped. */
export function renderSong(song: MidiSong, rate = MUSIC_RATE): MusicPcm {
  const job = startRender(song, rate);
  while (!job.step(Infinity));
  return job.result();
}

/**
 * The same render, a slice at a time: `step(budgetMs)` renders notes until the budget is spent and
 * says whether it's finished, so a page can spread a song over idle moments without a long task.
 */
export function startRender(song: MidiSong, rate = MUSIC_RATE): { step(budgetMs: number): boolean; result(): MusicPcm } {
  const notes = songNotes(song);
  let end = song.duration;
  for (const n of notes) end = Math.max(end, n.end + (n.ch === 9 ? 1.2 : FAMILIES[Math.max(0, Math.min(15, n.program >> 3))].release));
  const len = Math.max(1, Math.ceil(end * rate));
  const L = new Float32Array(len);
  const R = new Float32Array(len);
  let next = 0;
  let out: MusicPcm | null = null;
  const finish = (): MusicPcm => {
    let peak = 0;
    for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    if (peak > 0.9) {
      const s = 0.9 / peak;
      for (let i = 0; i < len; i++) {
        L[i] *= s;
        R[i] *= s;
      }
    }
    return { rate, left: L, right: R, duration: len / rate };
  };
  return {
    step(budgetMs) {
      if (out) return true;
      const t0 = performance.now();
      while (next < notes.length) {
        const n = notes[next++];
        if (n.gain > 0) {
          if (n.ch === 9) drum(n, L, R, rate);
          else tone(n, L, R, rate);
        }
        // Checked after every note: one note can be seconds of samples.
        if (performance.now() - t0 >= budgetMs) return false;
      }
      out = finish();
      return true;
    },
    result() {
      if (!out) throw new Error('render not finished');
      return out;
    },
  };
}
