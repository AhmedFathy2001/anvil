import type { MomentRow } from '@/lib/momentsStore';

// PK loot and loot keys arrive one moment per item: a single kill's pile is twenty rows. The profile
// shows them as one haul instead, totalled, with the pile a click away. Pure (tests/loot-hauls).

export interface HaulItem {
  momentId: number;
  itemId: number | null;
  name: string;
  quantity: number;
  valueGp: number;
}

export interface LootHaul {
  key: string;
  /** "Loot key" or the player it came off. */
  source: string;
  lootKey: boolean;
  at: string;
  totalGp: number;
  /** Most valuable first. */
  items: HaulItem[];
}

/** Items within this long of the haul's first one, from the same source, are the same haul. */
const SAME_HAUL_MS = 30_000;

export const isLootKeySource = (source: string | null) => {
  const s = (source ?? '').toLowerCase();
  return s === 'loot chest' || s.includes('loot key');
};

const isPvpDrop = (m: MomentRow) => (m.kind === 'unique' || m.kind === 'loot') && (m.sourceKind === 'pvp' || isLootKeySource(m.source));

/** Splits the moments into hauls (PK loot, loot keys) and everything else, which is left alone. */
export function groupLootHauls(moments: MomentRow[]): { hauls: LootHaul[]; rest: MomentRow[] } {
  const rest: MomentRow[] = [];
  const pvp = moments.filter((m) => (isPvpDrop(m) ? true : (rest.push(m), false)));
  pvp.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const hauls: LootHaul[] = [];
  let open: { haul: LootHaul; startMs: number } | null = null;
  for (const m of pvp) {
    const ms = Date.parse(m.occurredAt);
    const source = m.source ?? 'a player';
    if (!open || open.haul.source !== source || ms - open.startMs > SAME_HAUL_MS) {
      open = { haul: { key: `haul-${m.id}`, source, lootKey: isLootKeySource(m.source), at: m.occurredAt, totalGp: 0, items: [] }, startMs: ms };
      hauls.push(open.haul);
    }
    const item: HaulItem = { momentId: m.id, itemId: m.itemId, name: m.itemName ?? 'Item', quantity: m.quantity, valueGp: m.valueGp ?? 0 };
    open.haul.items.push(item);
    open.haul.totalGp += item.valueGp;
  }
  for (const h of hauls) h.items.sort((a, b) => b.valueGp - a.valueGp);
  return { hauls, rest };
}

/** A pile as one line of the clan home's loot grid (lib/clanHomeData LootItem). */
export interface HaulLine {
  key: string;
  rsn: string;
  itemId: number | null;
  itemName: string;
  pet: boolean;
  rarity: number | null;
  valueGp: number;
  count: number;
  haulItems: number;
  occurredAt: string;
}

/**
 * Loot keys and PK piles as one line each. The plugin sends a moment per item, so one key would
 * otherwise fill the grid by itself. A pile of one stays an ordinary drop.
 */
export function memberHauls<T extends MomentRow>(rows: readonly T[]): { hauls: HaulLine[]; rest: T[] } {
  const byMember = new Map<string, T[]>();
  for (const r of rows) byMember.set(r.rsn, [...(byMember.get(r.rsn) ?? []), r]);
  const hauls: HaulLine[] = [];
  const bundled = new Set<number>();
  for (const [rsn, mine] of byMember) {
    for (const h of groupLootHauls(mine).hauls) {
      if (h.items.length < 2) continue;
      for (const i of h.items) bundled.add(i.momentId);
      hauls.push({
        key: h.key,
        rsn,
        itemId: h.items.find((i) => i.itemId != null)?.itemId ?? null,
        itemName: h.lootKey ? 'Loot key' : 'PK loot',
        pet: false,
        rarity: null,
        valueGp: h.totalGp,
        count: 1,
        haulItems: h.items.length,
        occurredAt: h.at,
      });
    }
  }
  return { hauls, rest: rows.filter((r) => !bundled.has(r.id)) };
}
