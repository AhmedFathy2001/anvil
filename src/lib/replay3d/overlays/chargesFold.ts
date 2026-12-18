/**
 * Item Charges Improved's charges on the tape (`ich`: [config key, charges, ...] of the keys that changed, Anvil Reel):
 * the checks and the fold every reader uses, bounded whatever a tape holds. No item table here (overlays/chargesImproved
 * has it): the server folds and cleans with this alone.
 *
 * Pure, client-safe.
 */

/** The most keys kept (the plugin knows a few hundred items). */
export const MAX_CHARGE_KEYS = 1000;

const KEY = /^[a-z0-9_]{1,60}$/;
const MAX_CHARGES = 2_000_000_000;

const valid = (k: unknown, v: unknown): k is string => typeof k === 'string' && KEY.test(k) && typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= MAX_CHARGES;

/**
 * Folds one tick's `ich` into `into`, in place: only well-formed pairs, at most MAX_CHARGE_KEYS keys (a new key past
 * that is dropped), at most that many pairs read. Returns whether anything changed.
 */
export function foldChargesInto(into: Map<string, number>, ich: unknown): boolean {
  if (!Array.isArray(ich)) return false;
  let changed = false;
  const n = Math.min(ich.length, 2 * MAX_CHARGE_KEYS);
  for (let i = 0; i + 1 < n; i += 2) {
    const k = ich[i];
    const v = ich[i + 1];
    if (!valid(k, v) || into.get(k) === v) continue;
    if (!into.has(k) && into.size >= MAX_CHARGE_KEYS) continue;
    into.set(k, v);
    changed = true;
  }
  return changed;
}

/** Folds one tick's `ich` into the charges known so far: the same map when nothing changed, else a new one. */
export function foldCharges(prev: ReadonlyMap<string, number>, ich: unknown): ReadonlyMap<string, number> {
  if (!Array.isArray(ich) || ich.length < 2) return prev;
  const next = new Map(prev);
  return foldChargesInto(next, ich) ? next : prev;
}

/** The charges as the tape writes them ([key, charges, ...]). */
export const chargesList = (m: ReadonlyMap<string, number>): (string | number)[] => [...m].flat();

/**
 * A recorded `ich` as kept: its well-formed pairs only, a key once (the last), at most MAX_CHARGE_KEYS. The same array
 * when it already was; null when it isn't a list or keeps nothing.
 */
export function cleanCharges(v: unknown): unknown[] | null {
  if (!Array.isArray(v)) return null;
  const m = new Map<string, number>();
  foldChargesInto(m, v);
  if (!m.size) return null;
  const out = chargesList(m);
  return out.length === v.length && out.every((x, i) => x === v[i]) ? v : out;
}
