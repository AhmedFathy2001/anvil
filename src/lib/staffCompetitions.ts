// The Competitions half of /staff/boards: every clan's weekly competitions (Skill and Boss of the
// Week, item hunts, Boss Rushes) in one list. They live in a table of their own, so the clan boards
// list never had them. Read-only; running one is its clan's own admin page (../ManageAsStaff).

import { and, count, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';

import { db } from '@/db';
import { hosts, weeklyCompetitions, weeklyParticipants } from '@/db/schema';
import { escapeLike } from '@/lib/staffAccessRules';
import type { BoardStatus } from '@/lib/staffBoardsRules';
import { STAFF_BOARDS_PAGE } from '@/lib/staffBoards';
import { weeklyBadge, weeklyStatus } from '@/lib/weeklyStage';

export interface StaffCompetitionRow {
  id: number;
  name: string;
  clan: { id: number; name: string; slug: string; kind: string };
  type: string;
  status: BoardStatus;
  startDate: string;
  endDate: string;
  players: number;
}

const STATUS: Record<ReturnType<typeof weeklyStatus>, BoardStatus> = { upcoming: 'upcoming', active: 'running', completed: 'finished' };

/** The competitions matching the filters, running first, one page of them, plus the count per status. */
export async function staffCompetitions(filters: { q?: string; clanId?: number | null; status?: BoardStatus | null; page?: number }): Promise<{
  rows: StaffCompetitionRow[];
  total: number;
  page: number;
  pages: number;
  counts: Record<BoardStatus, number>;
}> {
  const where: (SQL | undefined)[] = [];
  if (filters.clanId) where.push(eq(weeklyCompetitions.clanId, filters.clanId));
  const q = (filters.q ?? '').trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(or(ilike(weeklyCompetitions.title, like), ilike(hosts.name, like), ilike(weeklyCompetitions.metric, like)));
  }
  // clan-scope: global -- platform staff, listing every clan's competitions (read-only).
  const all = await db
    .select({
      id: weeklyCompetitions.id,
      name: weeklyCompetitions.title,
      type: weeklyCompetitions.type,
      hunt: weeklyCompetitions.hunt,
      status: weeklyCompetitions.status,
      startDate: weeklyCompetitions.startDate,
      endDate: weeklyCompetitions.endDate,
      clanId: hosts.id,
      clanName: hosts.name,
      clanSlug: hosts.slug,
      clanKind: hosts.kind,
    })
    .from(weeklyCompetitions)
    .innerJoin(hosts, eq(hosts.id, weeklyCompetitions.clanId))
    .where(and(...where))
    .orderBy(desc(weeklyCompetitions.id))
    .limit(5000);
  const now = Date.now();
  const withStatus = all.map((c) => ({ ...c, at: STATUS[weeklyStatus(c, now)] }));
  const counts: Record<BoardStatus, number> = { draft: 0, upcoming: 0, running: 0, finished: 0 };
  for (const c of withStatus) counts[c.at]++;
  const order: Record<BoardStatus, number> = { running: 0, upcoming: 1, draft: 2, finished: 3 };
  const shown = withStatus.filter((c) => !filters.status || c.at === filters.status).sort((a, b) => order[a.at] - order[b.at] || b.id - a.id);
  const pages = Math.max(1, Math.ceil(shown.length / STAFF_BOARDS_PAGE));
  const page = Math.min(Math.max(1, filters.page ?? 1), pages);
  const slice = shown.slice((page - 1) * STAFF_BOARDS_PAGE, page * STAFF_BOARDS_PAGE);
  const players = slice.length
    ? await db
        .select({ id: weeklyParticipants.competitionId, n: sql<number>`count(*)::int` })
        .from(weeklyParticipants)
        .where(inArray(weeklyParticipants.competitionId, slice.map((c) => c.id)))
        .groupBy(weeklyParticipants.competitionId)
    : [];
  return {
    rows: slice.map((c) => ({
      id: c.id,
      name: c.name,
      clan: { id: c.clanId, name: c.clanName, slug: c.clanSlug, kind: c.clanKind },
      type: weeklyBadge(c.type, c.hunt),
      status: c.at,
      startDate: c.startDate,
      endDate: c.endDate,
      players: players.find((p) => p.id === c.id)?.n ?? 0,
    })),
    total: shown.length,
    page,
    pages,
    counts,
  };
}

export async function competitionCount(): Promise<number> {
  // clan-scope: global -- platform staff, counting every clan's competitions.
  const [r] = await db.select({ n: count() }).from(weeklyCompetitions);
  return r.n;
}

/** Clans that have run a competition, for the clan filter. */
export async function clansWithCompetitions(): Promise<{ id: number; name: string }[]> {
  // clan-scope: global -- platform staff, the clan filter on /staff/boards.
  return db
    .selectDistinct({ id: hosts.id, name: hosts.name })
    .from(hosts)
    .innerJoin(weeklyCompetitions, eq(weeklyCompetitions.clanId, hosts.id))
    .orderBy(hosts.name);
}
