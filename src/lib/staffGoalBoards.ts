// The goal boards half of /staff/boards. A goals board is one character's own board on a hidden host
// (lib/goalBoards), not a clan's: it is listed by character, and opens on its own page.

import { and, count, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanStaff, events, tiles, users, goalsHosts } from '@/db/schema';
import { GOALS_KIND } from '@/lib/goalBoardRules';
import { listedIds } from '@/lib/goalListing';
import { escapeLike } from '@/lib/staffAccessRules';
import { boardStatus, type BoardStatus } from '@/lib/staffBoardsRules';

export const STAFF_GOALS_PAGE = 50;

export interface StaffGoalBoardRow {
  id: number;
  name: string;
  rsn: string;
  goals: number;
  /** Shown on the Goals page and in search (lib/goalListing). */
  listed: boolean;
  status: BoardStatus;
  startDate: string | null;
  endDate: string | null;
  /** Who is looking after a prepared board until its character is claimed. */
  preparedBy: string | null;
}

/**
 * `prepared` = boards for a character nobody has claimed yet, made by staff for a creator; the rest
 * belong to the character's owner. A prepared board moves over by itself once it is claimed.
 */
function whereFor(prepared: boolean, q?: string, clanId?: number | null): SQL {
  const parts: (SQL | undefined)[] = [eq(events.practice, false), prepared ? isNull(accounts.claimedAt) : isNotNull(accounts.claimedAt)];
  if (clanId) parts.push(eq(events.clanId, clanId));
  const text = (q ?? '').trim();
  if (text) {
    const like = `%${escapeLike(text)}%`;
    parts.push(or(sql`${events.name} ilike ${like}`, sql`${accounts.rsn} ilike ${like}`));
  }
  return and(...parts)!;
}

export async function staffGoalBoards(filters: { prepared: boolean; q?: string; clanId?: number | null; page?: number }): Promise<{ rows: StaffGoalBoardRow[]; total: number; page: number; pages: number }> {
  const where = whereFor(filters.prepared, filters.q, filters.clanId);
  // clan-scope: global -- platform staff, listing every character's goals boards (read-only).
  const [{ n }] = await db.select({ n: count() }).from(events).innerJoin(goalsHosts, eq(goalsHosts.hostId, events.clanId)).innerJoin(accounts, eq(accounts.id, goalsHosts.accountId)).where(where);
  const pages = Math.max(1, Math.ceil(n / STAFF_GOALS_PAGE));
  const page = Math.min(Math.max(1, filters.page ?? 1), pages);
  const rows = await db
    .select({ id: events.id, name: events.name, clanId: events.clanId, rsn: accounts.rsn, startDate: events.startDate, endDate: events.endDate, forceEndedAt: events.forceEndedAt })
    .from(events)
    .innerJoin(goalsHosts, eq(goalsHosts.hostId, events.clanId))
    .innerJoin(accounts, eq(accounts.id, goalsHosts.accountId))
    .where(where)
    .orderBy(desc(events.id))
    .limit(STAFF_GOALS_PAGE)
    .offset((page - 1) * STAFF_GOALS_PAGE);
  if (rows.length === 0) return { rows: [], total: n, page, pages };
  const [counts, listed, keepers] = await Promise.all([
    db
      .select({ eventId: tiles.eventId, n: sql<number>`count(*)::int` })
      .from(tiles)
      .where(and(inArray(tiles.eventId, rows.map((r) => r.id)), isNull(tiles.parentTileId)))
      .groupBy(tiles.eventId),
    listedIds(rows.map((r) => r.id)),
    filters.prepared
      ? db
          .select({ clanId: clanStaff.clanId, name: users.displayName })
          .from(clanStaff)
          .innerJoin(users, eq(users.id, clanStaff.userId))
          .where(inArray(clanStaff.clanId, rows.map((r) => r.clanId)))
      : [],
  ]);
  const now = Date.now();
  return {
    rows: rows.map((r) => ({
      id: r.id,
      name: r.name,
      rsn: r.rsn,
      goals: counts.find((c) => c.eventId === r.id)?.n ?? 0,
      listed: listed.has(r.id),
      status: boardStatus(r, now),
      startDate: r.startDate,
      endDate: r.endDate,
      preparedBy: keepers.find((k) => k.clanId === r.clanId)?.name ?? null,
    })),
    total: n,
    page,
    pages,
  };
}

/** How many are in each goals tab, whatever the filters. */
export async function staffGoalBoardCounts(): Promise<{ goals: number; prepared: number }> {
  const one = async (prepared: boolean) => {
    // clan-scope: global -- platform staff, counting every character's goals boards.
    const [r] = await db.select({ n: count() }).from(events).innerJoin(goalsHosts, eq(goalsHosts.hostId, events.clanId)).innerJoin(accounts, eq(accounts.id, goalsHosts.accountId)).where(whereFor(prepared));
    return r.n;
  };
  const [goals, prepared] = await Promise.all([one(false), one(true)]);
  return { goals, prepared };
}

/** Where a goals host's "clan page" really is: its board, or its list when it has none or several. Null for a real clan. */
export async function goalsHostHref(clan: { id: number; kind: string }): Promise<string | null> {
  if (clan.kind !== GOALS_KIND) return null;
  // clan-scope: this clan -- the goals host's own boards.
  const boards = await db.select({ id: events.id }).from(events).where(and(eq(events.clanId, clan.id), eq(events.practice, false))).limit(2);
  if (boards.length === 1) return `/goals/${boards[0].id}`;
  const [owner] = await db.select({ claimedAt: accounts.claimedAt }).from(goalsHosts).innerJoin(accounts, eq(accounts.id, goalsHosts.accountId)).where(eq(goalsHosts.hostId, clan.id)).limit(1);
  return `/staff/boards?tab=${owner && !owner.claimedAt ? 'prepared' : 'goals'}&clan=${clan.id}`;
}
