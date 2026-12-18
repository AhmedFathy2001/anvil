/**
 * What a replay says to play, read from its frames' interface map (frame[5], see hud/state), as the
 * plugin records it:
 *
 *   snd: [[id, delay, loops, srcX, srcY, range, muted], ...]   sound effects that tick (64 at most)
 *        id      an index 4 sound effect
 *        delay   the game's delay for it, in client cycles (20 ms each)
 *        loops   0: not known (played once)
 *        srcX/Y  -1 for a sound with no place (interface, your own); else the world position of the
 *                tile's middle in 1/128 tile
 *        range   area sounds: heard within this many tiles, fading with distance
 *        muted   1: a RuneLite plugin muted it (the Music plugin's mutes), so the player didn't hear it;
 *                left off otherwise (and on older tapes). Silent when heard as the player heard it.
 *   mus: [track, music, sound, area, master]           sent when any of it changes (carries over)
 *        track   varp 3883: the row of the game's music table playing, -1 for none (mapped to its
 *                index 6 track through MUSIC_TRACK_ROWS)
 *        music   the client's music volume, 0-255
 *        sound   its sound effect volume, 0-127
 *        area    its area sound volume, 0-127
 *        master  varp 3796, the master volume slider, 0-100
 *
 * The volumes only apply when a replay is heard "as the player heard it" (ReplaySound.heard);
 * otherwise everything plays at full volume. Everything is checked: counts per tick are capped, ids
 * and numbers range-checked, anything else dropped. Pure.
 */

import { MUSIC_TRACK_ROWS } from './musicTracks';

/** Client cycle length: the unit of a sound's delay. */
export const SOUND_DELAY_UNIT_MS = 20;
/** Most sound effects read from one tick (the plugin keeps 64). */
export const SOUNDS_PER_TICK_MAX = 64;
/** Highest effect id accepted (index 4 has ~13.7k groups; room for growth). */
export const SOUND_ID_MAX = 65_535;
/** Highest music table row accepted (rows run to ~17k). */
export const TRACK_ROW_MAX = 1 << 20;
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
  /** RuneLite muted it for the player (snd's 7th element): silent when heard as they heard it. */
  muted?: true;
}

export interface MusicSetting {
  /** Replay ms this applies from. */
  at: number;
  /** Music track id (index 6), or -1 for none. */
  track: number;
  /** The recorded volume settings, 0..1 each. */
  music: number;
  sound: number;
  areaSound: number;
  master: number;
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
  /** Play at the recorded volume settings (as the player heard it) rather than full volume. */
  heard: boolean;
  /** Leave out the sounds RuneLite muted for the player even when not `heard` (a viewer took over from following them, prefs.ts). */
  dropMuted?: boolean;
}

const int = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null);

/** Row -> track maps, per pairs list read (the bundled table, and a build's own when fetched). */
const rowTrackMaps = new WeakMap<readonly number[], Map<number, number>>();

/**
 * The index 6 track a music table row (varp 3883) plays, or -1 for none or a row not known. `rows`:
 * the recording's build's music table as [row, track] pairs (audio/musicRows), else the bundled one.
 */
export function trackOfRow(row: number, rows: readonly number[] = MUSIC_TRACK_ROWS): number {
  let map = rowTrackMaps.get(rows);
  if (!map) {
    map = new Map();
    for (let i = 0; i + 1 < rows.length; i += 2) map.set(rows[i], rows[i + 1]);
    rowTrackMaps.set(rows, map);
  }
  return map.get(row) ?? -1;
}

/** A volume setting on a 0..`max` scale as 0..1; null when it isn't one. */
export function readVolume(v: unknown, max: number): number | null {
  const x = int(v, 0, max);
  return x == null ? null : x / max;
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
  const cue: SoundCue = { tick, at: tickMs + Math.min(delay, SOUND_DELAY_MAX) * SOUND_DELAY_UNIT_MS, id, loops: Math.max(1, Math.min(loops, SOUND_LOOPS_MAX)), area };
  if (e.length > 6 && e[6] === 1) cue.muted = true;
  return cue;
}

type FrameLike = readonly unknown[];

/**
 * The sound a replay's frames describe (see the file comment). `tickTimes`: each tick's start in
 * replay ms as the playback times it (Playback.tickTime); without them tick i is at i * 600 ms.
 * `musicRows`: the recording's build's music table (ReplayCache.musicRows), else the bundled one.
 */
export function readReplaySound(frames: readonly FrameLike[], tickTimes?: ArrayLike<number>, musicRows?: readonly number[] | null): ReplaySound {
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
      const row = int(mus[0], -1, TRACK_ROW_MAX);
      const next: MusicSetting = {
        at: ms,
        track: row == null ? (cur?.track ?? -1) : trackOfRow(row, musicRows ?? undefined),
        music: readVolume(mus[1], 255) ?? cur?.music ?? 1,
        sound: readVolume(mus[2], 127) ?? cur?.sound ?? 1,
        areaSound: readVolume(mus[3], 127) ?? cur?.areaSound ?? 1,
        master: readVolume(mus[4], 100) ?? cur?.master ?? 1,
      };
      if (!cur || next.track !== cur.track || next.music !== cur.music || next.sound !== cur.sound || next.areaSound !== cur.areaSound || next.master !== cur.master) {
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
  return { cues, music, meX, meY, times, heard: false };
}

/** Whether the replay carries anything to hear. */
export const hasSound = (s: ReplaySound): boolean => s.cues.length > 0 || s.music.some((m) => m.track >= 0);

/**
 * The music track and the volumes it plays at, at replay ms `ms` (defaults: no track, full volumes).
 * Heard as the player heard it (`s.heard`), each volume is the recorded setting times the master
 * volume; otherwise all are full, whatever the player had them at.
 */
export function musicAt(s: ReplaySound, ms: number): MusicSetting {
  let set: MusicSetting | null = null;
  for (const m of s.music) {
    if (m.at > ms) break;
    set = m;
  }
  return heardAt(set, s.heard);
}

/** A recorded setting's volumes as played: the recorded ones times master when heard, else full. */
export function heardAt(set: MusicSetting | null, heard: boolean): MusicSetting {
  const base = set ?? { at: 0, track: -1, music: 1, sound: 1, areaSound: 1, master: 1 };
  if (!heard) return { ...base, music: 1, sound: 1, areaSound: 1, master: 1 };
  return { ...base, music: base.music * base.master, sound: base.sound * base.master, areaSound: base.areaSound * base.master, master: 1 };
}

/**
 * Whether the player's game sound was off at replay ms `ms`, as recorded: their sound effects and area
 * sounds both at 0, or their master volume at 0 (the music doesn't count: the site's is a stand-in).
 * False before any setting and on tapes that recorded none.
 */
export function playerQuietAt(s: ReplaySound, ms: number): boolean {
  const set = recordedAt(s, ms);
  return !!set && (set.master <= 0 || (set.sound <= 0 && set.areaSound <= 0));
}

/** The setting recorded at `ms` (the first one before it), null when none was. */
function recordedAt(s: ReplaySound, ms: number): MusicSetting | null {
  let set: MusicSetting | null = null;
  for (const m of s.music) {
    if (m.at > ms) break;
    set = m;
  }
  return set ?? s.music[0] ?? null;
}

/** What the player heard at `ms`: their effects, area sound and music volumes times master (0..1); full when none was recorded. */
export function playerLevelsAt(s: ReplaySound, ms: number): { effects: number; area: number; music: number } {
  const set = heardAt(recordedAt(s, ms), true);
  return { effects: set.sound, area: set.areaSound, music: set.music };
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
 * How loud a cue plays at replay ms `ms` (0..1): its sound volume (see musicAt),
 * or for an area sound the area volume times its falloff. 0 for an area sound out of range when it
 * starts (the client drops those).
 */
export function cueGain(s: ReplaySound, cue: SoundCue, ms: number): number {
  if (cue.muted && (s.heard || s.dropMuted)) return 0;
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
