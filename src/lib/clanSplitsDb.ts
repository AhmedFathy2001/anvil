// Splits: the database half (rules in lib/clanPoints).
//
// A drop the plugin posts at or above the clan's value becomes an 'open' split for the dropper ("split
// this?"). They name who shared it, or say it wasn't a split. /split records one the plugin missed.
// Each named person confirms "Got my split"; only confirmed shares count, for the dropper (splits
// given) and for them (splits received). A split without a picture of the drop (lib/splitDropCheck)
// also waits for a clan moderator before it counts at all.

import { and, desc, eq, exists, gte, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { getItemPrices } from '@/lib/itemPrices';
import { itemNameIndex } from '@/lib/notifyDropItems';
import { MANUAL_SPLIT, PLUGIN_SPLIT, PLUGIN_SPLIT_UNCHECKED, safeProofUrl, staffCheckFor, vetPluginSplitItem, type StaffCheck } from '@/lib/splitDropCheck';
import { clanRoster, clanSplitShares, clanSplits, users } from '@/db/schema';
import { MAX_SPLIT_PEOPLE, shareOf } from '@/lib/clanPoints';
import { loadPointsConfig } from '@/lib/clanPointsDb';

const OPEN_DAYS = 14;

/**
 * A drop the plugin posted for a clan seat: kept as "split this?" when the clan wants splits and it's
 * worth enough. `source` is the monster or chest the plugin named; lib/splitDropCheck holds the item,
 * quantity and source to what the game can actually give. `proofUrl`: the Discord message the drop's
 * screenshot was posted in, in this clan's channel (null: none).
 */
export async function recordPluginDrop(
  clanId: number,
  seatId: number,
  item: string,
  itemId: unknown,
  qty: unknown,
  source: unknown,
  proofUrl: string | null,
  now = Date.now(),
): Promise<void> {
  const cfg = await loadPointsConfig(clanId);
  if (!cfg.on || !cfg.splits.on) return;
  // Only an item that really drops (from the named source, when the site knows it), at no more than
  // one kill gives. Anything else is not a split.
  const vetted = vetPluginSplitItem(itemId, qty, source);
  if (!vetted) return;
  // The value is the site's own, from the item's price (lib/itemPrices), never the number the plugin
  // sent: "gp given in splits" gates ranks, and a client can send anything. No price (an untradeable,
  // or the price feed down): not a split.
  const price = (await getItemPrices()).get(vetted.itemId);
  if (!price) return;
  const value = Math.min(price * vetted.qty, MAX_MANUAL_SPLIT);
  if (!(value >= Math.max(1, cfg.splits.minValue))) return;
  // The item's own name for its id, so a label can't dress a cheap item up as a dear one.
  const known = (await itemNameIndex()).nameOf(vetted.itemId);
  const name = (known ?? item).replace(/<[^>]*>/g, '').trim().slice(0, 80);
  if (!name) return;
  // A clan seat (not an event-only one) that is still here.
  if ((await seatsIn(clanId, [seatId])).length === 0) return;
  // The plugin can see one drop twice (loot, then the log line): one row.
  const [dupe] = await db
    .select({ id: clanSplits.id })
    .from(clanSplits)
    .where(and(eq(clanSplits.clanId, clanId), eq(clanSplits.seatId, seatId), eq(clanSplits.item, name), gte(clanSplits.createdAt, new Date(now - 5 * 60_000))))
    .limit(1);
  if (dupe) return;
  // A drop from a source the site couldn't check, or with no screenshot, waits for a moderator too.
  const splitSource = vetted.checked ? PLUGIN_SPLIT : PLUGIN_SPLIT_UNCHECKED;
  const proof = safeProofUrl(proofUrl);
  await db.insert(clanSplits).values({
    clanId,
    seatId,
    item: name,
    itemId: vetted.itemId,
    value: Math.round(value),
    source: splitSource,
    status: 'open',
    proofUrl: proof,
    staffCheck: staffCheckFor({ source: splitSource, proofUrl: proof }),
  });
}

/** Clan seats by id, current and not event seats. */
async function seatsIn(clanId: number, ids: number[]) {
  if (ids.length === 0) return [];
  return db
    .select({ id: clanRoster.id, rsn: clanRoster.rsn, playerId: clanRoster.playerId })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), ne(clanRoster.kind, 'event'), inArray(clanRoster.id, ids)));
}

export type SplitRefusal = 'gone' | 'nobody' | 'too_many' | 'self' | 'not_here' | 'too_small' | 'too_big';

/** The biggest drop /split takes: above the dearest item in the game. */
export const MAX_MANUAL_SPLIT = 5_000_000_000;

/** Shares for a split: everyone named, minus the dropper's own characters. */
async function sharesFor(clanId: number, dropper: { id: number; playerId: number | null }, withSeatIds: number[], ownSeatIds: number[]): Promise<{ ids: number[] } | { why: SplitRefusal }> {
  const own = new Set([dropper.id, ...ownSeatIds]);
  const named = [...new Set(withSeatIds)];
  if (named.some((id) => own.has(id) && id !== dropper.id)) return { why: 'self' };
  const want = named.filter((id) => !own.has(id));
  if (want.length === 0) return { why: 'nobody' };
  if (want.length > MAX_SPLIT_PEOPLE) return { why: 'too_many' };
  const found = await seatsIn(clanId, want);
  if (found.length !== want.length) return { why: 'not_here' };
  // Their other characters, whether or not this login holds them: same person, same player.
  if (found.some((s) => dropper.playerId != null && s.playerId === dropper.playerId)) return { why: 'self' };
  return { ids: found.map((s) => s.id) };
}

/** The dropper names who shared an open drop. `mySeatIds`: the dropper's seats, to check it's theirs. */
export async function splitOpenDrop(clanId: number, splitId: number, mySeatIds: number[], withSeatIds: number[]): Promise<{ ok: true; share: number; people: number } | { ok: false; why: SplitRefusal }> {
  const [s] = await db
    .select({ id: clanSplits.id, seatId: clanSplits.seatId, value: clanSplits.value, playerId: clanRoster.playerId })
    .from(clanSplits)
    .innerJoin(clanRoster, eq(clanRoster.id, clanSplits.seatId))
    .where(and(eq(clanSplits.clanId, clanId), eq(clanSplits.id, splitId), eq(clanSplits.status, 'open'), inArray(clanSplits.seatId, mySeatIds.length ? mySeatIds : [-1])))
    .limit(1);
  if (!s) return { ok: false, why: 'gone' };
  const shares = await sharesFor(clanId, { id: s.seatId, playerId: s.playerId }, withSeatIds, mySeatIds);
  if ('why' in shares) return { ok: false, why: shares.why };
  const share = shareOf(s.value, shares.ids.length);
  const done = await db.transaction(async (tx) => {
    const moved = await tx
      .update(clanSplits)
      // Who's in it is settled now. A decision taken on it before (only possible on rows from before
      // decideSplit required a settled split) no longer stands: back to waiting.
      .set({
        status: 'split',
        splitAt: new Date(),
        staffCheck: sql`case when ${clanSplits.staffCheck} is null then null else 'waiting' end`,
      })
      .where(and(eq(clanSplits.id, s.id), eq(clanSplits.status, 'open')))
      .returning({ id: clanSplits.id });
    if (moved.length === 0) return false;
    await tx.insert(clanSplitShares).values(shares.ids.map((seatId) => ({ splitId: s.id, seatId, share }))).onConflictDoNothing();
    return true;
  });
  if (!done) return { ok: false, why: 'gone' };
  return { ok: true, share, people: shares.ids.length };
}

/** The dropper says an open drop wasn't a split. */
export async function skipOpenDrop(clanId: number, splitId: number, mySeatIds: number[]): Promise<boolean> {
  const rows = await db
    .update(clanSplits)
    .set({ status: 'skipped' })
    .where(and(eq(clanSplits.clanId, clanId), eq(clanSplits.id, splitId), eq(clanSplits.status, 'open'), inArray(clanSplits.seatId, mySeatIds.length ? mySeatIds : [-1])))
    .returning({ id: clanSplits.id });
  return rows.length > 0;
}

/** A split the plugin didn't see (/split, or the site). */
export async function recordManualSplit(clanId: number, dropperSeatId: number, item: string, value: number, withSeatIds: number[], ownSeatIds: number[]): Promise<{ ok: true; id: number; share: number; people: number } | { ok: false; why: SplitRefusal }> {
  const [dropper] = await seatsIn(clanId, [dropperSeatId]);
  if (!dropper) return { ok: false, why: 'not_here' };
  // The clan's own floor, and nothing bigger than a real drop: the value is the dropper's word.
  const cfg = await loadPointsConfig(clanId);
  if (value < cfg.splits.minValue) return { ok: false, why: 'too_small' };
  if (value > MAX_MANUAL_SPLIT) return { ok: false, why: 'too_big' };
  const shares = await sharesFor(clanId, dropper, withSeatIds, ownSeatIds);
  if ('why' in shares) return { ok: false, why: shares.why };
  const share = shareOf(value, shares.ids.length);
  const id = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(clanSplits)
      .values({
        clanId,
        seatId: dropper.id,
        item: item.trim().slice(0, 80) || 'A drop',
        itemId: null,
        value: Math.round(value),
        source: MANUAL_SPLIT,
        status: 'split',
        splitAt: new Date(),
        // /split takes no picture: a moderator checks it before it counts.
        staffCheck: staffCheckFor({ source: MANUAL_SPLIT, proofUrl: null }),
      })
      .returning({ id: clanSplits.id });
    await tx.insert(clanSplitShares).values(shares.ids.map((seatId) => ({ splitId: row.id, seatId, share })));
    return row.id;
  });
  return { ok: true, id, share, people: shares.ids.length };
}

/**
 * A typed /split's screenshot, once the bot has re-posted it in the clan's channel: the split keeps
 * the link and, with it, needs no moderator (lib/splitDropCheck). Only a typed split still waiting
 * and not yet holding one.
 */
export async function attachSplitProof(clanId: number, splitId: number, proofUrl: string | null): Promise<boolean> {
  const proof = safeProofUrl(proofUrl);
  if (!proof) return false;
  const rows = await db
    .update(clanSplits)
    .set({ proofUrl: proof, staffCheck: staffCheckFor({ source: MANUAL_SPLIT, proofUrl: proof }) })
    .where(
      and(
        eq(clanSplits.clanId, clanId),
        eq(clanSplits.id, splitId),
        eq(clanSplits.source, MANUAL_SPLIT),
        eq(clanSplits.staffCheck, 'waiting'),
        isNull(clanSplits.proofUrl),
      ),
    )
    .returning({ id: clanSplits.id });
  return rows.length > 0;
}

/** "Got my split": the named person confirms their share. */
export async function confirmShare(clanId: number, splitId: number, mySeatIds: number[]): Promise<boolean> {
  if (mySeatIds.length === 0) return false;
  const rows = await db
    .update(clanSplitShares)
    .set({ confirmedAt: new Date() })
    .where(
      and(
        eq(clanSplitShares.splitId, splitId),
        inArray(clanSplitShares.seatId, mySeatIds),
        isNull(clanSplitShares.confirmedAt),
        sql`exists (select 1 from clan_splits s where s.id = ${clanSplitShares.splitId} and s.clan_id = ${clanId} and s.status = 'split')`,
      ),
    )
    .returning({ id: clanSplitShares.id });
  return rows.length > 0;
}

export interface OpenDrop {
  id: number;
  seatId: number;
  rsn: string;
  item: string;
  itemId: number | null;
  value: number;
  at: string;
  proofUrl: string | null;
  staffCheck: string | null;
}

/** A member's drops waiting for "who shared it?" (last two weeks). */
export async function openDropsFor(clanId: number, seatIds: number[], now = Date.now()): Promise<OpenDrop[]> {
  if (seatIds.length === 0) return [];
  const rows = await db
    .select({
      id: clanSplits.id,
      seatId: clanSplits.seatId,
      rsn: clanRoster.rsn,
      item: clanSplits.item,
      itemId: clanSplits.itemId,
      value: clanSplits.value,
      at: clanSplits.createdAt,
      proofUrl: clanSplits.proofUrl,
      staffCheck: clanSplits.staffCheck,
    })
    .from(clanSplits)
    .innerJoin(clanRoster, eq(clanRoster.id, clanSplits.seatId))
    .where(and(eq(clanSplits.clanId, clanId), eq(clanSplits.status, 'open'), inArray(clanSplits.seatId, seatIds), gte(clanSplits.createdAt, new Date(now - OPEN_DAYS * 86_400_000))))
    .orderBy(desc(clanSplits.id))
    .limit(10);
  return rows.map((r) => ({ ...r, at: r.at.toISOString() }));
}

export interface ShareToConfirm {
  splitId: number;
  item: string;
  share: number;
  from: string;
  at: string;
  /** The screenshot of the drop, so the person confirming can see it. */
  proofUrl: string | null;
  staffCheck: string | null;
}

/** Shares named to a member that they haven't confirmed (last 30 days). */
export async function sharesToConfirm(clanId: number, seatIds: number[], now = Date.now()): Promise<ShareToConfirm[]> {
  if (seatIds.length === 0) return [];
  const rows = await db
    .select({
      splitId: clanSplits.id,
      item: clanSplits.item,
      share: clanSplitShares.share,
      from: clanRoster.rsn,
      at: clanSplits.splitAt,
      proofUrl: clanSplits.proofUrl,
      staffCheck: clanSplits.staffCheck,
    })
    .from(clanSplitShares)
    .innerJoin(clanSplits, eq(clanSplits.id, clanSplitShares.splitId))
    .innerJoin(clanRoster, eq(clanRoster.id, clanSplits.seatId))
    .where(
      and(
        eq(clanSplits.clanId, clanId),
        eq(clanSplits.status, 'split'),
        inArray(clanSplitShares.seatId, seatIds),
        isNull(clanSplitShares.confirmedAt),
        // A split staff turned down waits on nobody.
        sql`${clanSplits.staffCheck} is distinct from 'rejected'`,
        gte(clanSplits.splitAt, new Date(now - 30 * 86_400_000)),
      ),
    )
    .orderBy(desc(clanSplits.id))
    .limit(10);
  return rows.map((r) => ({ ...r, at: (r.at ?? new Date(now)).toISOString() }));
}

export interface SplitTotals {
  /** Splits given with at least one confirmed share. */
  given: number;
  /** gp given in confirmed shares of drops the plugin saw, priced by the site (a /split value is the dropper's own word). */
  givenGp: number;
  /** Confirmed shares received. */
  got: number;
}

/**
 * Per seat: splits given and received, confirmed only, over the last `days` days (0 = ever). A split
 * waiting on (or turned down by) a moderator doesn't count at all (lib/splitDropCheck).
 */
export async function splitTotals(clanId: number, seatIds: number[], days: number, now = Date.now()): Promise<Map<number, SplitTotals>> {
  const out = new Map<number, SplitTotals>();
  if (seatIds.length === 0) return out;
  const since = days > 0 ? new Date(now - days * 86_400_000) : new Date(0);
  // Approved, or never needing a check. An unchecked plugin source always needs one: fail closed on
  // such a row with no check recorded.
  const staffOk = sql`(${clanSplits.staffCheck} = 'approved' or (${clanSplits.staffCheck} is null and ${clanSplits.source} <> ${PLUGIN_SPLIT_UNCHECKED}))`;
  const given = await db
    .select({
      seatId: clanSplits.seatId,
      given: sql<number>`count(distinct ${clanSplits.id})`,
      // gp only from drops the plugin saw, priced by the site (lib/splitDropCheck gpCounts): a /split
      // value is typed by the dropper. One without a screenshot or from an unchecked source only
      // reaches here once a moderator approved it (staffOk).
      gp: sql<number>`coalesce(sum(${clanSplitShares.share}) filter (where ${clanSplits.source} in (${PLUGIN_SPLIT}, ${PLUGIN_SPLIT_UNCHECKED})), 0)`,
    })
    .from(clanSplits)
    .innerJoin(clanSplitShares, eq(clanSplitShares.splitId, clanSplits.id))
    .where(and(eq(clanSplits.clanId, clanId), inArray(clanSplits.seatId, seatIds), isNotNull(clanSplitShares.confirmedAt), staffOk, gte(clanSplits.splitAt, since)))
    .groupBy(clanSplits.seatId);
  const got = await db
    .select({ seatId: clanSplitShares.seatId, got: sql<number>`count(*)` })
    .from(clanSplitShares)
    .innerJoin(clanSplits, eq(clanSplits.id, clanSplitShares.splitId))
    .where(and(eq(clanSplits.clanId, clanId), inArray(clanSplitShares.seatId, seatIds), isNotNull(clanSplitShares.confirmedAt), staffOk, gte(clanSplits.splitAt, since)))
    .groupBy(clanSplitShares.seatId);
  const at = (id: number) => out.get(id) ?? (out.set(id, { given: 0, givenGp: 0, got: 0 }), out.get(id)!);
  for (const r of given) Object.assign(at(r.seatId), { given: Number(r.given), givenGp: Number(r.gp) });
  for (const r of got) at(r.seatId).got = Number(r.got);
  return out;
}

export interface StaffSplit {
  id: number;
  dropper: string;
  item: string;
  value: number;
  source: string;
  at: string;
  proofUrl: string | null;
  staffCheck: string | null;
  /** Who approved or rejected it, and when. */
  staffBy: string | null;
  staffAt: string | null;
  shares: { rsn: string; share: number; confirmed: boolean }[];
}

/** The clan's latest splits, with who confirmed. */
export async function recentSplits(clanId: number, limit = 40): Promise<StaffSplit[]> {
  const splits = await db
    .select({
      id: clanSplits.id,
      dropper: clanRoster.rsn,
      item: clanSplits.item,
      value: clanSplits.value,
      source: clanSplits.source,
      at: clanSplits.splitAt,
      proofUrl: clanSplits.proofUrl,
      staffCheck: clanSplits.staffCheck,
      staffBy: users.displayName,
      staffAt: clanSplits.staffAt,
    })
    .from(clanSplits)
    .innerJoin(clanRoster, eq(clanRoster.id, clanSplits.seatId))
    .leftJoin(users, eq(users.id, clanSplits.staffBy))
    .where(and(eq(clanSplits.clanId, clanId), eq(clanSplits.status, 'split')))
    .orderBy(desc(clanSplits.id))
    .limit(limit);
  if (splits.length === 0) return [];
  const shares = await db
    .select({ splitId: clanSplitShares.splitId, rsn: clanRoster.rsn, share: clanSplitShares.share, confirmedAt: clanSplitShares.confirmedAt })
    .from(clanSplitShares)
    .innerJoin(clanRoster, eq(clanRoster.id, clanSplitShares.seatId))
    .where(and(inArray(clanSplitShares.splitId, splits.map((s) => s.id)), eq(clanRoster.clanId, clanId)));
  return splits.map((s) => ({
    ...s,
    at: (s.at ?? new Date()).toISOString(),
    staffAt: s.staffAt ? s.staffAt.toISOString() : null,
    shares: shares.filter((x) => x.splitId === s.id).map((x) => ({ rsn: x.rsn, share: x.share, confirmed: !!x.confirmedAt })),
  }));
}

export type StaffDecision = 'approved' | 'rejected';
export type StaffCheckRefusal = 'gone' | 'own';

/** Splits waiting for a moderator that a member is in (dropper or named), for "Waiting for staff". */
export async function splitsWaitingForStaff(clanId: number, seatIds: number[], now = Date.now()): Promise<{ splitId: number; item: string; value: number; from: string }[]> {
  if (seatIds.length === 0) return [];
  return db
    .select({ splitId: clanSplits.id, item: clanSplits.item, value: clanSplits.value, from: clanRoster.rsn })
    .from(clanSplits)
    .innerJoin(clanRoster, eq(clanRoster.id, clanSplits.seatId))
    .where(
      and(
        eq(clanSplits.clanId, clanId),
        eq(clanSplits.status, 'split'),
        eq(clanSplits.staffCheck, 'waiting'),
        gte(clanSplits.splitAt, new Date(now - 30 * 86_400_000)),
        or(
          inArray(clanSplits.seatId, seatIds),
          exists(
            db
              .select({ one: sql`1` })
              .from(clanSplitShares)
              // Qualified by hand: a correlated column renders bare inside the subquery.
              .where(and(sql`${clanSplitShares.splitId} = "clan_splits"."id"`, inArray(clanSplitShares.seatId, seatIds))),
          ),
        ),
      ),
    )
    .orderBy(desc(clanSplits.id))
    .limit(10);
}

/**
 * Every seat in this clan that could be the moderator's own: their person's characters and any seat
 * carrying their Discord id, left seats included. `extraSeatIds`: seats the caller already resolved
 * (Discord: resolveInvoker's memberIds).
 */
async function staffOwnSeats(clanId: number, userId: number, extraSeatIds: number[]): Promise<{ seatIds: Set<number>; playerId: number | null }> {
  const [u] = await db.select({ playerId: users.playerId, discordId: users.discordId }).from(users).where(eq(users.id, userId)).limit(1);
  const seatIds = new Set(extraSeatIds);
  const by = [
    ...(u?.playerId != null ? [eq(clanRoster.playerId, u.playerId)] : []),
    ...(u?.discordId ? [eq(clanRoster.discordId, u.discordId)] : []),
  ];
  if (by.length) {
    const rows = await db.select({ id: clanRoster.id }).from(clanRoster).where(and(eq(clanRoster.clanId, clanId), or(...by)));
    for (const r of rows) seatIds.add(r.id);
  }
  return { seatIds, playerId: u?.playerId ?? null };
}

/**
 * A moderator approves or rejects a split waiting on them. Only a split whose people are settled
 * (status 'split'), and not one they're in: the dropper or a named person, by seat (their characters,
 * a seat on their Discord id) or by person. When neither can be told, it's refused: another moderator
 * checks it. The moderator and the time are kept on the row.
 */
export async function decideSplit(
  clanId: number,
  splitId: number,
  decision: StaffDecision,
  staff: { userId: number; seatIds?: number[] },
): Promise<{ ok: true } | { ok: false; why: StaffCheckRefusal }> {
  const settled = and(eq(clanSplits.clanId, clanId), eq(clanSplits.id, splitId), eq(clanSplits.status, 'split'), eq(clanSplits.staffCheck, 'waiting'));
  // clan-scope: this clan -- `settled` holds clanSplits.clanId = clanId, and the seat is the split's own.
  const [s] = await db
    .select({ id: clanSplits.id, seatId: clanSplits.seatId, dropperPlayer: clanRoster.playerId })
    .from(clanSplits)
    .innerJoin(clanRoster, eq(clanRoster.id, clanSplits.seatId))
    .where(settled)
    .limit(1);
  if (!s) return { ok: false, why: 'gone' };
  const own = await staffOwnSeats(clanId, staff.userId, staff.seatIds ?? []);
  if (own.seatIds.size === 0 && own.playerId == null) return { ok: false, why: 'own' };
  const shares = await db
    .select({ seatId: clanSplitShares.seatId, playerId: clanRoster.playerId })
    .from(clanSplitShares)
    .innerJoin(clanRoster, eq(clanRoster.id, clanSplitShares.seatId))
    .where(and(eq(clanSplitShares.splitId, s.id), eq(clanRoster.clanId, clanId)));
  const people = [{ seatId: s.seatId, playerId: s.dropperPlayer }, ...shares];
  if (people.some((p) => own.seatIds.has(p.seatId) || (own.playerId != null && p.playerId === own.playerId))) return { ok: false, why: 'own' };
  const rows = await db
    .update(clanSplits)
    .set({ staffCheck: decision satisfies StaffCheck, staffBy: staff.userId, staffAt: new Date() })
    .where(settled)
    .returning({ id: clanSplits.id });
  return rows.length > 0 ? { ok: true } : { ok: false, why: 'gone' };
}

/** Staff remove a split that wasn't real. */
export async function removeSplit(clanId: number, splitId: number): Promise<boolean> {
  const rows = await db.delete(clanSplits).where(and(eq(clanSplits.clanId, clanId), eq(clanSplits.id, splitId))).returning({ id: clanSplits.id });
  return rows.length > 0;
}

/** Open drops nobody answered in two weeks go. Runs on the weekly cron. */
export async function pruneOpenDrops(now = Date.now()): Promise<void> {
  // clan-scope: a sweep over every clan's stale rows, nothing read back.
  await db.delete(clanSplits).where(and(eq(clanSplits.status, 'open'), lt(clanSplits.createdAt, new Date(now - OPEN_DAYS * 86_400_000))));
}
