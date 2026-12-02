/**
 * A competitive run's kit for the leaderboard (components/board/CompeteStandings): the gear worn or
 * held with prices, the supplies brought, and what was eaten and drunk, counted per item. Pure: the
 * names and prices come in (lib/gearRules GearLookup).
 */
import { type Encounter, type GearLookup, parseEncounter } from '@/lib/gearRules';

export interface KitItem {
  id: number;
  name: string;
  /** GE price; null = untradeable. */
  gp: number | null;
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
}

const item = (id: number, look: GearLookup): KitItem => ({ id, name: look.name(id) ?? `Item ${id}`, gp: look.price(id) ?? null });

function uses(ids: number[] | undefined, look: GearLookup): KitUse[] {
  const n = new Map<number, number>();
  for (const id of ids ?? []) n.set(id, (n.get(id) ?? 0) + 1);
  return [...n].map(([id, c]) => ({ id, name: look.name(id) ?? `Item ${id}`, n: c })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

/** The kit from a stored encounter (JSON or parsed); null when there is none. Dearest gear first. */
export function kitOf(raw: unknown, look: GearLookup): Kit | null {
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
  const gear = [...new Set(enc.g)].map((id) => item(id, look)).sort((a, b) => (b.gp ?? 0) - (a.gp ?? 0) || a.name.localeCompare(b.name));
  const supplies = [...new Set(enc.s ?? [])].map((id) => item(id, look)).sort((a, b) => a.name.localeCompare(b.name));
  return { gear, supplies, eaten: uses(enc.e, look), drunk: uses(enc.d, look) };
}
