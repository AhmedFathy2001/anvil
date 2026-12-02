/**
 * A competitive run's kit for the leaderboard (components/board/CompeteStandings): the gear worn or
 * held with what each item counted for (lib/gearWorth) at the prices of the tile's opening
 * (lib/frozenPrices), the supplies brought, and what was eaten and drunk, counted per item. Pure: the
 * names and prices come in (lib/gearRules GearLookup).
 */
import { type Encounter, type GearLookup, parseEncounter } from '@/lib/gearRules';
import { worthNotes } from '@/lib/gearWorth';

export interface KitItem {
  id: number;
  name: string;
  /** What it counted for (lib/gearWorth): its GE price, or its tradeable base and kit; null = no market price. */
  gp: number | null;
  /** How it was priced, plain ("priced as Abyssal whip plus Volcanic whip mix", "kit not counted"); gear only. */
  notes?: string[];
}

export interface KitUse {
  id: number;
  name: string;
  n: number;
}

export interface Kit {
  gear: KitItem[];
  supplies: KitItem[];
  eaten: KitUse[];
  drunk: KitUse[];
  /** False when prices couldn't be read: then a missing price isn't "untradeable". */
  priced?: boolean;
  /** False when no prices were saved before the tile opened: every item is at today's price. */
  frozen?: boolean;
}

const nameOf = (id: number, look: GearLookup) => look.name(id) ?? `Item ${id}`;

const item = (id: number, look: GearLookup): KitItem => ({ id, name: nameOf(id, look), gp: look.price(id) ?? null });

/** A gear item at what it counted for, with how it was priced. */
function gearItem(id: number, look: GearLookup, live: boolean): KitItem {
  if (!look.worth) return item(id, look);
  const w = look.worth(id);
  // "No market price" is what the price column says for it already.
  const notes = w.how === 'none' ? [] : worthNotes(w, (x) => nameOf(x, look), { live });
  return { id, name: nameOf(id, look), gp: w.how === 'none' ? null : w.gp, ...(notes.length ? { notes } : {}) };
}

function uses(ids: number[] | undefined, look: GearLookup): KitUse[] {
  const n = new Map<number, number>();
  for (const id of ids ?? []) n.set(id, (n.get(id) ?? 0) + 1);
  return [...n].map(([id, c]) => ({ id, name: look.name(id) ?? `Item ${id}`, n: c })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

/**
 * The kit from a stored encounter (JSON or parsed); null when there is none. Dearest gear first.
 * `liveNotes` false: the whole kit is at today's prices (no snapshot before the tile opened), said
 * once for the kit rather than on every item.
 */
export function kitOf(raw: unknown, look: GearLookup, liveNotes = true): Kit | null {
  let v = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const enc: Encounter | null = parseEncounter(v);
  if (!enc) return null;
  const gear = [...new Set(enc.g)].map((id) => gearItem(id, look, liveNotes)).sort((a, b) => (b.gp ?? 0) - (a.gp ?? 0) || a.name.localeCompare(b.name));
  const supplies = [...new Set(enc.s ?? [])].map((id) => item(id, look)).sort((a, b) => a.name.localeCompare(b.name));
  return { gear, supplies, eaten: uses(enc.e, look), drunk: uses(enc.d, look) };
}
