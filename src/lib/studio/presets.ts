/**
 * Effect presets: an effect's settings (its kind, look, length and ramps, not its place in time)
 * saved under a name in this browser, laid down again at the playhead. Pure: the studio does the
 * storage (localStorage, key PRESETS_KEY) through these.
 */
import { effectSpan, newEffectId, parseEffect, type Effect } from './effects';

export const PRESETS_KEY = 'anvil:studio:fx-presets:v1';
export const MAX_PRESETS = 30;
export const PRESET_NAME_MAX = 40;

export interface EffectPreset {
  name: string;
  /** The effect as saved, placed at 0 (its length kept). */
  fx: Effect;
}

/** An effect as a preset: moved to start at 0, without its id. */
export function presetOf(name: string, fx: Effect): EffectPreset {
  const span = effectSpan(fx);
  const moved: Effect = fx.kind === 'freeze' ? { ...fx, id: 'preset', at: 0 } : { ...fx, id: 'preset', from: 0, to: span.to - span.from };
  return { name: name.trim().slice(0, PRESET_NAME_MAX) || 'Preset', fx: moved };
}

/** A preset laid down at scene ms `at`, kept inside a clip ending at `outMs` (null when it can't fit). */
export function applyPreset(p: EffectPreset, at: number, outMs: number): Effect | null {
  const id = newEffectId();
  const t = Math.round(Math.max(0, at));
  if (p.fx.kind === 'freeze') return t <= outMs ? { ...p.fx, id, at: t } : null;
  const len = p.fx.to - p.fx.from;
  const from = Math.min(t, outMs - 200);
  if (from < 0) return null;
  return { ...p.fx, id, from, to: Math.min(outMs, from + len) };
}

/** Presets from untrusted JSON (what localStorage held). */
export function parsePresets(v: unknown): EffectPreset[] {
  if (!Array.isArray(v)) return [];
  const out: EffectPreset[] = [];
  for (const o of v.slice(0, MAX_PRESETS)) {
    if (!o || typeof o !== 'object') continue;
    const r = o as Record<string, unknown>;
    const fx = parseEffect(r.fx);
    if (!fx || typeof r.name !== 'string') continue;
    out.push(presetOf(r.name.replace(/[\u0000-\u001f\u007f]/g, ' '), fx));
  }
  return out;
}

/** The list with `p` added (a preset of the same name is replaced; the newest first). */
export function withPreset(list: readonly EffectPreset[], p: EffectPreset): EffectPreset[] {
  return [p, ...list.filter((x) => x.name !== p.name)].slice(0, MAX_PRESETS);
}
