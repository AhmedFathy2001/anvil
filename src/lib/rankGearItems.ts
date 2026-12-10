// Gear item names for rank-up gear checks: the editor's search and presets, and the member's list.
// Server-side only (reads the bundled gear data); no database.

import gearData from '@/data/gearItems.json';
import { GEAR_PRESETS } from '@/lib/rankGear';
import type { GearLine, GearSpec } from '@/lib/rankLadders';

const GEAR = (gearData as { items?: { id: number; n: string; s: string }[] }).items ?? (gearData as unknown as { id: number; n: string; s: string }[]);
let byName: Map<string, number> | null = null;

export function gearItemId(name: string): number | null {
  byName ??= new Map(GEAR.map((g) => [g.n.toLowerCase(), g.id]));
  return byName.get(name.toLowerCase()) ?? null;
}

export function gearItemName(id: number): string {
  return GEAR.find((g) => g.id === id)?.n ?? `Item ${id}`;
}

export function searchGear(q: string, limit = 30): { id: number; name: string; slot: string }[] {
  const s = q.trim().toLowerCase();
  if (s.length < 2) return [];
  const out: { id: number; name: string; slot: string }[] = [];
  for (const g of GEAR) {
    if (!g.n.toLowerCase().includes(s)) continue;
    out.push({ id: g.id, name: g.n, slot: g.s });
    if (out.length >= limit) break;
  }
  return out;
}

/** The presets as gear specs, names turned into ids. */
export function gearPresets(): { key: string; label: string; gear: GearSpec }[] {
  return Object.entries(GEAR_PRESETS).map(([key, p]) => ({
    key,
    label: p.label,
    gear: {
      lines: p.lines.map(([slot, rule, names]) => ({ slot, rule, options: names.map(gearItemId).filter((n): n is number => n != null) }) as GearLine).filter((l) => l.options.length),
      allowMissing: p.lines.some(([, rule]) => rule === 'can_miss') ? 1 : 0,
      beyond: 'staff',
    },
  }));
}
