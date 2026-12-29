// /staff/boards: every clan's boards in one list, for platform staff (rules in lib/staffBoardsRules).
//
// The list reads only. It exists so staff can look at, and copy into the tile lab, a board a clan is
// running without borrowing a grant in that clan; correcting one is the board page's job
// (lib/staffBoardEdit), staff and up, on the clan's audit trail. Lab sessions and practice boards are left out:
// they are copies already.

import { and, count, desc, eq, ilike, inArray, ne, or, sql, type SQL } from 'drizzle-orm';

import { db } from '@/db';
import { hosts, eventParticipants, events, teams, tiles } from '@/db/schema';
import { notGoalsEvent } from '@/lib/friendEventsSql';
import { modeKeyFor, EVENT_MODES } from '@/lib/eventModes';
import { labClanId } from '@/lib/lab';
import { escapeLike } from '@/lib/staffAccessRules';
import { boardStatus, type BoardStatus } from '@/lib/staffBoardsRules';

export interface StaffBoardRow {
  id: number;
  name: string;
  clan: { id: number; name: string; slug: string; kind: string };
  type: string;
  status: BoardStatus;
  startDate: string | null;
  endDate: string | null;
  tiles: number;
  teams: number;
  players: number;
}

export const STAFF_BOARDS_PAGE = 50;

/** The boards matching the filters, newest first, one page of them, plus the count per status. */
export async function staffBoards(filters: {
  q?: string;
  clanId?: number | null;
  status?: BoardStatus | null;
  page?: number;
}): Promise<{ rows: StaffBoardRow[]; total: number; page: number; pages: number; counts: Record<BoardStatus, number> }> {
  const labId = await labClanId();
  // Goals boards are a character's, not a clan's: their own tab (lib/staffGoalBoards).
  const where: SQL[] = [eq(events.practice, false), notGoalsEvent(events.clanId)];
  if (labId != null) where.push(ne(events.clanId, labId));
  if (filters.clanId) where.push(eq(events.clanId, filters.clanId));
  const q = (filters.q ?? '').trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(or(ilike(events.name, like), ilike(hosts.name, like))!);
  }
  // clan-scope: global -- platform staff, listing every clan's boards (read-only).
  const all = await db
    .select({
      id: events.id,
      name: events.name,
      format: events.format,
      scoringMode: events.scoringMode,
      rules: events.rules,
      startDate: events.startDate,
      endDate: events.endDate,
      forceEndedAt: events.forceEndedAt,
      clanId: hosts.id,
      clanName: hosts.name,
      clanSlug: hosts.slug,
      clanKind: hosts.kind,
    })
    .from(events)
    .innerJoin(hosts, eq(hosts.id, events.clanId))
    .where(and(...where))
    .orderBy(desc(events.id))
    .limit(2000);
  const now = Date.now();
  const withStatus = all.map((e) => ({ ...e, status: boardStatus(e, now) }));
  const counts: Record<BoardStatus, number> = { draft: 0, upcoming: 0, running: 0, finished: 0 };
  for (const e of withStatus) counts[e.status]++;
  // Running first, then upcoming, drafts, finished; newest first inside each.
  const order: Record<BoardStatus, number> = { running: 0, upcoming: 1, draft: 2, finished: 3 };
  const shown = withStatus
    .filter((e) => !filters.status || e.status === filters.status)
    .sort((a, b) => order[a.status] - order[b.status] || b.id - a.id);
  const pages = Math.max(1, Math.ceil(shown.length / STAFF_BOARDS_PAGE));
  const page = Math.min(Math.max(1, filters.page ?? 1), pages);
  const slice = shown.slice((page - 1) * STAFF_BOARDS_PAGE, page * STAFF_BOARDS_PAGE);
  const ids = slice.map((e) => e.id);
  const [tileCounts, teamCounts, playerCounts] = ids.length
    ? await Promise.all([
        db
          .select({ eventId: tiles.eventId, n: sql<number>`count(*)::int` })
          .from(tiles)
          .where(and(inArray(tiles.eventId, ids), sql`${tiles.parentTileId} is null`))
          .groupBy(tiles.eventId),
        db.select({ eventId: teams.eventId, n: sql<number>`count(*)::int` }).from(teams).where(inArray(teams.eventId, ids)).groupBy(teams.eventId),
        db
          .select({ eventId: eventParticipants.eventId, n: sql<number>`count(*)::int` })
          .from(eventParticipants)
          .where(inArray(eventParticipants.eventId, ids))
          .groupBy(eventParticipants.eventId),
      ])
    : [[], [], []];
  const n = (list: { eventId: number; n: number }[], id: number) => list.find((x) => x.eventId === id)?.n ?? 0;
  return {
    rows: slice.map((e) => ({
      id: e.id,
      name: e.name,
      clan: { id: e.clanId, name: e.clanName, slug: e.clanSlug, kind: e.clanKind },
      type: modeLabel(e.format, e.scoringMode, e.rules),
      status: e.status,
      startDate: e.startDate,
      endDate: e.endDate,
      tiles: n(tileCounts, e.id),
      teams: n(teamCounts, e.id),
      players: n(playerCounts, e.id),
    })),
    total: shown.length,
    page,
    pages,
    counts,
  };
}

/** The event type in words, as the create form names it. */
export function modeLabel(format: string, scoringMode: string, rules: string | null): string {
  const key = modeKeyFor(format, scoringMode, rules);
  return EVENT_MODES.find((m) => m.key === key)?.label ?? key;
}

/** Clans that have at least one board, for the clan filter. */
export async function clansWithBoards(): Promise<{ id: number; name: string }[]> {
  const labId = await labClanId();
  // clan-scope: global -- platform staff, the clan filter on /staff/boards.
  return db
    .selectDistinct({ id: hosts.id, name: hosts.name })
    .from(hosts)
    .innerJoin(events, eq(events.clanId, hosts.id))
    .where(and(eq(events.practice, false), notGoalsEvent(hosts.id), labId != null ? ne(hosts.id, labId) : undefined))
    .orderBy(hosts.name);
}

/** How many clan boards there are, whatever the filters: the tab's count. */
export async function clanBoardCount(): Promise<number> {
  const labId = await labClanId();
  // clan-scope: global -- platform staff, counting every clan's boards.
  const [r] = await db.select({ n: count() }).from(events).where(and(eq(events.practice, false), notGoalsEvent(events.clanId), labId != null ? ne(events.clanId, labId) : undefined));
  return r.n;
}
