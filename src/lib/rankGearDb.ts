// Gear checks for rank-ups, run from a bank read the member allowed (rules in lib/rankGear).
//
// The member presses "Allow a bank check" (a consent mark on their seat, naming the list it covers).
// The next time the plugin sends their bank, stampFromBank checks the list against containers read
// AFTER that press, stores only the outcome (yes / no / staff check, when, and the lines missing for
// the member's own view), and the consent is used up. The bank itself is never shown to anyone but
// its owner: this reads it server-side and keeps nothing of it.

import { and, eq, inArray, like } from 'drizzle-orm';

import { db } from '@/db';
import { clanMemberships, playerItemSnapshots, rankMarks } from '@/db/schema';
import rlVariations from '@/data/runeliteItemVariations.json';
import { CONTAINER_KINDS } from '@/lib/gearOwnership';
import { equivalentsFor } from '@/lib/itemFamilies';
import { log } from '@/lib/logger';
import { getItemMapping } from '@/lib/osrsItems';
import { consentOpen, evaluateGear, gearHash, isBrokenName, parseConsent, readAfter, type Stamp } from '@/lib/rankGear';
import { ladderReqs, type Req } from '@/lib/rankLadders';
import { loadLadders, setMark } from '@/lib/rankLaddersDb';

let rlGroupOf: Map<number, number[]> | null = null;
function rlGroup(id: number): number[] {
  if (!rlGroupOf) {
    rlGroupOf = new Map();
    for (const g of (rlVariations as { groups: number[][] }).groups) for (const x of g) rlGroupOf.set(x, g);
  }
  return rlGroupOf.get(id) ?? [id];
}

/** Every id that counts as any of `options`: families, upgrades, game ids, and RuneLite's variants (degraded and charged forms). */
export function idsCounting(options: number[]): Set<number> {
  const eq = equivalentsFor(options, 'needs');
  const out = new Set<number>();
  for (const o of options) for (const x of eq(o)) for (const y of rlGroup(x)) out.add(y);
  return out;
}

let brokenIds: Set<number> | null = null;
/** Ids of broken gear, by name. Null while the item list can't be loaded: then nothing is checked. */
async function broken(): Promise<Set<number> | null> {
  if (brokenIds) return brokenIds;
  const items = await getItemMapping().catch(() => []);
  if (items.length < 1000) return null; // no names, no way to rule broken gear out: wait
  brokenIds = new Set(items.filter((i) => isBrokenName(i.name) || isBrokenName(i.gameName)).map((i) => i.id));
  return brokenIds;
}

/** What the member holds, from the containers read after `since`: bank, worn, inventory, looting bag. Broken gear dropped. */
async function heldSince(accountId: number, since: string): Promise<{ held: Set<number>; bankFresh: boolean } | null> {
  // clan-scope: global -- one account's own containers, read server-side for a check its owner allowed.
  const rows = await db
    .select({ container: playerItemSnapshots.container, items: playerItemSnapshots.items, readAt: playerItemSnapshots.readAt })
    .from(playerItemSnapshots)
    .where(and(eq(playerItemSnapshots.accountId, accountId), inArray(playerItemSnapshots.container, CONTAINER_KINDS)));
  const bad = await broken();
  if (!bad) return null;
  const held = new Set<number>();
  let bankFresh = false;
  for (const r of rows) {
    if (!readAfter(r.readAt, since)) continue;
    if (r.container === 'bank') bankFresh = true;
    for (const it of (r.items ?? []) as { id: number; q?: number }[]) if (!bad.has(it.id) && (it.q ?? 1) > 0) held.add(it.id);
  }
  return { held, bankFresh };
}

/**
 * Called after the plugin stores a push. For every check this account's seats allowed, when the bank
 * in it was read after they allowed it: check, stamp, use up the consent. Best-effort.
 */
export async function stampFromBank(accountId: number, now = Date.now()): Promise<number> {
  // clan-scope: global -- this account's seats in every clan, and their open consents.
  const open = await db
    .select({ clanId: rankMarks.clanId, seatId: rankMarks.seatId, key: rankMarks.key, value: rankMarks.value })
    .from(rankMarks)
    .innerJoin(clanMemberships, eq(clanMemberships.id, rankMarks.seatId))
    .where(and(eq(clanMemberships.accountId, accountId), like(rankMarks.key, 'gearok:%')));
  let stamped = 0;
  for (const c of open) {
    try {
      const reqId = c.key.slice('gearok:'.length);
      const req = (await loadLadders(c.clanId)).flatMap(ladderReqs).find((r) => r.id === reqId && r.type === 'gear');
      const consent = parseConsent(c.value);
      // Gone stale (expired, the list changed, the need was removed): it covers nothing now.
      if (!req?.gear || !consent || !consentOpen(consent, req.gear, now)) {
        await setMark(c.clanId, c.seatId, c.key, null);
        continue;
      }
      const read = await heldSince(accountId, consent.at);
      // Wait for the bank itself, read after they allowed it (and for the item names, which rule out broken gear).
      if (!read?.bankFresh) continue;
      const { held } = read;
      const out = evaluateGear(req.gear, (options) => [...idsCounting(options)].some((id) => held.has(id)));
      const stamp: Stamp = { r: out.result, at: new Date(now).toISOString(), via: 'bank', h: gearHash(req.gear), miss: out.missing };
      await setMark(c.clanId, c.seatId, `gear:${reqId}`, JSON.stringify(stamp));
      await setMark(c.clanId, c.seatId, c.key, null);
      stamped += 1;
    } catch (err) {
      log.warn('ranks.gear-stamp-failed', { clanId: c.clanId, seatId: c.seatId }, err);
    }
  }
  return stamped;
}

/** Staff set a result by hand (a screenshot sent to them). Only the outcome is kept. */
export async function staffStamp(clanId: number, seatId: number, req: Req, result: 'yes' | 'no' | null, userId: number): Promise<void> {
  if (!req.gear) return;
  const stamp: Stamp | null = result ? { r: result, at: new Date().toISOString(), via: 'staff', h: gearHash(req.gear) } : null;
  await setMark(clanId, seatId, `gear:${req.id}`, stamp ? JSON.stringify(stamp) : null, userId);
}
