// A clan admin marking a team's progress by hand from a tile's window, the reads and writes (the rules
// are lib/boardMarkRules; who may is the route's call, /api/events/<id>/tiles/<tileId>/marks).
//
// NOT A NEW WAY TO COMPLETE A TILE. "Mark got" files one staff credit (source 'staff': a clan admin's
// correction with no picture, which stands as its own proof in lib/submissions) and then runs the
// ordinary recount, syncDropTileCompletion, which completes the tile, announces it in the clan's
// Discord and checks for a win exactly as for any credit. "Mark done" is lib/completionToggle, the
// same toggle the completions route and platform staff use. What this adds is the trail: one row in
// the clan's audit log per mark, with the admin and the reason.

import { and, eq, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, completions, submissions, teams, tiles } from '@/db/schema';
import { log } from '@/lib/logger';
import { itemMarkAmount, itemMarkNote, markableItems, type MarkableItem } from '@/lib/boardMarkRules';
import { syncDropTileCompletion } from '@/lib/submissions';

type TileRow = typeof tiles.$inferSelect;

export interface MarkTeamState {
  id: number;
  name: string;
  color: string | null;
  done: boolean;
  /** Per piece of the tile's item list: what the team has towards it. Empty on a tile without one. */
  items: { itemId: number; current: number }[];
}

/** What the tile window's admin controls show: every team on the event, done or not, and its pieces. */
export async function boardMarkState(eventId: number, tile: TileRow): Promise<{ items: MarkableItem[]; teams: MarkTeamState[] }> {
  const items = markableItems(tile.itemRequirements);
  const [teamRows, doneRows, totals] = await Promise.all([
    db.select({ id: teams.id, name: teams.name, color: teams.color }).from(teams).where(eq(teams.eventId, eventId)).orderBy(teams.id),
    db.select({ teamId: completions.teamId }).from(completions).where(eq(completions.tileId, tile.id)),
    items.length
      ? db
          .select({ teamId: submissions.teamId, itemId: submissions.itemId, total: sql<number>`COALESCE(SUM(${submissions.amount}), 0)` })
          .from(submissions)
          .where(and(eq(submissions.tileId, tile.id), isNull(submissions.goal)))
          .groupBy(submissions.teamId, submissions.itemId)
      : Promise.resolve([] as { teamId: number; itemId: number | null; total: number }[]),
  ]);
  const done = new Set(doneRows.map((r) => r.teamId));
  const got = new Map<string, number>();
  for (const t of totals) if (t.itemId != null) got.set(`${t.teamId}:${t.itemId}`, Number(t.total));
  return {
    items,
    teams: teamRows.map((t) => ({
      ...t,
      done: done.has(t.id),
      items: items.map((it) => ({ itemId: it.itemId, current: got.get(`${t.id}:${it.itemId}`) ?? 0 })),
    })),
  };
}

export interface ItemMarkResult {
  /** False when the team already had the piece: nothing was filed. */
  changed: boolean;
  amount: number;
  submissionId: number | null;
  completed: boolean;
}

/**
 * File the staff credit for one piece, then recount the tile. The count and the insert sit behind a
 * lock on (tile, team), so two clicks at once file one credit, not two; a piece already got files
 * nothing. The caller has settled who is asking and that the tile, team and item are this event's.
 */
export async function markItemGot(opts: {
  tile: TileRow;
  teamId: number;
  item: MarkableItem;
  by: string;
  reason: string | null;
}): Promise<ItemMarkResult> {
  const { tile, teamId, item } = opts;
  const filed = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${tile.id}, ${teamId})`);
    const [row] = await tx
      .select({ total: sql<number>`COALESCE(SUM(${submissions.amount}), 0)` })
      .from(submissions)
      .where(and(eq(submissions.tileId, tile.id), eq(submissions.teamId, teamId), eq(submissions.itemId, item.itemId), isNull(submissions.goal)));
    const amount = itemMarkAmount(item, Number(row?.total ?? 0));
    if (amount === 0) return null;
    const [sub] = await tx
      .insert(submissions)
      .values({
        tileId: tile.id,
        teamId,
        amount,
        itemId: item.itemId,
        imageUrl: null,
        note: itemMarkNote(item.name, opts.by, opts.reason),
        source: 'staff',
      })
      .returning({ id: submissions.id });
    return { amount, id: sub.id };
  });
  if (!filed) return { changed: false, amount: 0, submissionId: null, completed: false };
  // The ordinary recount: completes, announces and checks for a win as for any credit.
  const sync = await syncDropTileCompletion(tile.id, teamId);
  return { changed: true, amount: filed.amount, submissionId: filed.id, completed: !!sync?.isComplete };
}

/** One clan audit row per mark. Logged, never thrown: the change it describes is already made. */
export async function recordBoardMark(opts: {
  event: { id: number; clanId: number; name: string };
  actorUserId: number;
  by: string;
  line: string;
  detail: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(clanAuditLog).values({
      clanId: opts.event.clanId,
      eventType: 'board_marked',
      actorUserId: opts.actorUserId,
      newValue: JSON.stringify({ subject: opts.event.name, eventId: opts.event.id, by: opts.by, ...opts.detail }),
      notes: `${opts.by}: ${opts.line}`.slice(0, 1000),
    });
  } catch (err) {
    log.error('board-mark.audit-failed', { eventId: opts.event.id, clanId: opts.event.clanId }, err);
  }
}
