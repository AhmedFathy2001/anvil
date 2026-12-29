// What players bring: the kit a character left the bank with at a trip's own bank, to check Anvil's
// loadouts against. Each character keeps ONE kit a trip, the latest, on its own item-snapshot rows
// (container 'kit:toa'), so turning item sharing off deletes it with everything else.
//
// NOBODY READS A PLAYER'S KIT. The only way out is combinedKits: how many people bring each item, and
// only once MIN_PEOPLE different people have been seen, with anything fewer than MIN_CARRIERS bring left out.

import { and, eq, gte } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, playerItemSnapshots } from '@/db/schema';

export const MIN_PEOPLE = 10;
export const MIN_CARRIERS = 3;
/** Fewer slots filled than this is someone still packing. */
const PACKED_FROM = 15;
const KEPT_DAYS = 90;

type Item = { id: number; q?: number };
const rowKey = (content: string) => `kit:${content.slice(0, 40)}`;

/** A kit worth keeping: a weapon in hand and a bag mostly full. */
export const isPacked = (worn: readonly Item[], inventory: readonly Item[]): boolean => worn.length >= 5 && inventory.length >= PACKED_FROM;

/** Keeps the kit as the character's latest for this trip. */
export async function saveTripKit(accountId: number, content: string, worn: readonly Item[], inventory: readonly Item[], how: { team: number | null; role: string | null; variant: string | null }): Promise<boolean> {
  if (!isPacked(worn, inventory)) return false;
  const at = new Date().toISOString();
  const items = [...worn, ...inventory].map(({ id, q }) => (q && q > 1 ? { id, q } : { id }));
  const row = { items, state: { ...how, worn: worn.length }, readAt: at, updatedAt: at };
  await db
    .insert(playerItemSnapshots)
    .values({ accountId, container: rowKey(content), ...row })
    .onConflictDoUpdate({ target: [playerItemSnapshots.accountId, playerItemSnapshots.container], set: row });
  return true;
}

export interface CombinedKits {
  /** Different people seen. */
  people: number;
  /** Null until enough people are seen. `share`: of the people; `each`: slots taken by those who bring it. */
  items: { name: string; share: number; each: number }[] | null;
}

/** Counted by person (their first kit given stands for them), items by name with doses left off. PURE. */
export function combine(kits: readonly { person: number; items: readonly Item[] }[], nameOf: (id: number) => string): CombinedKits {
  const byPerson = new Map<number, readonly Item[]>();
  for (const k of kits) if (!byPerson.has(k.person)) byPerson.set(k.person, k.items);
  const people = byPerson.size;
  if (people < MIN_PEOPLE) return { people, items: null };
  const seen = new Map<string, { carriers: number; slots: number }>();
  for (const items of byPerson.values()) {
    const mine = new Map<string, number>();
    for (const it of items) {
      const n = nameOf(it.id).replace(/\s*\(\d+\)$/, '');
      mine.set(n, (mine.get(n) ?? 0) + 1);
    }
    for (const [n, slots] of mine) {
      const s = seen.get(n) ?? { carriers: 0, slots: 0 };
      seen.set(n, { carriers: s.carriers + 1, slots: s.slots + slots });
    }
  }
  const items = [...seen]
    .filter(([, s]) => s.carriers >= MIN_CARRIERS)
    .map(([name, s]) => ({ name, share: s.carriers / people, each: s.slots / s.carriers }))
    .sort((a, b) => b.share - a.share || a.name.localeCompare(b.name));
  return { people, items };
}

/** What people bring to a trip, combined: see the top of the file. */
export async function combinedKits(content: string, nameOf: (id: number) => string): Promise<CombinedKits> {
  const since = new Date(Date.now() - KEPT_DAYS * 86_400_000).toISOString();
  // clan-scope: global -- read only to be counted together; no player's own kit leaves this function.
  const rows = await db
    .select({ playerId: accounts.playerId, accountId: accounts.id, items: playerItemSnapshots.items, readAt: playerItemSnapshots.readAt })
    .from(playerItemSnapshots)
    .innerJoin(accounts, eq(accounts.id, playerItemSnapshots.accountId))
    .where(and(eq(playerItemSnapshots.container, rowKey(content)), gte(playerItemSnapshots.readAt, since)));
  rows.sort((a, b) => b.readAt.localeCompare(a.readAt));
  // An account nobody has claimed counts as its own person.
  return combine(rows.map((r) => ({ person: r.playerId ?? -r.accountId, items: r.items })), nameOf);
}
