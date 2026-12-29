// The player's own changes to the setup on the pre-trip card, as the short string every click carries:
// "weapon:26219,i4:385,i9:0" wears 26219, puts 385 in the fifth inventory slot and empties the tenth. PURE.
//
// The string says what each touched slot ENDS as, never a list of moves: the same picks give the same
// setup however they were made, and a slot changed twice is one entry.

import type { InvItem } from './guideTiers';

export const INV_SLOTS = 28;

export interface TripEdits {
  /** Equipment slot → item id. */
  gear: Record<string, number>;
  /** Inventory slot (0 to 27) → item id, 0 for emptied. */
  inv: Record<number, number>;
}

export type Cell = InvItem | null;

export function parseEdits(s: string | undefined): TripEdits {
  const out: TripEdits = { gear: {}, inv: {} };
  for (const part of (s ?? '').split(',').slice(0, 14 + INV_SLOTS)) {
    const m = /^(?:([a-z]{3,7})|i(\d{1,2})):(\d{1,6})$/.exec(part);
    if (!m) continue;
    const id = Number(m[3]);
    if (m[1]) out.gear[m[1]] = id;
    else if (Number(m[2]) < INV_SLOTS) out.inv[Number(m[2])] = id;
  }
  return out;
}

export const editsArg = (e: TripEdits): string => [...Object.entries(e.gear).map(([k, v]) => `${k}:${v}`), ...Object.entries(e.inv).map(([k, v]) => `i${k}:${v}`)].join(',');

export const hasEdits = (e: TripEdits): boolean => Object.keys(e.gear).length + Object.keys(e.inv).length > 0;

/** `swap` with one inventory slot set (0 empties it). */
export function putAt(swap: string | undefined, slot: number, id: number): string {
  const e = parseEdits(swap);
  return editsArg({ ...e, inv: { ...e.inv, [slot]: id } });
}

/** `swap` with two inventory slots exchanged, `cells` being what they hold now. */
export function swapSlots(swap: string | undefined, cells: readonly (Pick<InvItem, 'id'> | null)[], a: number, b: number): string {
  return putAt(putAt(swap, a, cells[b]?.id ?? 0), b, cells[a]?.id ?? 0);
}

const full = (cells: readonly Cell[]): Cell[] => Array.from({ length: INV_SLOTS }, (_, i) => cells[i] ?? null);

/** The inventory with the changes in place. A stack moved keeps its count. */
export function applyInv(cells: readonly Cell[], inv: TripEdits['inv']): Cell[] {
  const out = full(cells);
  const stack = new Map(out.filter((c): c is InvItem => !!c && (c.q ?? 1) > 1).map((c) => [c.id, c.q!]));
  for (const [slot, id] of Object.entries(inv)) out[Number(slot)] = id ? { id, ...(stack.has(id) ? { q: stack.get(id)! } : {}) } : null;
  return out;
}

/**
 * A rebuilt inventory with each kept item back in the slot the player gave it: what stood there takes
 * the kept item's place, so nothing the rebuild packed is lost.
 */
export function keepPlaces(cells: readonly Cell[], inv: TripEdits['inv']): Cell[] {
  const out = full(cells);
  const fixed = new Set<number>();
  for (const [k, id] of Object.entries(inv)) {
    const slot = Number(k);
    fixed.add(slot);
    if (!id) {
      out[slot] = null;
      continue;
    }
    if (out[slot]?.id === id) continue;
    const from = out.findIndex((c, i) => c?.id === id && !fixed.has(i) && inv[i] !== id);
    const was = out[slot];
    out[slot] = from >= 0 ? out[from] : { id };
    if (from >= 0) out[from] = was;
  }
  return out;
}
