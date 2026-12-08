// The viewers' side of a goals board (app/goals/[id]): a stream's audience joining in.
//
//   call    the goal a viewer thinks finishes next. One open call per viewer per board; the most
//           called goal is chat's call, on the board and the overlay. Settled when the board's next
//           goal is done (lib/goalViewerRules settleCalls); right calls make "Called it" and the
//           overlay pop-up.
//   follow  a Discord DM when one of the board's goals is done.
//   cheer   a line on a finished goal, shown in "Lately"; the board's owner hides one.
//
// Points and bragging only: nothing here is staked, bought or paid out. A goal is "done" when the
// board's own character has finished it (its completion row); the tick below notices each new finish
// once (goal_finish_seen), settles the calls and tells the followers.

import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { completions, eventParticipants, goalCalls, goalCheers, goalFinishSeen, goalFollows, tiles, users } from '@/db/schema';
import { goalBoard } from '@/lib/goalBoards';
import { cleanCheer, settleCalls } from '@/lib/goalViewerRules';
import { log } from '@/lib/logger';
import { cachedShared, forgetShared } from '@/lib/pulseCache';

export interface ViewerCheer {
  id: number;
  tileId: number;
  name: string;
  body: string;
  at: string;
  hidden: boolean;
}

export interface ViewerState {
  /** Per goal: how many viewers have it as their open call. */
  calls: Record<number, number>;
  /** Chat's call: the goal with the most open calls, when any has some. */
  pick: { tileId: number; calls: number } | null;
  followers: number;
  /** The signed-in viewer's own picks, or nulls. */
  mine: { call: number | null; following: boolean; cheered: number[] } | null;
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

const tally = (rows: { tileId: number; n: number }[]) => Object.fromEntries(rows.map((r) => [r.tileId, Number(r.n)])) as Record<number, number>;

/** How long a board's crowd numbers are shared between page loads (per process). */
const SHARED_MS = 3000;

interface BoardCrowd {
  calls: Record<number, number>;
  followers: number;
  cheers: (ViewerCheer & { userId: number })[];
  callers: { name: string; right: number }[];
  calledRight: Record<number, number>;
}

/**
 * The crowd's side of one board: the same for every viewer, so a stream's whole chat opening the
 * board at once reads it from the database once per few seconds (lib/pulseCache), and every count is
 * one grouped query, never the rows themselves.
 */
async function boardCrowd(eventId: number): Promise<BoardCrowd> {
  // clan-scope: global -- one goals board's viewer rows.
  const n = sql<number>`count(*)::int`;
  const [open, right, followers, cheers, callers] = await Promise.all([
    db.select({ tileId: goalCalls.tileId, n }).from(goalCalls).where(and(eq(goalCalls.eventId, eventId), isNull(goalCalls.settledAt))).groupBy(goalCalls.tileId),
    db.select({ tileId: goalCalls.tileId, n }).from(goalCalls).where(and(eq(goalCalls.eventId, eventId), eq(goalCalls.correct, true))).groupBy(goalCalls.tileId),
    db.select({ n }).from(goalFollows).where(eq(goalFollows.eventId, eventId)),
    db
      .select({ id: goalCheers.id, tileId: goalCheers.tileId, userId: goalCheers.userId, name: users.displayName, body: goalCheers.body, at: goalCheers.createdAt, hiddenAt: goalCheers.hiddenAt })
      .from(goalCheers)
      .innerJoin(users, eq(users.id, goalCheers.userId))
      .where(eq(goalCheers.eventId, eventId))
      .orderBy(desc(goalCheers.createdAt))
      .limit(60),
    db
      .select({ name: users.displayName, right: n })
      .from(goalCalls)
      .innerJoin(users, eq(users.id, goalCalls.userId))
      .where(and(eq(goalCalls.eventId, eventId), eq(goalCalls.correct, true)))
      .groupBy(goalCalls.userId, users.displayName)
      .orderBy(desc(n))
      .limit(5),
  ]);
  return {
    calls: tally(open),
    followers: followers[0]?.n ?? 0,
    cheers: cheers.map((c) => ({ id: c.id, tileId: c.tileId, userId: c.userId, name: c.name, body: c.body, at: c.at, hidden: !!c.hiddenAt })),
    callers: callers.map((c) => ({ name: c.name, right: Number(c.right) })),
    calledRight: tally(right),
  };
}

/**
 * The board's viewers' side, as `viewerUserId` sees it. The crowd numbers are shared for a few
 * seconds; the board's owner always gets them fresh (they're the one watching their own edits land).
 */
export async function viewerState(eventId: number, viewerUserId: number | null, isOwner: boolean): Promise<ViewerState> {
  const crowd = isOwner ? await boardCrowd(eventId) : await cachedShared(`goal-crowd:${eventId}`, () => boardCrowd(eventId), SHARED_MS);
  const top = Object.entries(crowd.calls).sort((a, b) => b[1] - a[1])[0];
  let mine: ViewerState['mine'] = null;
  if (viewerUserId) {
    // clan-scope: global -- the viewer's own rows on one board.
    const [call, follow, cheered] = await Promise.all([
      db.select({ tileId: goalCalls.tileId }).from(goalCalls).where(and(eq(goalCalls.eventId, eventId), eq(goalCalls.userId, viewerUserId), isNull(goalCalls.settledAt))).limit(1),
      db.select({ userId: goalFollows.userId }).from(goalFollows).where(and(eq(goalFollows.eventId, eventId), eq(goalFollows.userId, viewerUserId))).limit(1),
      db.select({ tileId: goalCheers.tileId }).from(goalCheers).where(and(eq(goalCheers.eventId, eventId), eq(goalCheers.userId, viewerUserId))),
    ]);
    mine = { call: call[0]?.tileId ?? null, following: follow.length > 0, cheered: cheered.map((c) => c.tileId) };
  }
  return {
    calls: crowd.calls,
    pick: top ? { tileId: Number(top[0]), calls: top[1] } : null,
    followers: crowd.followers,
    mine,
    cheers: crowd.cheers.filter((c) => isOwner || !c.hidden || c.userId === viewerUserId).map((c) => ({ id: c.id, tileId: c.tileId, name: c.name, body: c.body, at: c.at, hidden: c.hidden })),
    callers: crowd.callers,
    calledRight: crowd.calledRight,
  };
}

export type ViewerAction =
  | { action: 'call' | 'uncall' | 'follow' | 'unfollow'; tileId?: number }
  | { action: 'cheer'; tileId: number; body: unknown }
  | { action: 'hide-cheer' | 'show-cheer'; cheerId: number };

/** One viewer action on a board, or why not. `isOwner`: may hide cheers. */
export async function viewerAct(eventId: number, userId: number, act: ViewerAction, isOwner: boolean): Promise<string | null> {
  const out = await applyViewerAct(eventId, userId, act, isOwner);
  // Whoever acted sees their own change straight away (on this process; others catch up in seconds).
  if (out === null) forgetShared(`goal-crowd:${eventId}`);
  return out;
}

async function applyViewerAct(eventId: number, userId: number, act: ViewerAction, isOwner: boolean): Promise<string | null> {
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
  // call and cheer name one of this board's goals.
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
  // A new call replaces the viewer's open one, and restarts its clock.
  await db.transaction(async (tx) => {
    await tx.delete(goalCalls).where(and(eq(goalCalls.eventId, eventId), eq(goalCalls.userId, userId), isNull(goalCalls.settledAt)));
    await tx.insert(goalCalls).values({ eventId, tileId, userId });
  });
  return null;
}

/**
 * The minutely tick (cron flush-notifications): each goal a goals board's character finished since
 * the last tick settles that board's open calls and DMs the followers.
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
    forgetShared(`goal-crowd:${f.event_id}`);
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
  const rows = await db
    .select({ tileId: goalCalls.tileId, n: sql<number>`count(*)::int` })
    .from(goalCalls)
    .where(and(eq(goalCalls.eventId, eventId), eq(goalCalls.correct, true)))
    .groupBy(goalCalls.tileId);
  return tally(rows);
}
