/**
 * What a replay says to play, read from its frames' interface map (frame[5], see hud/state):
 *
 *   snd: [[id, delay, loops, srcX, srcY, range], ...]   sound effects that tick
 *        id      an index 4 sound effect
 *        delay   in client cycles (20 ms each), as the game queues them
 *        loops   times played (0 or 1 once)
 *        srcX/Y  -1 for a sound with no place (interface, your own); else world position in 1/128 tile
 *        range   area sounds: heard within this many tiles, fading with distance
 *   mus: [track, musicVol, soundVol, areaVol]           sent when any of it changes (carries over)
 *        track   an index 6 music track id, -1 for none
 *        volumes the client's volume settings. Read as a percentage (0-100). Values above 100 are the
 *                client's raw scales (0-127 effects, 0-255 music) and are scaled from those. The
 *                client's old five-step scale (0 loudest .. 4 off) can't be told apart from a quiet
 *                percentage by value alone, so a volume may also be sent as [value, scaleMax]:
 *                [2, 4] is that scale's middle step; [64, 127] half of 127.
 *
 * Everything is checked: counts per tick are capped, ids and numbers range-checked, anything else
 * dropped. Pure.
 */

/** Client cycle length: the unit of a sound's delay. */
export const SOUND_DELAY_UNIT_MS = 20;
/** Most sound effects read from one tick (the client queues at most 50). */
export const SOUNDS_PER_TICK_MAX = 50;
/** Highest effect id accepted (index 4 has ~13.7k groups; room for growth). */
export const SOUND_ID_MAX = 65_535;
/** Highest music track id accepted (index 6 has ~900). */
export const TRACK_ID_MAX = 65_535;
/** Longest delay honoured, in client cycles (5 s). */
export const SOUND_DELAY_MAX = 250;
/** Most plays of one effect honoured. */
export const SOUND_LOOPS_MAX = 50;
/** Farthest an area sound is heard, tiles. */
export const SOUND_RANGE_MAX = 64;
/** World coordinates in 1/128 tile stay under this (the world is under 16384 tiles wide). */
const WORLD_MAX = 16_384 * 128;

export interface SoundCue {
  /** Tick index it came from. */
  tick: number;
  /** Replay ms it starts at (its tick's time plus its delay). */
  at: number;
  id: number;
  loops: number;
  /** Area sounds: where (1/128 tile) and how far it carries (tiles). Null: heard at full sound volume. */
  area: { x: number; y: number; range: number } | null;
}

export interface MusicSetting {
  /** Replay ms this applies from. */
  at: number;
  /** Music track id, or -1 for none. */
  track: number;
  /** 0..1 each. */
  music: number;
  sound: number;
  areaSound: number;
}

export interface ReplaySound {
  cues: SoundCue[];
  /** Music and volume settings over time, in order; empty when the replay recorded none. */
  music: MusicSetting[];
  /** The recording player's position per tick (1/128 tile), NaN where unknown. */
  meX: Float64Array;
  meY: Float64Array;
  /** Tick times (ms). */
  times: Float64Array;
}

const int = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null);

/**
 * A volume setting as 0..1: a number read as a percentage (or, above 100, the client's 0-127 /
 * 0-255 scales), or [value, scaleMax]. A five-step scale ([v, 4]) runs loudest at 0 to off at 4,
 * the way the client's old setting did. Null when unreadable.
 */
export function readVolume(v: unknown): number | null {
  if (Array.isArray(v) && v.length === 2) {
    const max = int(v[1], 1, 255);
    const x = typeof v[0] === 'number' && Number.isFinite(v[0]) ? v[0] : null;
    if (max == null || x == null || x < 0 || x > max) return null;
    return max === 4 ? (4 - x) / 4 : x / max;
  }
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
  if (v <= 100) return v / 100;
  if (v <= 127) return v / 127;
  if (v <= 255) return v / 255;
  return null;
}

/** One `snd` entry, or null when it doesn't hold up. */
function readCue(e: unknown, tick: number, tickMs: number): SoundCue | null {
  if (!Array.isArray(e) || e.length < 3) return null;
  const id = int(e[0], 0, SOUND_ID_MAX);
  const delay = int(e[1], 0, 0x7fffffff);
  const loops = int(e[2], 0, 0x7fffffff);
  if (id == null || delay == null || loops == null) return null;
  const sx = e.length > 3 ? e[3] : -1;
  const sy = e.length > 4 ? e[4] : -1;
  const range = e.length > 5 ? int(e[5], 0, 255) : 0;
  let area: SoundCue['area'] = null;
  if (sx !== -1 || sy !== -1) {
    const x = int(sx, 0, WORLD_MAX);
    const y = int(sy, 0, WORLD_MAX);
    if (x == null || y == null || range == null) return null;
    area = { x, y, range: Math.min(range, SOUND_RANGE_MAX) };
  }
  return { tick, at: tickMs + Math.min(delay, SOUND_DELAY_MAX) * SOUND_DELAY_UNIT_MS, id, loops: Math.max(1, Math.min(loops, SOUND_LOOPS_MAX)), area };
}

type FrameLike = readonly unknown[];

/**
 * The sound a replay's frames describe (see the file comment). `tickTimes`: each tick's start in
 * replay ms as the playback times it (Playback.tickTime); without them tick i is at i * 600 ms.
 */
export function readReplaySound(frames: readonly FrameLike[], tickTimes?: ArrayLike<number>): ReplaySound {
  const n = frames.length;
  const cues: SoundCue[] = [];
  const music: MusicSetting[] = [];
  const meX = new Float64Array(n).fill(NaN);
  const meY = new Float64Array(n).fill(NaN);
  const times = new Float64Array(n);
  let cur: MusicSetting | null = null;
  let lastMs = 0;
  for (let i = 0; i < n; i++) {
    const f = frames[i];
    const given = tickTimes && i < tickTimes.length ? tickTimes[i] : i * 600;
    const ms = Math.max(lastMs, Number.isFinite(given) ? given : lastMs);
    times[i] = ms;
    lastMs = ms;
    const actors = Array.isArray(f?.[2]) ? (f[2] as unknown[]) : [];
    for (const a of actors) {
      if (Array.isArray(a) && a[0] === 'me' && typeof a[2] === 'number' && typeof a[3] === 'number') {
        meX[i] = a[2];
        meY[i] = a[3];
        break;
      }
    }
    const ui = f?.[5];
    if (!ui || typeof ui !== 'object' || Array.isArray(ui)) continue;
    const snd = (ui as Record<string, unknown>).snd;
    if (Array.isArray(snd)) {
      let kept = 0;
      for (const e of snd) {
        if (kept >= SOUNDS_PER_TICK_MAX) break;
        const c = readCue(e, i, ms);
        if (c) {
          cues.push(c);
          kept++;
        }
      }
    }
    const mus = (ui as Record<string, unknown>).mus;
    if (Array.isArray(mus) && mus.length >= 1) {
      const track = mus[0] === -1 || mus[0] == null ? -1 : int(mus[0], 0, TRACK_ID_MAX);
      const next: MusicSetting = {
        at: ms,
        track: track ?? cur?.track ?? -1,
        music: readVolume(mus[1]) ?? cur?.music ?? 1,
        sound: readVolume(mus[2]) ?? cur?.sound ?? 1,
        areaSound: readVolume(mus[3]) ?? cur?.areaSound ?? 1,
      };
      if (!cur || next.track !== cur.track || next.music !== cur.music || next.sound !== cur.sound || next.areaSound !== cur.areaSound) {
        // Two settings on one tick: the later wins.
        if (music.length && music[music.length - 1].at === ms) music.pop();
        music.push(next);
        cur = next;
      }
    }
  }
  // Fill unknown positions from the nearest known tick (before, else after).
  let last = -1;
  for (let i = 0; i < n; i++) {
    if (!Number.isNaN(meX[i])) last = i;
    else if (last >= 0) {
      meX[i] = meX[last];
      meY[i] = meY[last];
    }
  }
  const firstKnown = meX.findIndex((v) => !Number.isNaN(v));
  if (firstKnown > 0) for (let i = 0; i < firstKnown; i++) {
    meX[i] = meX[firstKnown];
    meY[i] = meY[firstKnown];
  }
  cues.sort((a, b) => a.at - b.at);
  return { cues, music, meX, meY, times };
}

/** Whether the replay carries anything to hear. */
export const hasSound = (s: ReplaySound): boolean => s.cues.length > 0 || s.music.some((m) => m.track >= 0);

/** The music and volume setting in force at replay ms `ms` (defaults: no track, full volumes). */
export function musicAt(s: ReplaySound, ms: number): MusicSetting {
  let out: MusicSetting = { at: 0, track: -1, music: 1, sound: 1, areaSound: 1 };
  for (const m of s.music) {
    if (m.at > ms) break;
    out = m;
  }
  return out;
}

/** The tick index at replay ms `ms` (binary search over the tick times). */
export function tickIndexAt(times: Float64Array, ms: number): number {
  let lo = 0;
  let hi = times.length - 1;
  if (hi < 0) return 0;
  if (ms <= times[0]) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The player's position at replay ms `ms`, between ticks in a straight line; null when never known. */
export function meAt(s: ReplaySound, ms: number): { x: number; y: number } | null {
  const n = s.times.length;
  if (!n || Number.isNaN(s.meX[0])) return null;
  const i = tickIndexAt(s.times, ms);
  if (i >= n - 1) return { x: s.meX[n - 1], y: s.meY[n - 1] };
  const a = s.times[i];
  const b = s.times[i + 1];
  const p = b > a ? Math.min(1, Math.max(0, (ms - a) / (b - a))) : 0;
  return { x: s.meX[i] + (s.meX[i + 1] - s.meX[i]) * p, y: s.meY[i] + (s.meY[i + 1] - s.meY[i]) * p };
}

/**
 * How loud an area sound is (0..1, before the area volume setting) with the player at `me`, the
 * client's way: straight-line steps east-west plus north-south, less one tile, falling off linearly
 * to silence at its range. 0 when out of range or when the player's place is unknown.
 */
export function areaFalloff(area: NonNullable<SoundCue['area']>, me: { x: number; y: number } | null): number {
  if (!me) return 0;
  const range = area.range * 128;
  if (range <= 0) return 0;
  const d = Math.max(0, Math.abs(area.x - me.x) + Math.abs(area.y - me.y) - 128);
  return d >= range ? 0 : (range - d) / range;
}

/** The effect ids and music tracks a replay plays (for prefetching). */
export function soundIds(s: ReplaySound): { effects: number[]; tracks: number[] } {
  const effects = [...new Set(s.cues.map((c) => c.id))].sort((a, b) => a - b);
  const tracks = [...new Set(s.music.map((m) => m.track).filter((t) => t >= 0))].sort((a, b) => a - b);
  return { effects, tracks };
}

/**
 * How loud a cue plays at replay ms `ms` under the recorded volume settings (0..1): its sound volume,
 * or for an area sound the area volume times its falloff. 0 for an area sound out of range when it
 * starts (the client drops those).
 */
export function cueGain(s: ReplaySound, cue: SoundCue, ms: number): number {
  const set = musicAt(s, ms);
  if (!cue.area) return set.sound;
  if (areaFalloff(cue.area, meAt(s, cue.at)) <= 0) return 0;
  return set.areaSound * areaFalloff(cue.area, meAt(s, Math.max(ms, cue.at)));
}

/** The replay ms the music run playing at `ms` began (consecutive settings with the same track). */
export function trackStartAt(s: ReplaySound, ms: number): number {
  const list = s.music;
  let i = -1;
  for (let k = 0; k < list.length && list[k].at <= ms; k++) i = k;
  if (i < 0) return 0;
  const track = list[i].track;
  while (i > 0 && list[i - 1].track === track) i--;
  return list[i].at;
}
