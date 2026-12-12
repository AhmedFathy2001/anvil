/**
 * The listener's voice track levels (mic, PC audio): a volume and a mute each, kept in this browser
 * beside the game's own lanes (lib/replay3d/audio/prefs) and applied to every replay and stream the
 * same way. Pure apart from the storage; the parsing is tested.
 */
import { TRACK_VOLUME_MAX, type VoiceTrackKind } from './voiceRules';

export interface VoiceLevel {
  volume: number;
  muted: boolean;
}

export type VoiceLevels = Record<VoiceTrackKind, VoiceLevel>;

const KEY = 'anvil:replay-voice';
export const DEFAULT_VOICE_LEVELS: VoiceLevels = { mic: { volume: 1, muted: false }, pc: { volume: 0.8, muted: false } };

const lvl = (raw: unknown, d: VoiceLevel): VoiceLevel => {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    volume: typeof o.volume === 'number' && Number.isFinite(o.volume) ? Math.min(TRACK_VOLUME_MAX, Math.max(0, o.volume)) : d.volume,
    muted: typeof o.muted === 'boolean' ? o.muted : d.muted,
  };
};

export function parseVoiceLevels(raw: unknown): VoiceLevels {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return { mic: lvl(o.mic, DEFAULT_VOICE_LEVELS.mic), pc: lvl(o.pc, DEFAULT_VOICE_LEVELS.pc) };
}

/** A track's gain: 0 when muted. */
export const voiceLevel = (l: VoiceLevels, k: VoiceTrackKind): number => (l[k].muted ? 0 : l[k].volume);

let current: VoiceLevels | null = null;
const subs = new Set<(l: VoiceLevels) => void>();

export function getVoicePrefs(): VoiceLevels {
  if (current) return current;
  let stored: unknown = null;
  try {
    stored = typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(KEY) ?? 'null') : null;
  } catch {
    stored = null;
  }
  current = parseVoiceLevels(stored);
  return current;
}

export function setVoicePrefs(k: VoiceTrackKind, patch: Partial<VoiceLevel>): void {
  const cur = getVoicePrefs();
  current = parseVoiceLevels({ ...cur, [k]: { ...cur[k], ...patch } });
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Private mode or full: kept for this page only.
  }
  for (const cb of subs) cb(current);
}

export function subscribeVoicePrefs(cb: (l: VoiceLevels) => void): () => void {
  subs.add(cb);
  return () => subs.delete(cb);
}
