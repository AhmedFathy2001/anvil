/**
 * The viewer's sound settings, one set for the whole site in this browser (localStorage): master
 * volume and mute, the effects and music lane volumes, whether studio exports carry the music, and
 * (once they choose) whether replays play as their player heard them. Every live replay sound
 * follows them as they change.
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

/** Whether a replay plays as its player heard it: the viewer's own pick, else its owner's choice. */
export const resolveHeard = (prefs: Pick<SoundPrefs, 'heard'>, ownerHeard: boolean): boolean => prefs.heard ?? ownerHeard;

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

/** The prefs the game sound plays by: the stored ones, muted while silenced. The same object until either changes. */
export function getSoundPrefs(): SoundPrefs {
  const p = stored();
  if (!silenced || p.muted) return p;
  if (effective?.from !== p) effective = { from: p, out: { ...p, muted: true } };
  return effective.out;
}

export function setSoundPrefs(p: Partial<SoundPrefs>): void {
  current = parsePrefs({ ...stored(), ...p });
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Private mode or full: kept for this page only.
  }
  const now = getSoundPrefs();
  for (const cb of subs) cb(now);
}

/** Silence the game sound for this page (true) or give the viewer's own setting back (false). Never stored. */
export function silenceGameSound(on: boolean): void {
  if (silenced === on) return;
  silenced = on;
  const now = getSoundPrefs();
  for (const cb of subs) cb(now);
}

export function subscribeSoundPrefs(cb: (p: SoundPrefs) => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}
