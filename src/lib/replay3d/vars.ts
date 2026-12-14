/**
 * The game's variables a recording carries (`vb`), for the locs that change with them (multilocs: a loc
 * type whose `transforms` pick another type by a varbit or varp). Each player's chest in the Tombs of
 * Amascut's reward room is one (closed, yours with the key, opened, the purple sarcophagus), and so is
 * much of every raid room. Without the values every multiloc showed its first variant.
 *
 * The plugin sends `vb` when any value changes: the whole list, flat [key, value, ...], a key being a
 * varbit id, or ~id (negative) for a varp, the vars of the multilocs in the loaded scene plus the
 * house's building mode. Older recordings have none: everything stays as before (every var 0).
 */
import type { LocType } from './rs/config/loctype/LocType';
import type { VarManager } from './rs/config/vartype/VarManager';

/** The house's building mode (RuneLite Varbits.BUILDING_MODE): 1 while the owner builds. */
export const BUILDING_MODE_VARBIT = 2176;

/** A var's key: a varbit id, or ~id (negative) for a varp. */
export type VarKey = number;

/** Parses a frame's `vb` ([key, value] flattened), at most 2000 pairs; bad pairs left out. */
export function parseVars(v: unknown): [VarKey, number][] {
  if (!Array.isArray(v)) return [];
  const out: [VarKey, number][] = [];
  for (let i = 0; i + 1 < v.length && out.length < 2000; i += 2) {
    const k = v[i];
    const n = v[i + 1];
    if (!Number.isInteger(k) || !Number.isInteger(n) || k > 0xffff || k < -0x10000) continue;
    out.push([k as number, n as number]);
  }
  return out;
}

type FrameLike = readonly unknown[];
const uiOf = (f: FrameLike) => {
  const ui = f[5] as { vb?: unknown } | null | undefined;
  return ui && typeof ui === 'object' && 'vb' in ui ? ui : null;
};

/** The vars in force at each tick (the last `vb` at or before it; null before the first). */
export function varsByTick(frames: readonly FrameLike[]): (readonly [VarKey, number][] | null)[] {
  const out: (readonly [VarKey, number][] | null)[] = [];
  let cur: [VarKey, number][] | null = null;
  for (const f of frames) {
    const ui = uiOf(f);
    if (ui) cur = parseVars(ui.vb);
    out.push(cur);
  }
  return out;
}

/** Every var the recording gives a value for at some tick. */
export function recordedVarKeys(frames: readonly FrameLike[]): Set<VarKey> {
  const out = new Set<VarKey>();
  for (const f of frames) {
    const ui = uiOf(f);
    if (ui) for (const [k] of parseVars(ui.vb)) out.add(k);
  }
  return out;
}

/** Whether the recording says the house was in building mode at some tick (its hotspots then show). */
export function buildingModeSeen(frames: readonly FrameLike[]): boolean {
  for (const f of frames) {
    const ui = uiOf(f);
    if (ui && parseVars(ui.vb).some(([k, n]) => k === BUILDING_MODE_VARBIT && n !== 0)) return true;
  }
  return false;
}

/**
 * Puts a tick's vars in force: every var back to 0, then the list's values. Returns whether anything
 * the list sets differs from what was in force (the multilocs need resolving again).
 */
export function applyVars(vm: VarManager, list: readonly (readonly [VarKey, number])[] | null): boolean {
  const before = vm.values.slice();
  vm.clear();
  for (const [k, n] of list ?? []) {
    try {
      if (k < 0) vm.setVarp(~k, n);
      else vm.setVarbit(k, n);
    } catch {
      // A varbit the cache doesn't define: left at 0.
    }
  }
  const after = vm.values;
  for (let i = 0; i < after.length; i++) if (after[i] !== before[i]) return true;
  return false;
}

/** The var a multiloc's variant is picked by, or null when it is not one. */
export function locVarKey(t: LocType): VarKey | null {
  if (!t.transforms) return null;
  if (t.transformVarbit >= 0) return t.transformVarbit;
  if (t.transformVarp >= 0) return ~t.transformVarp;
  return null;
}

/** Whether a multiloc's variant changes with a var the recording carries. */
export function locVaries(t: LocType, recorded: ReadonlySet<VarKey> | null | undefined): boolean {
  if (!recorded?.size) return false;
  const k = locVarKey(t);
  return k !== null && recorded.has(k);
}

/** Every loc type a multiloc can turn into (each once; none for a plain loc). */
export function locVariants(t: LocType): number[] {
  return t.transforms ? [...new Set(t.transforms.filter((id) => id >= 0))] : [];
}

/**
 * A house hotspot (a chair space, a rug space): an empty spot furniture is built in, whose only option
 * is Build. They are plain locs in the house's room templates, but the client shows their ghosts only
 * in building mode (session 13's house, against the real client's frames: no ghost anywhere, while ours
 * drew every one); what takes them away out of it isn't in the recording, so they are left out of the
 * map unless the recording says the house was in building mode.
 */
export function isBuildHotspot(t: LocType): boolean {
  if (t.transforms) return false;
  const a = t.actions;
  if (!!a && a[4] === 'Build' && !a[0] && !a[1] && !a[2] && !a[3]) return true;
  // A garden's theme paths (the pale paving a formal garden's Theme space lays down): ghosts with no option
  // of their own, the Build being on the room's one Theme space. In build 2796 the only locs named "... space"
  // with no option at all are these seven.
  return (!a || a.every((x) => !x)) && /\bspace$/i.test(t.name ?? '');
}
