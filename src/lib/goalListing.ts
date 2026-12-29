// "Show on Anvil": the goal boards anyone can come across (the Goals page, a player search), rather
// than only by link. Off until somebody turns it on (rule: lib/goalBoardRules mayListBoard).
//
// The event keeps WHO turned it on, and that is checked again on every read: a claimed character's
// board shows only while the person who has the character is the one who listed it, an unclaimed one
// only while staff did. So a board staff prepared and showed drops out the moment its creator claims
// it, until they choose for themselves, and a character changing hands takes nothing public with it.

import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, completions, events, goalsHosts, submissions, teams, tiles, users } from '@/db/schema';
import { rosterTypeOf, type RosterType } from '@/lib/accountType';
import { ownerNotBanned } from '@/lib/bannedPeople';
import { connectedAccountsForPlayer, withLive } from '@/lib/connectedAccounts';
import { parseStamp } from '@/lib/dbTime';
import { cachedShared, forgetShared } from '@/lib/pulseCache';

/** Whoever listed it still may. */
const listerStands = sql`((${accounts.claimedAt} is not null and ${users.playerId} = ${accounts.playerId}) or (${accounts.claimedAt} is null and ${users.platformRole} in ('staff', 'root')))`;

/** One character's own board: running, with goals on it, and not a head to head. */
const showable = and(
  isNotNull(events.goalListedBy),
  eq(events.practice, false),
  isNotNull(events.startDate),
  isNull(events.forceEndedAt),
  sql`(select count(*) from ${teams} where ${teams.eventId} = ${sql.raw('"events"."id"')}) = 1`,
  sql`exists (select 1 from ${tiles} where ${tiles.eventId} = ${sql.raw('"events"."id"')})`,
);

const stillOn = (endDate: string | null, now: number) => {
  const end = parseStamp(endDate);
  return end === null || end > now;
};

/** Each character's listed board, the newest when it has several. */
export async function listedBoardOfAccounts(accountIds: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (accountIds.length === 0) return out;
  // clan-scope: global -- boards their owners chose to show to everyone.
  const rows = await db
    .select({ id: events.id, accountId: goalsHosts.accountId, endDate: events.endDate })
    .from(events)
    .innerJoin(goalsHosts, eq(goalsHosts.hostId, events.clanId))
    .innerJoin(accounts, eq(accounts.id, goalsHosts.accountId))
    .innerJoin(users, eq(users.id, events.goalListedBy))
    .where(and(inArray(goalsHosts.accountId, accountIds), showable, listerStands, ownerNotBanned))
    .orderBy(desc(events.id));
  const now = Date.now();
  for (const r of rows) if (!out.has(r.accountId) && stillOn(r.endDate, now)) out.set(r.accountId, r.id);
  return out;
}

/** Characters nobody has claimed whose board staff put on show (a creator's, before they verify). */
export async function unclaimedOnShow(): Promise<number[]> {
  // clan-scope: global -- boards staff chose to show to everyone.
  const rows = await db
    .select({ id: accounts.id, endDate: events.endDate })
    .from(events)
    .innerJoin(goalsHosts, eq(goalsHosts.hostId, events.clanId))
    .innerJoin(accounts, eq(accounts.id, goalsHosts.accountId))
    .innerJoin(users, eq(users.id, events.goalListedBy))
    .where(and(showable, listerStands, isNull(accounts.claimedAt)));
  const now = Date.now();
  return [...new Set(rows.filter((r) => stillOn(r.endDate, now)).map((r) => r.id))];
}

export interface ListedBoard {
  id: number;
  name: string;
  rsn: string;
  type: RosterType | null;
  goals: number;
  done: number;
  /** Live on Twitch or Kick right now. */
  live: boolean;
  /** The last goal or credit on it, else its start (ms). */
  lastAt: number;
}

const CACHE_KEY = 'goal-boards-listed';
const MOST = 24;

/** Boards to watch: live streamers first, then whoever moved most recently. */
export function listedBoards(): Promise<ListedBoard[]> {
  return cachedShared(CACHE_KEY, readListed, 60_000);
}

/** Live first, then the latest progress. */
export function byWatchable(a: Pick<ListedBoard, 'live' | 'lastAt' | 'id'>, b: Pick<ListedBoard, 'live' | 'lastAt' | 'id'>): number {
  return Number(b.live) - Number(a.live) || b.lastAt - a.lastAt || b.id - a.id;
}

export async function readListed(): Promise<ListedBoard[]> {
  // clan-scope: global -- boards their owners chose to show to everyone.
  const rows = await db
    .select({
      id: events.id,
      name: events.name,
      startDate: events.startDate,
      endDate: events.endDate,
      rsn: accounts.rsn,
      playerId: accounts.playerId,
      claimedAt: accounts.claimedAt,
      accountType: accounts.accountType,
      hardcoreWorldsAt: accounts.hardcoreWorldsAt,
    })
    .from(events)
    .innerJoin(goalsHosts, eq(goalsHosts.hostId, events.clanId))
    .innerJoin(accounts, eq(accounts.id, goalsHosts.accountId))
    .innerJoin(users, eq(users.id, events.goalListedBy))
    .where(and(showable, listerStands, ownerNotBanned))
    .orderBy(desc(events.id))
    .limit(500);
  const now = Date.now();
  const on = rows.filter((r) => stillOn(r.endDate, now));
  if (on.length === 0) return [];
  const ids = on.map((r) => r.id);
  // clan-scope: global -- the goals, finishes and credits of the boards just listed.
  const [goalRows, creditRows] = await Promise.all([
    db
      .select({
        eventId: tiles.eventId,
        goals: sql<number>`count(distinct ${tiles.id})::int`,
        done: sql<number>`count(distinct ${completions.tileId})::int`,
        last: sql<string | null>`max(replace(${completions.completedAt}, 'T', ' '))`,
      })
      .from(tiles)
      .leftJoin(completions, eq(completions.tileId, tiles.id))
      .where(and(inArray(tiles.eventId, ids), isNull(tiles.parentTileId), isNull(tiles.easeLevel)))
      .groupBy(tiles.eventId),
    db
      .select({ eventId: tiles.eventId, last: sql<string | null>`max(replace(${submissions.createdAt}, 'T', ' '))` })
      .from(submissions)
      .innerJoin(tiles, eq(tiles.id, submissions.tileId))
      .where(inArray(tiles.eventId, ids))
      .groupBy(tiles.eventId),
  ]);
  const goalsOf = new Map(goalRows.map((g) => [g.eventId, g]));
  const creditOf = new Map(creditRows.map((c) => [c.eventId, c.last]));
  const boards = on.map((r) => {
    const g = goalsOf.get(r.id);
    return {
      playerId: r.claimedAt ? r.playerId : null,
      board: {
        id: r.id,
        name: r.name,
        rsn: r.rsn,
        type: rosterTypeOf(r.accountType, r.hardcoreWorldsAt != null),
        goals: g?.goals ?? 0,
        done: g?.done ?? 0,
        live: false,
        lastAt: Math.max(0, ...[r.startDate, g?.last, creditOf.get(r.id)].map((s) => parseStamp(s ?? null) ?? 0)),
      } satisfies ListedBoard,
    };
  });
  const live = await livePlayers([...new Set(boards.flatMap((b) => (b.playerId == null ? [] : [b.playerId])))]);
  return boards
    .map(({ playerId, board }) => ({ ...board, live: playerId != null && live.has(playerId) }))
    .sort(byWatchable)
    .slice(0, MOST);
}

/** Who is streaming on a channel they show on their profile. */
async function livePlayers(playerIds: number[]): Promise<Set<number>> {
  const links = await Promise.all(playerIds.map(async (id) => (await connectedAccountsForPlayer(id)).filter((l) => l.showOnProfile).map((link) => ({ id, link }))));
  const flat = links.flat();
  if (flat.length === 0) return new Set();
  const live = await withLive(flat.map((f) => f.link)).catch(() => []);
  return new Set(live.flatMap((l, i) => (l.live ? [flat[i].id] : [])));
}

/** Show a board, or stop. The caller has asked lib/goalBoardRules mayListBoard. */
export async function setBoardListed(eventId: number, byUserId: number | null): Promise<void> {
  await db.update(events).set({ goalListedBy: byUserId }).where(eq(events.id, eventId));
  forgetShared(CACHE_KEY);
}

/** Which of these boards are switched on, by somebody who still may. */
export async function listedIds(eventIds: number[]): Promise<Set<number>> {
  if (eventIds.length === 0) return new Set();
  // clan-scope: global -- goals boards the caller already holds, by id.
  const rows = await db
    .select({ id: events.id })
    .from(events)
    .innerJoin(goalsHosts, eq(goalsHosts.hostId, events.clanId))
    .innerJoin(accounts, eq(accounts.id, goalsHosts.accountId))
    .innerJoin(users, eq(users.id, events.goalListedBy))
    .where(and(inArray(events.id, eventIds), listerStands));
  return new Set(rows.map((r) => r.id));
}

export async function isBoardListed(eventId: number): Promise<boolean> {
  return (await listedIds([eventId])).has(eventId);
}
