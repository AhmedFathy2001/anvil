/**
 * A viewer's own choices for the plugins a replay redraws, kept in this browser: all plugin overlays
 * on or off, the plugins hidden one by one, and the Look (as the player's client drew it, or the
 * game's standard). They only ever hide; what the player's client had off is never drawn. Pure.
 */
import { normalizePluginIds } from './overlays/catalog';

export type LookChoice = 'recorded' | 'standard';

export interface PluginPrefs {
  on: boolean;
  hidden: string[];
  look: LookChoice;
}

export const PLUGIN_PREFS_KEY = 'anvil.replay.plugins';
export const DEFAULT_PLUGIN_PREFS: PluginPrefs = { on: true, hidden: [], look: 'recorded' };

/** From storage (untrusted): the defaults for anything missing or unreadable. */
export function parsePluginPrefs(raw: string | null | undefined): PluginPrefs {
  if (!raw) return DEFAULT_PLUGIN_PREFS;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return DEFAULT_PLUGIN_PREFS;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return DEFAULT_PLUGIN_PREFS;
  const o = v as Record<string, unknown>;
  return { on: o.on !== false, hidden: normalizePluginIds(o.hidden), look: o.look === 'standard' ? 'standard' : 'recorded' };
}

export function serializePluginPrefs(p: PluginPrefs): string {
  return JSON.stringify({ on: p.on, hidden: normalizePluginIds(p.hidden), look: p.look });
}

/** One plugin shown or hidden. */
export function toggleHidden(p: PluginPrefs, id: string, show: boolean): PluginPrefs {
  const hidden = show ? p.hidden.filter((x) => x !== id) : p.hidden.includes(id) ? p.hidden : [...p.hidden, id];
  return { ...p, hidden };
}
