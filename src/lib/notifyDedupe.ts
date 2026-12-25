// One collection-log slot is one post. The plugin dedupes its own two sightings of an unlock (the
// player's line and the clan's broadcast) by name, but a stray non-breaking space or colour tag in one
// of them reads as a different item, and an older client or an outbox retry can send twice: Titoo's
// Masori body went out as 242/1734 and again, seconds later, as 243/1734. The site drops the echo.

const SEEN_MS = 2 * 60_000;
const seen = new Map<string, number>();

/** An item name compared loosely: tags gone, any whitespace one space, case ignored. */
export function itemKey(name: string): string {
  return name
    .replace(/<[^>]*>/g, '')
    .replace(/[\s ]+/g, ' ')
    .trim()
    .toLowerCase();
}

/** True when this person already posted this slot in the last two minutes (and records it otherwise). */
export function duplicateClogSlot(userId: number, item: unknown, now = Date.now()): boolean {
  if (typeof item !== 'string' || !item.trim()) return false;
  const key = `${userId}:${itemKey(item)}`;
  const at = seen.get(key);
  if (at !== undefined && now - at < SEEN_MS) return true;
  if (seen.size > 5000) for (const [k, t] of seen) if (now - t >= SEEN_MS) seen.delete(k);
  seen.set(key, now);
  return false;
}

// The same for an always-post item (a "Notable drop"). The plugin sees it twice, as loot and as the
// collection log's unlock line, and holds the second back only when it lands within five seconds. A
// raid chest breaks that: the loot shows when the chest opens and the log fills when the item is
// taken out, so 1BM's Masori crafting kit posted once with its value and kill count, and again as
// an unlock. Whichever sighting arrives first is the post.
const notableSeen = new Map<string, number>();

/** True when this person already posted this notable item to this clan in the last two minutes (and records it otherwise). */
export function duplicateNotableDrop(clanId: number, userId: number, item: unknown, now = Date.now()): boolean {
  if (typeof item !== 'string' || !item.trim()) return false;
  const key = `${clanId}:${userId}:${itemKey(item)}`;
  const at = notableSeen.get(key);
  if (at !== undefined && now - at < SEEN_MS) return true;
  if (notableSeen.size > 5000) for (const [k, t] of notableSeen) if (now - t >= SEEN_MS) notableSeen.delete(k);
  notableSeen.set(key, now);
  return false;
}

// A raid's chest, seen twice. The loot shows when the chest opens inside the raid (posted with the kill
// count), and again when it is claimed later from the reward chest outside (ToA's, ToB's lobby, Doom's),
// which the plugin reads as a new drop with no kill count: BazookaBret's Osmumten's fang went out at
// 10:42 with KC 475 and again at 10:44 with none. The plugin remembers what each raid's chest showed
// (from 1.19.0); this catches the rest (older plugins, a logout between): the same items, from the
// same raid or from nowhere named, with no kill count, within the hour, is the claim, not a drop.

export const RAID_CHEST_MS = 60 * 60_000;
const RAID_FAMILIES: [RegExp, string][] = [
  [/chambers? of xeric|\bcox\b/, 'cox'],
  [/theatre of blood|\btob\b/, 'tob'],
  [/tombs? of amascut|\btoa\b/, 'toa'],
  [/mokhaiotl/, 'doom'],
];

/** The raid a drop's source names (any mode, inside or at its reward chest), or null. */
export function raidChestFamily(source: unknown): string | null {
  if (typeof source !== 'string') return null;
  const s = source.toLowerCase();
  return RAID_FAMILIES.find(([re]) => re.test(s))?.[1] ?? null;
}

/** A drop's items as one key: names compared loosely, with quantities, in any order. Null with none. */
export function raidChestItemsKey(items: unknown): string | null {
  if (!Array.isArray(items)) return null;
  const parts = items
    .map((i) => (i && typeof i === 'object' ? (i as { name?: unknown; qty?: unknown; quantity?: unknown }) : {}))
    .filter((i) => typeof i.name === 'string' && i.name.trim())
    .map((i) => `${itemKey(i.name as string)}x${Number(i.qty ?? i.quantity ?? 1) || 1}`)
    .sort();
  return parts.length ? parts.join('|') : null;
}

/**
 * What to do with a drop about raid chests: `remember` a raid's drop (its items, by this person in
 * this clan), `check` one that may be its claim (no kill count, from that raid or no named source),
 * or nothing.
 */
export function raidChestStep(facts: { source?: unknown; kc?: unknown; items?: unknown }): { remember: string[]; check: string[] } {
  const items = raidChestItemsKey(facts.items);
  if (!items) return { remember: [], check: [] };
  const family = raidChestFamily(facts.source);
  const hasKc = typeof facts.kc === 'number' && facts.kc > 0;
  const named = typeof facts.source === 'string' && facts.source.trim() !== '';
  if (family && hasKc) return { remember: [`${family}:${items}`], check: [] };
  if (hasKc) return { remember: [], check: [] };
  if (family) return { remember: [], check: [`${family}:${items}`] };
  // No source at all: it could be any raid's claim.
  return named ? { remember: [], check: [] } : { remember: [], check: RAID_FAMILIES.map(([, f]) => `${f}:${items}`) };
}
