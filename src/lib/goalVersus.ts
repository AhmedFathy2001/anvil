// Head-to-head goals boards: two characters racing the same goals. The board's owner makes a copy
// with an invite link; whoever opens it joins with one of their own verified characters, and the
// race starts for both at that moment (the same start line, so nobody gets a head start). The
// copy lives on the challenger's goals host, so only the challenger edits it; the opponent plays.

import { and, count, desc, eq, inArray, isNull, ne } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clans, eventParticipants, events, teams } from '@/db/schema';
import { seatEventPlayer } from '@/lib/eventPlayers';
import { newInviteToken } from '@/lib/friendEvents';
import { copyTiles } from '@/lib/practice';
import { goalBoard, goalBoardsOf, goalsHostOf } from '@/lib/goalBoards';
import { GOALS_KIND, MAX_GOAL_BOARDS } from '@/lib/goalBoardRules';

const SIDE_COLORS = ['#d4a017', '#60a5fa'] as const;

/** A board's two sides' names in order, so a page can say "A vs B". */
async function teamCount(eventId: number): Promise<number> {
  // clan-scope: global -- one goals board's teams.
  const [{ n }] = await db.select({ n: count() }).from(teams).where(eq(teams.eventId, eventId));
  return Number(n);
}

export type VersusResult = { ok: true; eventId: number } | { ok: false; error: string };

/**
 * A head-to-head copy of one of the character's goals boards: same goals, same game modes, its own
 * end date (`endDate`, optional), and an invite link. It waits, not started, until somebody joins.
 * The caller has checked the viewer may manage the source board's character.
 */
export async function createVersusBoard(opts: { sourceEventId: number; endDate: string | null }): Promise<VersusResult> {
  const board = await goalBoard(opts.sourceEventId);
  if (!board) return { ok: false, error: 'That isn’t a goals board.' };
  // A head-to-head board has two sides, or one and an invite while it waits; an ordinary one never has an invite.
  if (board.event.inviteToken || (await teamCount(board.event.id)) !== 1) return { ok: false, error: 'This board is already head to head.' };
  const host = await goalsHostOf(board.accountId);
  if (!host) return { ok: false, error: 'That isn’t a goals board.' };
  if ((await goalBoardsOf(board.accountId)).length >= MAX_GOAL_BOARDS) {
    return { ok: false, error: `A character can keep ${MAX_GOAL_BOARDS} goals boards.` };
  }
  // clan-scope: global -- the source board's own cells.
  const tileIds = (await db.query.tiles.findMany({ where: (t, { and: a, eq: e, isNull: n }) => a(e(t.eventId, board.event.id), n(t.parentTileId)), columns: { id: true } })).map((t) => t.id);
  if (tileIds.length === 0) return { ok: false, error: 'Add a goal first: there is nothing to race yet.' };
  // clan-scope: global -- the challenger's character, for its side's name.
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, board.accountId), columns: { rsn: true } });
  if (!account) return { ok: false, error: 'That character is gone.' };

  const eventId = await db.transaction(async (tx) => {
    const [ev] = await tx
      .insert(events)
      .values({
        clanId: host.id,
        name: board.event.name,
        format: 'bingo',
        scoringMode: 'points',
        boardSize: 0,
        teamPlacement: 'solo',
        entry: 'approval',
        visibility: 'public',
        // Not started: the race begins for both sides when the opponent joins (joinVersusBoard).
        startDate: null,
        endDate: opts.endDate,
        tilesRevealed: 1,
        startNotified: 1,
        rules: board.event.rules,
        inviteToken: newInviteToken(),
      })
      .returning({ id: events.id });
    await copyTiles(tx, board.event, tileIds, ev.id, 0, Date.now());
    return ev.id;
  });
  const [team] = await db.insert(teams).values({ eventId, name: account.rsn, color: SIDE_COLORS[0] }).returning({ id: teams.id });
  const seatId = await seatEventPlayer({ clanId: host.id, eventId, accountId: board.accountId });
  await db.insert(eventParticipants).values({ eventId, clanMemberId: seatId, accountId: board.accountId, name: account.rsn, teamId: team.id });
  return { ok: true, eventId };
}

/** The head-to-head board an invite link opens, while it still waits for its opponent. */
export async function versusInvite(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  // clan-scope: global -- the token is the capability; the host is checked by goalBoard.
  const ev = await db.query.events.findFirst({ where: and(eq(events.inviteToken, token), isNull(events.startDate)), columns: { id: true } });
  if (!ev) return null;
  const board = await goalBoard(ev.id);
  if (!board || (await teamCount(ev.id)) !== 1) return null;
  return board;
}

/**
 * Join a waiting head-to-head board with `accountId`, one of the joiner's own verified characters
 * (the caller has checked that). Starts the race for both sides now.
 */
export async function joinVersusBoard(token: string, accountId: number): Promise<VersusResult> {
  const board = await versusInvite(token);
  if (!board) return { ok: false, error: 'This invite has been used or is no longer open.' };
  if (board.accountId === accountId) return { ok: false, error: 'Pick a different character from the one that made it.' };
  // clan-scope: global -- the joiner's character, for its side's name.
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { rsn: true } });
  if (!account) return { ok: false, error: 'That character is gone.' };
  const now = new Date().toISOString();
  // Claim the invite first: two people pressing Join at once can't both get in.
  const claimed = await db
    .update(events)
    .set({ startDate: now, inviteToken: null })
    .where(and(eq(events.id, board.event.id), eq(events.inviteToken, token), isNull(events.startDate)))
    .returning({ id: events.id });
  if (claimed.length === 0) return { ok: false, error: 'Somebody else took this one.' };
  const host = await goalsHostOf(board.accountId);
  const [team] = await db.insert(teams).values({ eventId: board.event.id, name: account.rsn, color: SIDE_COLORS[1] }).returning({ id: teams.id });
  const seatId = await seatEventPlayer({ clanId: host!.id, eventId: board.event.id, accountId });
  await db.insert(eventParticipants).values({ eventId: board.event.id, clanMemberId: seatId, accountId, name: account.rsn, teamId: team.id });
  // Both start lines at the same moment.
  // clan-scope: global -- this board's two players.
  const players = await db.select({ id: eventParticipants.id }).from(eventParticipants).where(eq(eventParticipants.eventId, board.event.id));
  void import('@/lib/startingStats').then((m) => m.captureStartingStats(board.event.id, players.map((p) => p.id))).catch(() => {});
  return { ok: true, eventId: board.event.id };
}

/** Head-to-head boards these characters play on someone else's goals host: the joiner's side of the list. */
export async function versusBoardsJoined(accountIds: number[]): Promise<{ id: number; name: string; endDate: string | null; forceEndedAt: string | null; accountId: number }[]> {
  if (accountIds.length === 0) return [];
  // clan-scope: global -- the viewer's own characters' seats on goals hosts that are not theirs.
  return db
    .select({ id: events.id, name: events.name, endDate: events.endDate, forceEndedAt: events.forceEndedAt, accountId: eventParticipants.accountId })
    .from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .innerJoin(clans, eq(clans.id, events.clanId))
    .where(and(inArray(eventParticipants.accountId, accountIds), eq(clans.kind, GOALS_KIND), ne(clans.goalsAccountId, eventParticipants.accountId)))
    .orderBy(desc(events.id))
    .then((rows) => rows.filter((r): r is typeof r & { accountId: number } => r.accountId != null));
}
