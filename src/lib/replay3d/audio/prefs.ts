/**
 * The viewer's sound settings, one set for the whole site in this browser (localStorage): master
 * volume and mute, the effects and music lane volumes, whether studio exports carry the music, and
 * (once they choose) whether replays play as their player heard them. Every live replay sound
 * follows them as they change. Until the viewer touches them, a replay starts at its player's own
 * in-game volumes (see `follow`).
 */
import { DEFAULT_MIX, type AudioMix } from './engine';

export interface SoundPrefs extends AudioMix {
  /** Put the music into studio exports. */
  musicInExport: boolean;
  /** Hear replays at the volumes their player had set in game; null until the viewer picks, when each replay's owner's choice applies. */
  heard: boolean | null;
}

const KEY = 'anvil:replay-sound';
export const DEFAULT_PREFS: SoundPrefs = { ...DEFAULT_MIX, musicInExport: true, heard: null };
export const LANE_MAX = 1.5;

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** Prefs from stored JSON, every field checked (anything off falls back to its default). */
export function parsePrefs(raw: unknown): SoundPrefs {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    master: num(o.master, 0, 1, DEFAULT_PREFS.master),
    muted: typeof o.muted === 'boolean' ? o.muted : DEFAULT_PREFS.muted,
    effects: num(o.effects, 0, LANE_MAX, DEFAULT_PREFS.effects),
    area: num(o.area, 0, LANE_MAX, DEFAULT_PREFS.area),
    music: num(o.music, 0, LANE_MAX, DEFAULT_PREFS.music),
    effectsMuted: o.effectsMuted === true,
    areaMuted: o.areaMuted === true,
    musicMuted: o.musicMuted === true,
    musicInExport: typeof o.musicInExport === 'boolean' ? o.musicInExport : DEFAULT_PREFS.musicInExport,
    heard: typeof o.heard === 'boolean' ? o.heard : null,
  };
}

/** Whether a replay plays as its player heard it: the viewer's own pick, else yes. */
export const resolveHeard = (prefs: Pick<SoundPrefs, 'heard'>): boolean => prefs.heard ?? true;

/** The player's effects, area sound and music levels as heard (0..1, their master volume in each). */
export interface PlayerLevels {
  effects: number;
  area: number;
  music: number;
}
const FULL: PlayerLevels = { effects: 1, area: 1, music: 1 };

let current: SoundPrefs | null = null;
const subs = new Set<(p: SoundPrefs) => void>();

/**
 * Silenced for this page only, never stored: the live page's own video has the stage (components/liveLayer),
 * so the 3D game sound stops under it. Lifting it gives back exactly what the viewer had.
 */
let silenced = false;
let effective: { from: SoundPrefs; out: SoundPrefs } | null = null;

function stored(): SoundPrefs {
  if (current) return current;
  let raw: unknown = null;
  try {
    raw = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(KEY) ?? 'null') : null;
  } catch {
    raw = null;
  }
  current = parsePrefs(raw);
  return current;
}

/**
 * Following the player's sound, for this view only (never stored): a replay or stream starts at the volumes its
 * player had set in game (heard as they heard it) and muted while their game sound was off, following their
 * changes as it plays, until the viewer touches a sound control (setSoundPrefs). A viewer who saved "As the
 * player heard it" off never follows. `known`: the replay recorded the player's settings (older tapes didn't:
 * nothing to follow); `quiet`: at this moment their sound effects and area sounds were both at 0, or their
 * master volume was; `levels`: what they heard at this moment.
 *
 * Taking over never jumps: the levels heard at that moment stay as the view's base (`base`: the viewer's lanes
 * play on top of them, no longer following the player), and a mute heard then stays (`muted`) until the viewer
 * unmutes. Only the viewer's own change applies on top. A player who was quiet: the mute holds and the base is
 * full, so turning the sound on plays everything. Picking "As the player heard it" either way drops the base.
 */
const follow: { on: boolean; known: boolean; quiet: boolean; levels: PlayerLevels; base: PlayerLevels | null; muted: boolean } = {
  on: true,
  known: false,
  quiet: false,
  levels: FULL,
  base: null,
  muted: false,
};

/** Whether the sound follows the player now (see `follow`). */
export function followingPlayer(): boolean {
  return follow.on && follow.known && stored().heard !== false;
}

/** The prefs the game sound plays by: the stored ones, muted while silenced or while following a player whose sound was off. The same object until any changes. */
export function getSoundPrefs(): SoundPrefs {
  const p = stored();
  const mute = silenced || follow.muted || (follow.quiet && followingPlayer());
  if (!mute || p.muted) return p;
  if (effective?.from !== p) effective = { from: p, out: { ...p, muted: true } };
  return effective.out;
}

const notify = () => {
  const now = getSoundPrefs();
  for (const cb of subs) cb(now);
};

/** A replay or stream opened: follow its player again (`known`: it recorded their settings), whatever the viewer did in the last one. */
export function startFollowingPlayer(known: boolean, quiet: boolean, levels: PlayerLevels = FULL): void {
  follow.on = true;
  follow.known = known;
  follow.quiet = quiet;
  follow.levels = levels;
  follow.base = null;
  follow.muted = false;
  effective = null;
  notify();
}

/** The player's sound as it plays (see `follow`); only a change of `known` or `quiet` tells anyone. */
export function setPlayerSound(known: boolean, quiet: boolean, levels: PlayerLevels = FULL): void {
  follow.levels = levels;
  if (follow.known === known && follow.quiet === quiet) return;
  follow.known = known;
  follow.quiet = quiet;
  effective = null;
  notify();
}

/**
 * The base levels a view plays the viewer's lanes over after they took over from following the player (see
 * `follow`); null while following, when the viewer never followed, or once they picked "As the player heard it".
 */
export function takeoverLevels(): PlayerLevels | null {
  return follow.on ? null : follow.base;
}

/** The viewer changed their sound: it stops following the player for this view, from the levels they were hearing. */
export function setSoundPrefs(p: Partial<SoundPrefs>): void {
  if (followingPlayer()) {
    follow.base = follow.quiet ? FULL : { ...follow.levels };
    follow.muted = follow.quiet;
  }
  follow.on = false;
  if ('heard' in p) follow.base = null;
  if ('muted' in p) follow.muted = false;
  effective = null;
  current = parsePrefs({ ...stored(), ...p });
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Private mode or full: kept for this page only.
  }
  notify();
}

/** Silence the game sound for this page (true) or give the viewer's own setting back (false). Never stored. */
export function silenceGameSound(on: boolean): void {
  if (silenced === on) return;
  silenced = on;
  effective = null;
  notify();
}

export function subscribeSoundPrefs(cb: (p: SoundPrefs) => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}
