/**
 * Item Charges Improved (hub plugin tictac7x-charges): the charges it writes at an item's bottom left, from the charges the
 * tape carries (`ich`, [config key, charges, ...] of those that changed: Anvil Reel) and which key each item reads
 * (chargesImproved.data.json, scripts/charges-improved-table.mjs). Its potion doses go the core Item Charges way (parse.ts).
 *
 * Pure, client-safe.
 */
import TABLE from './chargesImproved.data.json';

/** Item id -> its config key, or [key, fixed charges] for a form that always shows the same. */
const KEYS = TABLE as unknown as Readonly<Record<string, string | [string, number]>>;

/** The most keys folded (the plugin knows a few hundred items). */
const MAX_KEYS = 1000;

/** The plugin's colours: white, red when empty, grey when unknown (its defaults). */
export const IMPROVED_COLOURS = { normal: 0xffffff, empty: 0xff0000, unknown: 0x808080 } as const;

/** Folds one tick's `ich` into the charges known so far (a new map when anything changed). */
export function foldCharges(prev: ReadonlyMap<string, number>, ich: unknown): ReadonlyMap<string, number> {
  if (!Array.isArray(ich) || ich.length < 2) return prev;
  let next: Map<string, number> | null = null;
  for (let i = 0; i + 1 < ich.length && i < 2 * MAX_KEYS; i += 2) {
    const k = ich[i];
    const v = ich[i + 1];
    if (typeof k !== 'string' || !/^[a-z0-9_]{1,60}$/.test(k) || typeof v !== 'number' || !Number.isInteger(v)) continue;
    if (prev.get(k) === v) continue;
    if (!next) next = new Map(prev);
    if (next.has(k) || next.size < MAX_KEYS) next.set(k, v);
  }
  return next ?? prev;
}

/** The plugin's short form: -2 unlimited, -1 "?", 1.2K under 10,000, 12K, 1M. */
export function minifiedCharges(n: number): string {
  if (n === -2) return '∞';
  if (n === -1) return '?';
  if (n >= 1_000_000) return `${Math.trunc(n / 1_000_000)}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) {
    const tenth = Math.min(9, Math.trunc(((n % 1000) + 50) / 100));
    return `${Math.trunc(n / 1000)}${tenth > 0 ? `.${tenth}` : ''}K`;
  }
  return String(n);
}

/** What Item Charges Improved writes on item `id` (text and colour), or null when it writes nothing (no key, or charges never seen). */
export function improvedCharge(id: number, charges: ReadonlyMap<string, number> | undefined): { text: string; colour: number } | null {
  const e = KEYS[id];
  if (e === undefined) return null;
  let n: number | undefined;
  if (Array.isArray(e)) n = e[1];
  else n = charges?.get(e);
  if (n === undefined || n < -2) return null;
  return { text: minifiedCharges(n), colour: n === -1 ? IMPROVED_COLOURS.unknown : n === 0 ? IMPROVED_COLOURS.empty : IMPROVED_COLOURS.normal };
}
