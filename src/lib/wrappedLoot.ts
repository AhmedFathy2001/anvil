// What a drop is worth saying in a Wrapped: the clan's year, a character's year and their month all
// rank loot here, so none of them leads with a cheap helm over a Twisted bow. Pure.

import { shortNumber } from '@/lib/eventWrappedRules';
import { isLootKeySource } from '@/lib/lootHauls';

export interface WrappedDropRow {
  rsn: string;
  /** 'unique' | 'pet' | 'loot': a raid's chest arrives as 'loot', the bow included. */
  kind: string;
  itemId: number | null;
  itemName: string;
  /** 1-in-N, priced by the site from the drop dataset (moments.rarity_denominator). Raid items have none. */
  denominator: number | null;
  /** GE value when it dropped; null for what cannot be sold. */
  valueGp?: number | null;
  /** Their kill count when it dropped, when the client knew it. */
  kc?: number | null;
  source?: string | null;
  sourceKind?: string | null;
  occurredAt: string;
}

/** The drops everybody means by "megarare": they lead the slide whatever they sold for that week. */
const MEGARARES = ['twisted bow', 'scythe of vitur', 'tumeken’s shadow', 'obligator'];
const plainName = (name: string) => name.replace(/'/g, '’').replace(/ \((?:uncharged|empty)\)$/i, '');
export const isMegarare = (name: string) => MEGARARES.includes(plainName(name).toLowerCase());

/** A drop worth this much is worth a line. */
const BIG_DROP_GP = 10_000_000;
/** What a 1 in N is worth beside a price, for a pet or an item that cannot be sold: 1 in 5,000 sits with 50M. */
const GP_PER_ODDS = 10_000;

/** It came off another player, or out of a loot key: theirs, not a drop. */
export const isPvpLoot = (d: { source?: string | null; sourceKind?: string | null }) => d.sourceKind === 'pvp' || isLootKeySource(d.source ?? null);

/** How big a drop is, in gp. Something with a price is worth its price, however rare: a cheap helm at 1 in 12,000 is still a cheap helm. */
const dropWorth = (d: WrappedDropRow) => d.valueGp ?? (d.denominator ?? 0) * GP_PER_ODDS;

/**
 * The year's drops worth a slide: megarares first, then by worth. The same drop sent twice (a pet
 * line and its loot line, or a chest read twice) counts once, keeping the kill count if either had
 * it. What came off another player is theirs, not a drop.
 */
export function yearLoot(drops: WrappedDropRow[]): { best: WrappedDropRow[]; mega: number; pets: number } {
  const seen = new Map<string, WrappedDropRow>();
  for (const d of drops) {
    if (d.kind !== 'unique' && d.kind !== 'pet' && d.kind !== 'loot') continue;
    if (isPvpLoot(d)) continue;
    const key = `${d.rsn.toLowerCase()}|${d.itemName.toLowerCase()}|${d.occurredAt.slice(0, 10)}`;
    const had = seen.get(key);
    if (had) {
      had.kc ??= d.kc;
      had.valueGp ??= d.valueGp;
      had.denominator ??= d.denominator;
      if (d.kind === 'pet') had.kind = 'pet';
    } else seen.set(key, { ...d, itemName: plainName(d.itemName) });
  }
  const all = [...seen.values()];
  const best = all
    .filter((d) => isMegarare(d.itemName) || dropWorth(d) >= BIG_DROP_GP)
    .sort((a, b) => Number(isMegarare(b.itemName)) - Number(isMegarare(a.itemName)) || dropWorth(b) - dropWorth(a) || a.occurredAt.localeCompare(b.occurredAt));
  return { best, mega: best.filter((d) => isMegarare(d.itemName)).length, pets: all.filter((d) => d.kind === 'pet').length };
}

/** The slide's few lines: every megarare, then one of each other item, so five bodies are not the whole year. */
export function lootLines(best: WrappedDropRow[], limit = 5): WrappedDropRow[] {
  const shown = new Set<string>();
  return best
    .filter((d) => {
      const name = d.itemName.toLowerCase();
      if (isMegarare(name)) return true;
      if (shown.has(name)) return false;
      shown.add(name);
      return true;
    })
    .slice(0, limit);
}

/** "1.4B gp", or its odds when it has no price. */
export const dropValue = (d: WrappedDropRow) => (d.valueGp ? `${shortNumber(d.valueGp)} gp` : d.denominator ? `1 in ${d.denominator.toLocaleString('en-US')}` : '');
export const dropKc = (d: WrappedDropRow) => (d.kc ? `${d.kc.toLocaleString('en-US')} KC` : null);
