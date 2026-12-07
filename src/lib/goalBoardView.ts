// What a goals page shows (app/goals/[id]): the character, its goals with progress, what happened
// lately, and the owner's stream when it is live. Progress comes from lib/tileTrackerView, the same
// numbers the plugin's tracker draws, so the page never disagrees with the game.

import { and, asc, desc, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, completions, eventParticipants, submissions, tiles } from '@/db/schema';
import { parseEventRules } from '@/lib/eventRules';
import { worldModeDef } from '@/lib/worldModes';
import { statUnit } from '@/lib/tileKinds';
import { tileProgressView } from '@/lib/tileTrackerView';
import { connectedAccountsForPlayer, withLive } from '@/lib/connectedAccounts';
import { goalBoard } from '@/lib/goalBoards';
import { goalDeadlineText, goalPercent, goalProgressText } from '@/lib/goalBoardRules';

export interface GoalLine {
  tileId: number;
  label: string;
  description: string | null;
  icon: string | null;
  percent: number;
  text: string;
  done: boolean;
}

export interface GoalFeedLine {
  at: string;
  text: string;
}

export interface GoalStream {
  platform: 'twitch' | 'kick';
  /** The channel name the platform's player takes. */
  channel: string;
  url: string | null;
}

export interface GoalBoardPage {
  eventId: number;
  name: string;
  rsn: string;
  accountId: number;
  /** The character's person (accounts.player_id), for the owner check. */
  accountPlayerId: number;
  claimed: boolean;
  hostSlug: string;
  modes: { key: string; label: string; icon: string | null }[];
  mainGameOff: boolean;
  deadline: string;
  over: boolean;
  goals: GoalLine[];
  doneCount: number;
  feed: GoalFeedLine[];
  /** The owner's live channels right now (Twitch, Kick); empty when offline or unclaimed. */
  live: GoalStream[];
}

export async function goalBoardPage(eventId: number, opts: { live?: boolean } = {}): Promise<GoalBoardPage | null> {
  const board = await goalBoard(eventId);
  if (!board) return null;
  const { event } = board;
  // clan-scope: global -- the board's own character.
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, board.accountId), columns: { rsn: true, playerId: true, claimedAt: true } });
  if (!account) return null;
  // clan-scope: global -- the board's one player row.
  const player = await db.query.eventParticipants.findFirst({ where: eq(eventParticipants.eventId, event.id), columns: { id: true, teamId: true } });

  // Board cells only: a combo's parts and a race tile's easier options ride on their tile.
  // clan-scope: global -- the event was resolved above; these are its own tiles.
  const tileRows = await db
    .select()
    .from(tiles)
    .where(and(eq(tiles.eventId, event.id), isNull(tiles.parentTileId), isNull(tiles.easeLevel)))
    .orderBy(asc(tiles.position));
  const mine = player?.teamId ? { teamId: player.teamId, playerId: player.id } : null;
  const goals: GoalLine[] = [];
  for (const tile of tileRows) {
    const view = mine ? await tileProgressView(event, tile, mine, { hidden: false }) : null;
    const team = view?.teams.find((t) => t.teamId === mine?.teamId);
    const current = team?.current ?? 0;
    const goal = view?.goal ?? tile.requiredAmount ?? 1;
    const done = team?.complete ?? false;
    const line = { tileType: tile.tileType, statUnit: tile.trackedStat ? statUnit(tile.trackedStat, tile.statType) : null, current, goal, done };
    goals.push({
      tileId: tile.id,
      label: tile.label,
      description: tile.description,
      icon: tile.icon,
      percent: goalPercent(line),
      text: goalProgressText(line),
      done,
    });
  }

  const rules = parseEventRules(event.rules);
  const modes = (rules.worldModes ?? []).map((key) => {
    const def = worldModeDef(key);
    return { key, label: def?.label ?? key, icon: def?.icon ?? null };
  });

  // What happened lately: finished goals and credited drops, newest first.
  const labelOf = new Map(tileRows.map((t) => [t.id, t.label]));
  // clan-scope: global -- this board's own rows.
  const [doneRows, creditRows] = await Promise.all([
    db
      .select({ tileId: completions.tileId, at: completions.completedAt })
      .from(completions)
      .innerJoin(tiles, eq(tiles.id, completions.tileId))
      .where(eq(tiles.eventId, event.id))
      .orderBy(desc(completions.completedAt))
      .limit(10),
    db
      .select({ tileId: submissions.tileId, note: submissions.note, amount: submissions.amount, at: submissions.createdAt })
      .from(submissions)
      .innerJoin(tiles, eq(tiles.id, submissions.tileId))
      .where(and(eq(tiles.eventId, event.id), isNull(submissions.goal)))
      .orderBy(desc(submissions.createdAt))
      .limit(10),
  ]);
  const feed: GoalFeedLine[] = [
    ...doneRows.filter((r) => r.at && labelOf.has(r.tileId)).map((r) => ({ at: r.at!, text: `Finished ${labelOf.get(r.tileId)}` })),
    ...creditRows.filter((r) => r.at && labelOf.has(r.tileId)).map((r) => ({ at: r.at!, text: r.note?.trim() || `Progress on ${labelOf.get(r.tileId)}` })),
  ]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 12);

  // The owner's stream, when the character is claimed and they are live right now.
  let live: GoalStream[] = [];
  if (account.claimedAt && opts.live !== false) {
    const links = await withLive(await connectedAccountsForPlayer(account.playerId)).catch(() => []);
    live = links
      .filter((l) => l.live && l.showOnProfile && (l.platform === 'twitch' || l.platform === 'kick'))
      .map((l) => ({ platform: l.platform as 'twitch' | 'kick', channel: channelOf(l.url, l.handle), url: l.url }))
      .filter((s) => !!s.channel);
  }

  return {
    eventId: event.id,
    name: event.name,
    rsn: account.rsn,
    accountId: board.accountId,
    accountPlayerId: account.playerId,
    claimed: account.claimedAt != null,
    hostSlug: board.hostSlug,
    modes,
    mainGameOff: !!rules.mainGameOff,
    deadline: goalDeadlineText(event.endDate, event.forceEndedAt),
    over: !!event.forceEndedAt || (event.endDate != null && Date.parse(event.endDate) <= Date.now()),
    goals,
    doneCount: goals.filter((g) => g.done).length,
    feed,
    live,
  };
}

/** The channel name a player embed takes: the last path segment of the channel URL, else the handle. */
function channelOf(url: string | null, handle: string): string {
  const fromUrl = url ? url.replace(/\/+$/, '').split('/').pop() ?? '' : '';
  const name = (fromUrl || handle).replace(/^@/, '').trim();
  return /^[A-Za-z0-9_-]{1,40}$/.test(name) ? name.toLowerCase() : '';
}
