// The viewers' side of a goals board (app/goals/[id]): a stream's audience joining in.
//
//   hype    the goal a viewer wants next. One pick per viewer per board; picking another moves it.
//   call    the goal a viewer thinks finishes next. Settled when the board's next goal is done
//           (lib/goalViewerRules settleCalls); right calls make "Best callers" and the overlay pop-up.
//   follow  a Discord DM when one of the board's goals is done.
//   cheer   a line on a finished goal, shown in "Lately"; the board's owner hides one.
//
// Points and bragging only: nothing here is staked, bought or paid out. A goal is "done" when the
// board's own character has finished it (its completion row); the tick below notices each new finish
// once (goal_finish_seen), settles the calls and tells the followers.

import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { completions, eventParticipants, goalCalls, goalCheers, goalFinishSeen, goalFollows, goalHypes, tiles, users } from '@/db/schema';
import { goalBoard } from '@/lib/goalBoards';
import { cleanCheer, settleCalls } from '@/lib/goalViewerRules';
import { log } from '@/lib/logger';

export interface ViewerCheer {
  id: number;
  tileId: number;
  name: string;
  body: string;
  at: string;
  hidden: boolean;
}

export interface ViewerState {
  /** Per goal: how many viewers hype it, and how many have it as their open call. */
  hype: Record<number, number>;
  calls: Record<number, number>;
  /** The goal with the most hype, when any has some. */
  pick: { tileId: number; hype: number } | null;
  followers: number;
  /** The signed-in viewer's own picks, or nulls. */
  mine: { hype: number | null; call: number | null; following: boolean; cheered: number[] } | null;
  /** Cheers on finished goals, newest first. Hidden ones only for the board's owner. */
  cheers: ViewerCheer[];
  /** Viewers with the most right calls on this board. */
  callers: { name: string; right: number }[];
  /** Right calls per finished goal, for the board and the overlay pop-up. */
  calledRight: Record<number, number>;
}

/** The board's own character's finished goals on it (tile ids). */
async function finishedTiles(eventId: number, accountId: number): Promise<Set<number>> {
  // clan-scope: global -- one goals board and its own player.
  const rows = await db
    .select({ tileId: completions.tileId })
    .from(completions)
    .innerJoin(tiles, eq(tiles.id, completions.tileId))
    .innerJoin(eventParticipants, and(eq(eventParticipants.teamId, completions.teamId), eq(eventParticipants.eventId, eventId), eq(eventParticipants.accountId, accountId)))
    .where(eq(tiles.eventId, eventId));
  return new Set(rows.map((r) => r.tileId));
}

const count = (rows: { tileId: number }[]) => rows.reduce<Record<number, number>>((m, r) => ((m[r.tileId] = (m[r.tileId] ?? 0) + 1), m), {});

export async function viewerState(eventId: number, viewerUserId: number | null, isOwner: boolean): Promise<ViewerState> {
  // clan-scope: global -- one goals board's viewer rows.
  const [hypes, open, settled, followers, cheers] = await Promise.all([
    db.select({ tileId: goalHypes.tileId, userId: goalHypes.userId }).from(goalHypes).where(eq(goalHypes.eventId, eventId)),
    db.select({ tileId: goalCalls.tileId, userId: goalCalls.userId }).from(goalCalls).where(and(eq(goalCalls.eventId, eventId), isNull(goalCalls.settledAt))),
    db
      .select({ tileId: goalCalls.tileId, userId: goalCalls.userId, name: users.displayName })
      .from(goalCalls)
      .innerJoin(users, eq(users.id, goalCalls.userId))
      .where(and(eq(goalCalls.eventId, eventId), eq(goalCalls.correct, true))),
    db.select({ n: sql<number>`count(*)::int` }).from(goalFollows).where(eq(goalFollows.eventId, eventId)),
    db
      .select({ id: goalCheers.id, tileId: goalCheers.tileId, userId: goalCheers.userId, name: users.displayName, body: goalCheers.body, at: goalCheers.createdAt, hiddenAt: goalCheers.hiddenAt })
      .from(goalCheers)
      .innerJoin(users, eq(users.id, goalCheers.userId))
      .where(eq(goalCheers.eventId, eventId))
      .orderBy(desc(goalCheers.createdAt))
      .limit(60),
  ]);
  const hype = count(hypes);
  const top = Object.entries(hype).sort((a, b) => b[1] - a[1])[0];
  const byCaller = new Map<number, { name: string; right: number }>();
  for (const s of settled) byCaller.set(s.userId, { name: s.name, right: (byCaller.get(s.userId)?.right ?? 0) + 1 });
  const following = viewerUserId
    ? !!(await db.query.goalFollows.findFirst({ where: and(eq(goalFollows.eventId, eventId), eq(goalFollows.userId, viewerUserId)) }))
    : false;
  return {
    hype,
    calls: count(open),
    pick: top ? { tileId: Number(top[0]), hype: top[1] } : null,
    followers: followers[0]?.n ?? 0,
    mine: viewerUserId
      ? {
          hype: hypes.find((h) => h.userId === viewerUserId)?.tileId ?? null,
          call: open.find((c) => c.userId === viewerUserId)?.tileId ?? null,
          following,
          cheered: cheers.filter((c) => c.userId === viewerUserId).map((c) => c.tileId),
        }
      : null,
    cheers: cheers
      .filter((c) => isOwner || !c.hiddenAt || c.userId === viewerUserId)
      .map((c) => ({ id: c.id, tileId: c.tileId, name: c.name, body: c.body, at: c.at, hidden: !!c.hiddenAt })),
    callers: [...byCaller.values()].sort((a, b) => b.right - a.right).slice(0, 5),
    calledRight: count(settled),
  };
}

export type ViewerAction =
  | { action: 'hype' | 'unhype' | 'call' | 'uncall' | 'follow' | 'unfollow'; tileId?: number }
  | { action: 'cheer'; tileId: number; body: unknown }
  | { action: 'hide-cheer' | 'show-cheer'; cheerId: number };

/** One viewer action on a board, or why not. `isOwner`: may hide cheers. */
export async function viewerAct(eventId: number, userId: number, act: ViewerAction, isOwner: boolean): Promise<string | null> {
  const board = await goalBoard(eventId);
  if (!board) return 'That board is gone.';
  if (act.action === 'follow') {
    await db.insert(goalFollows).values({ eventId, userId }).onConflictDoNothing();
    return null;
  }
  if (act.action === 'unfollow') {
    await db.delete(goalFollows).where(and(eq(goalFollows.eventId, eventId), eq(goalFollows.userId, userId)));
    return null;
  }
  if (act.action === 'unhype') {
    await db.delete(goalHypes).where(and(eq(goalHypes.eventId, eventId), eq(goalHypes.userId, userId)));
    return null;
  }
  if (act.action === 'uncall') {
    await db.delete(goalCalls).where(and(eq(goalCalls.eventId, eventId), eq(goalCalls.userId, userId), isNull(goalCalls.settledAt)));
    return null;
  }
  if (act.action === 'hide-cheer' || act.action === 'show-cheer') {
    if (!isOwner) return 'Only the board’s owner can hide a cheer.';
    await db
      .update(goalCheers)
      .set({ hiddenAt: act.action === 'hide-cheer' ? sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')` : null })
      .where(and(eq(goalCheers.id, Number(act.cheerId)), eq(goalCheers.eventId, eventId)));
    return null;
  }
  // hype, call and cheer name one of this board's goals.
  const tileId = Number('tileId' in act ? act.tileId : NaN);
  const tile = await db.query.tiles.findFirst({ where: and(eq(tiles.id, tileId), eq(tiles.eventId, eventId), isNull(tiles.parentTileId)), columns: { id: true } });
  if (!tile) return 'That goal is gone.';
  const done = (await finishedTiles(eventId, board.accountId)).has(tileId);
  if (act.action === 'cheer') {
    if (!done) return 'Cheer a goal once it’s done.';
    const body = cleanCheer(act.body);
    if (!body.ok) return body.error;
    await db
      .insert(goalCheers)
      .values({ eventId, tileId, userId, body: body.value })
      .onConflictDoUpdate({ target: [goalCheers.tileId, goalCheers.userId], set: { body: body.value, createdAt: sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')` } });
    return null;
  }
  if (done) return 'That goal is already done.';
  if (act.action === 'hype') {
    await db
      .insert(goalHypes)
      .values({ eventId, tileId, userId })
      .onConflictDoUpdate({ target: [goalHypes.eventId, goalHypes.userId], set: { tileId, createdAt: sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')` } });
    return null;
  }
  // A new call replaces the viewer's open one, and restarts its clock.
  await db.transaction(async (tx) => {
    await tx.delete(goalCalls).where(and(eq(goalCalls.eventId, eventId), eq(goalCalls.userId, userId), isNull(goalCalls.settledAt)));
    await tx.insert(goalCalls).values({ eventId, tileId, userId });
  });
  return null;
}

/**
 * The minutely tick (cron flush-notifications): each goal a goals board's character finished since
 * the last tick settles that board's open calls, drops its hype (it's done), and DMs the followers.
 * Each finish is handled once: claiming its goal_finish_seen row first makes a rerun or a second
 * box a no-op.
 */
export async function goalViewersTick(): Promise<number> {
  // clan-scope: global -- every goals board's new finishes; each is its own board's business.
  const fresh = await db.execute<{ tile_id: number; event_id: number; completed_at: string; label: string; rsn: string | null }>(sql`
    select c.tile_id, t.event_id, min(c.completed_at) as completed_at, t.label, max(p.name) as rsn
    from completions c
    join tiles t on t.id = c.tile_id
    join events e on e.id = t.event_id
    join clans k on k.id = e.clan_id and k.kind = 'goals'
    join event_participants p on p.event_id = e.id and p.team_id = c.team_id and p.account_id = k.goals_account_id
    left join goal_finish_seen s on s.tile_id = c.tile_id
    where s.tile_id is null
    group by c.tile_id, t.event_id, t.label
    order by min(c.completed_at)
    limit 50`);
  let handled = 0;
  for (const f of fresh.rows) {
    const claimed = await db
      .insert(goalFinishSeen)
      .values({ tileId: f.tile_id, eventId: f.event_id, completedAt: f.completed_at })
      .onConflictDoNothing()
      .returning({ tileId: goalFinishSeen.tileId });
    if (claimed.length === 0) continue;
    handled++;
    const open = await db.select().from(goalCalls).where(and(eq(goalCalls.eventId, f.event_id), isNull(goalCalls.settledAt)));
    const settled = settleCalls(open, { tileId: f.tile_id, completedAt: f.completed_at });
    for (const right of [true, false]) {
      const ids = settled.filter((s) => s.correct === right).map((s) => s.id);
      if (ids.length) {
        await db
          .update(goalCalls)
          .set({ settledTileId: f.tile_id, settledAt: sql`to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')`, correct: right })
          .where(inArray(goalCalls.id, ids));
      }
    }
    await db.delete(goalHypes).where(eq(goalHypes.tileId, f.tile_id));
    void tellFollowers(f.event_id, f.rsn ?? 'Your streamer', f.label, settled.filter((s) => s.correct).length).catch((err: unknown) =>
      log.warn('goal-viewers.dm-failed', { message: (err as Error).message }),
    );
  }
  return handled;
}

/** The followers' DMs for one finished goal. Best effort, like every DM (lib/ownershipClaims). */
async function tellFollowers(eventId: number, who: string, goal: string, calledRight: number): Promise<void> {
  const { discordDm } = await import('@/lib/ownershipClaims');
  // clan-scope: global -- one board's followers.
  const rows = await db.select({ userId: goalFollows.userId }).from(goalFollows).where(eq(goalFollows.eventId, eventId)).limit(500);
  const called = calledRight === 1 ? ' One viewer called it.' : calledRight > 1 ? ` ${calledRight} viewers called it.` : '';
  for (const r of rows) {
    await discordDm(r.userId, { title: `${who} finished ${goal}`, description: `A goal on a board you follow is done.${called} Cheer it on the board.` }, `/goals/${eventId}`);
  }
}

/** Right calls per goal on a board, for the overlay (lib/overlay). */
export async function calledRightByTile(eventId: number): Promise<Record<number, number>> {
  // clan-scope: global -- one goals board.
  const rows = await db.select({ tileId: goalCalls.tileId }).from(goalCalls).where(and(eq(goalCalls.eventId, eventId), eq(goalCalls.correct, true), isNotNull(goalCalls.settledAt)));
  return count(rows);
}
