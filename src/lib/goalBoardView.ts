// What a goals page shows (app/goals/[id]): the character, its goals with progress, what happened
// lately, and the owner's stream when it is live. Progress comes from lib/tileTrackerView, the same
// numbers the plugin's tracker draws, so the page never disagrees with the game.

import { and, asc, desc, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, completions, eventParticipants, players as playersTable, submissions, teams, tiles } from '@/db/schema';
import { mediaForCharacter } from '@/lib/profileMedia';
import { parseEventRules } from '@/lib/eventRules';
import { worldModeDef } from '@/lib/worldModes';
import { statUnit } from '@/lib/tileKinds';
import { tileProgressView } from '@/lib/tileTrackerView';
import { connectedAccountsForPlayer, withLive } from '@/lib/connectedAccounts';
import { goalBoard } from '@/lib/goalBoards';
import { deriveTileIcon, tileGameArt, type TileGameArt } from '@/lib/tileIcons';
import { isManualGoal, goalAmountOf } from '@/lib/goalEditorRules';
import { goalDeadlineText, goalDoneOn, goalDueText, goalPercent, goalProgressText, goalTracksText } from '@/lib/goalBoardRules';
import { itemNames } from '@/lib/gearCheck';
import { goalLevelReqs, levelReqLine, type LevelReqLine } from '@/lib/goalLevelReqs';
import { liveStatsForMembers } from '@/lib/liveStats';
import { countedModes, modeCurrentValue } from '@/lib/modeStats';
import { levelValue } from '@/lib/statLevels';
import { levelFromXp } from '@/lib/xp';
import type { HiscoresSnapshot } from '@/lib/hiscores';

export interface GoalSide {
  teamId: number;
  name: string;
  color: string | null;
  percent: number;
  text: string;
  done: boolean;
}

export interface GoalLine {
  tileId: number;
  /** Head to head: each side's progress on it, the board's own character first. */
  sides: GoalSide[];
  label: string;
  description: string | null;
  icon: string | null;
  /** The same picture as the game client has it, for the plugin panel. */
  art: TileGameArt | null;
  percent: number;
  text: string;
  done: boolean;
  /** Ticked off by hand: nothing tracks it (lib/goalEditorRules isManualGoal). */
  manual: boolean;
  /** The number its owner can change in place (lib/goalEditorRules goalAmountOf), or null. */
  amount: { amount: number; unit: 'level' | 'kills' | 'gp' | 'count' } | null;
  /** The owner set a picture of their own (tiles.icon), not the item's art. */
  customIcon: boolean;
  /** When the board's own character finished it ('3 Dec'), or null. */
  doneOn: string | null;
  /** The goal's own finish-by date ('YYYY-MM-DD'), or null. */
  due: string | null;
  /** 'By 20 Dec', or 'Was due 20 Dec' once it passed unfinished; null without a date or once done. */
  dueText: string | null;
  /** In words, what counts toward it: what the edit form shows, so nobody mistakes it for manual. */
  tracks: string;
  /** An item goal's items; null for other kinds (and for a hand-built collection it can't edit). */
  items: { id: number; name: string }[] | null;
  /** 'any': one of the items counts; 'all': every one of them is needed. Null when not an item goal. */
  itemMatch: 'any' | 'all' | null;
  /** An item goal's number: how many in all ('any'), or of each item ('all'). Null for other kinds. */
  itemCount: number | null;
  /** Levels the goal's item needs (lib/goalLevelReqs), with the character's level beside each. Shown only. */
  reqs: LevelReqLine[];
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
  /** The owner has a streaming channel connected: the page offers its stream tools up front. */
  streams: boolean;
  /** Head to head: both sides with how many goals each has finished. One entry on an ordinary board. */
  versus: { teamId: number; name: string; color: string | null; done: number }[];
  /** A head-to-head board still waiting for its opponent: not started, with an invite link. */
  waiting: boolean;
  /** The invite token while waiting; only ever shown to whoever may manage the board. */
  inviteToken: string | null;
  /** The owner's own avatar and banner for this character (lib/profileMedia), when claimed and not banned. */
  media: { avatar: string | null; avatarStill: string | null; banner: string | null; bannerStill: string | null; bannerPosition: number } | null;
  /** The owner's switch: viewers get the one-time "make a board of your own" line after a call. */
  invite: boolean;
}

/** `itemNames`: name an item goal's items (the edit form's needs), off the shared viewer copy. */
export async function goalBoardPage(eventId: number, opts: { live?: boolean; itemNames?: boolean } = {}): Promise<GoalBoardPage | null> {
  const board = await goalBoard(eventId);
  if (!board) return null;
  const { event } = board;
  // clan-scope: global -- the board's own character.
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, board.accountId), columns: { rsn: true, playerId: true, claimedAt: true } });
  if (!account) return null;
  // clan-scope: global -- the board's one player row.
  const players = await db
    .select({
      id: eventParticipants.id,
      teamId: eventParticipants.teamId,
      accountId: eventParticipants.accountId,
      clanMemberId: eventParticipants.clanMemberId,
      cachedStats: eventParticipants.cachedStats,
      modeStats: eventParticipants.modeStats,
    })
    .from(eventParticipants)
    .where(eq(eventParticipants.eventId, event.id));
  const player = players.find((p) => p.accountId === board.accountId) ?? players[0];
  // clan-scope: global -- this board's sides.
  const teamRows = await db.select({ id: teams.id, name: teams.name, color: teams.color }).from(teams).where(eq(teams.eventId, event.id)).orderBy(asc(teams.id));
  const sideOrder = [...teamRows].sort((a, b) => (a.id === player?.teamId ? -1 : b.id === player?.teamId ? 1 : 0));

  // Board cells only: a combo's parts and a race tile's easier options ride on their tile.
  // clan-scope: global -- the event was resolved above; these are its own tiles.
  const tileRows = await db
    .select()
    .from(tiles)
    .where(and(eq(tiles.eventId, event.id), isNull(tiles.parentTileId), isNull(tiles.easeLevel)))
    .orderBy(asc(tiles.position));
  const mine = player?.teamId ? { teamId: player.teamId, playerId: player.id } : null;
  // When each goal was finished, for the date under a done tile.
  // clan-scope: global -- this board's own completions.
  const doneAtRows = mine
    ? await db
        .select({ tileId: completions.tileId, at: completions.completedAt })
        .from(completions)
        .innerJoin(tiles, eq(tiles.id, completions.tileId))
        .where(and(eq(tiles.eventId, event.id), eq(completions.teamId, mine.teamId)))
    : [];
  const doneAt = new Map(doneAtRows.filter((r) => r.at).map((r) => [r.tileId, r.at!]));
  // Item goals name their items; the names come from the game's item list, cached.
  const anyItems = opts.itemNames && tileRows.some((t) => t.tileType === 'drop' && t.trackedItemIds);
  const none = new Map<number, string>();
  // The list is a fetch when cold: never hold the page more than two seconds for it.
  const names = anyItems ? await Promise.race([itemNames().catch(() => none), new Promise<Map<number, string>>((r) => setTimeout(() => r(none), 2000))]) : none;
  // The character's levels for the level lines: the counted modes' readings on a mode-only board,
  // else the stored hiscores with the plugin's live XP over them. Read once, only when some goal has lines.
  const rules = parseEventRules(event.rules);
  const anyReqs = tileRows.some((t) => goalLevelReqs(t).length > 0);
  const liveXp = anyReqs && player?.clanMemberId != null ? (await liveStatsForMembers([player.clanMemberId])).get(player.clanMemberId) ?? {} : {};
  const counted = countedModes(rules);
  const levelNow = (skill: string): number | null => {
    if (!player) return null;
    if (counted.mainOff) return modeCurrentValue(player.modeStats, counted, [`level:${skill}`], 'skill');
    let snap: HiscoresSnapshot | null = null;
    try {
      snap = player.cachedStats ? (JSON.parse(player.cachedStats) as HiscoresSnapshot) : null;
    } catch {
      snap = null;
    }
    const fromTable = snap ? levelValue(snap, skill) : null;
    const fromLive = liveXp[skill] != null && liveXp[skill] > 0 ? levelFromXp(liveXp[skill]) : null;
    if (fromTable == null && fromLive == null) return null;
    return Math.max(fromTable ?? 0, fromLive ?? 0);
  };
  const goals: GoalLine[] = [];
  for (const tile of tileRows) {
    const allOf = tile.tileType === 'drop' && !tile.trackedItemIds ? allOfItems(tile.itemRequirements, tile.groupMode) : null;
    const items = allOf ?? (tile.tileType === 'drop' && tile.trackedItemIds ? parseItemIds(tile.trackedItemIds).map((id) => ({ id, name: names.get(id) ?? `Item ${id}` })) : null);
    const itemMatch: GoalLine['itemMatch'] = allOf ? 'all' : items ? 'any' : null;
    const view = mine ? await tileProgressView(event, tile, mine, { hidden: false }) : null;
    const team = view?.teams.find((t) => t.teamId === mine?.teamId);
    const current = team?.current ?? 0;
    const goal = view?.goal ?? tile.requiredAmount ?? 1;
    const done = team?.complete ?? false;
    const unit = tile.trackedStat ? statUnit(tile.trackedStat, tile.statType) : null;
    const line = { tileType: tile.tileType, statUnit: unit, current, goal, done };
    const sides = sideOrder.map((t) => {
      const v = view?.teams.find((x) => x.teamId === t.id);
      const sideLine = { tileType: tile.tileType, statUnit: unit, current: v?.current ?? 0, goal, done: v?.complete ?? false };
      return { teamId: t.id, name: t.name, color: t.color, percent: goalPercent(sideLine), text: goalProgressText(sideLine), done: sideLine.done };
    });
    goals.push({
      tileId: tile.id,
      sides,
      label: tile.label,
      description: tile.description,
      icon: deriveTileIcon(tile),
      art: tileGameArt(tile),
      manual: isManualGoal(tile),
      amount: goalAmountOf(tile),
      customIcon: !!tile.icon,
      doneOn: done ? goalDoneOn(doneAt.get(tile.id)) : null,
      due: tile.goalDue ?? null,
      dueText: done ? null : goalDueText(tile.goalDue),
      tracks: goalTracksText(tile, items, itemMatch ?? 'any'),
      itemMatch,
      itemCount: allOf ? allOfCount(tile.itemRequirements) : items ? tile.requiredAmount ?? 1 : null,
      items,
      reqs: goalLevelReqs(tile).map((r) => levelReqLine(r, levelNow(r.skill))),
      percent: goalPercent(line),
      text: goalProgressText(line),
      done,
    });
  }

  const modes = (rules.worldModes ?? []).map((key) => {
    const def = worldModeDef(key);
    return { key, label: def?.label ?? key, icon: def?.icon ?? null };
  });

  // What happened lately: finished goals and credited drops, newest first.
  const labelOf = new Map(tileRows.map((t) => [t.id, t.label]));
  // Head to head, each line says whose it is.
  const sideName = new Map(teamRows.map((t) => [t.id, t.name]));
  const who = (teamId: number | null) => (teamRows.length > 1 && teamId != null && sideName.has(teamId) ? `${sideName.get(teamId)}: ` : '');
  // clan-scope: global -- this board's own rows.
  const [doneRows, creditRows] = await Promise.all([
    db
      .select({ tileId: completions.tileId, teamId: completions.teamId, at: completions.completedAt })
      .from(completions)
      .innerJoin(tiles, eq(tiles.id, completions.tileId))
      .where(eq(tiles.eventId, event.id))
      .orderBy(desc(completions.completedAt))
      .limit(10),
    db
      .select({ tileId: submissions.tileId, teamId: submissions.teamId, note: submissions.note, amount: submissions.amount, at: submissions.createdAt })
      .from(submissions)
      .innerJoin(tiles, eq(tiles.id, submissions.tileId))
      .where(and(eq(tiles.eventId, event.id), isNull(submissions.goal)))
      .orderBy(desc(submissions.createdAt))
      .limit(10),
  ]);
  const feed: GoalFeedLine[] = [
    ...doneRows.filter((r) => r.at && labelOf.has(r.tileId)).map((r) => ({ at: r.at!, text: who(r.teamId) + `Finished ${labelOf.get(r.tileId)}` })),
    ...creditRows.filter((r) => r.at && labelOf.has(r.tileId)).map((r) => ({ at: r.at!, text: who(r.teamId) + (r.note?.trim() || `Progress on ${labelOf.get(r.tileId)}`) })),
  ]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 12);

  // The owner's stream, when the character is claimed and they are live right now.
  let live: GoalStream[] = [];
  let streams = false;
  if (account.claimedAt && opts.live !== false) {
    const links = await withLive(await connectedAccountsForPlayer(account.playerId)).catch(() => []);
    streams = links.some((l) => l.platform === 'twitch' || l.platform === 'kick' || l.platform === 'youtube');
    live = links
      .filter((l) => l.live && l.showOnProfile && (l.platform === 'twitch' || l.platform === 'kick'))
      .map((l) => ({ platform: l.platform as 'twitch' | 'kick', channel: channelOf(l.url, l.handle), url: l.url }))
      .filter((s) => !!s.channel);
  }

  // The streamer's own pictures, same rule as their profile: claimed, and the owner not banned.
  let media: GoalBoardPage['media'] = null;
  if (account.claimedAt) {
    // clan-scope: global -- the character's own person.
    const owner = await db.query.players.findFirst({ where: eq(playersTable.id, account.playerId), columns: { banned: true } });
    if (owner && !owner.banned) {
      const m = await mediaForCharacter(board.accountId, account.playerId);
      if (m.avatar || m.banner) {
        media = {
          avatar: m.avatar?.src ?? null,
          avatarStill: m.avatar?.still ?? null,
          banner: m.banner?.src ?? null,
          bannerStill: m.banner?.still ?? null,
          bannerPosition: m.banner?.position ?? 50,
        };
      }
    }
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
    streams,
    versus: sideOrder.map((t) => ({ teamId: t.id, name: t.name, color: t.color, done: goals.filter((g) => g.sides.some((x) => x.teamId === t.id && x.done)).length })),
    waiting: event.startDate == null && !!event.inviteToken,
    inviteToken: event.startDate == null ? event.inviteToken : null,
    media,
    invite: !rules.noBoardInvite,
  };
}

/**
 * An all-of-these item goal's items: ungrouped requirements only, the shape the goals editor writes.
 * A collection built elsewhere (sets, groups) isn't one the goal editor can rewrite, so it gives null.
 */
function allOfItems(raw: string | null, groupMode: string | null): { id: number; name: string }[] | null {
  if (!raw || groupMode) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v) || v.length === 0) return null;
    const out: { id: number; name: string }[] = [];
    for (const r of v as { itemId?: unknown; name?: unknown; group?: unknown }[]) {
      if (r.group || !Number.isInteger(r.itemId)) return null;
      out.push({ id: r.itemId as number, name: typeof r.name === 'string' ? r.name : `Item ${r.itemId}` });
    }
    return out;
  } catch {
    return null;
  }
}

function allOfCount(raw: string | null): number {
  try {
    const n = Number((JSON.parse(raw ?? '[]') as { requiredAmount?: unknown }[])[0]?.requiredAmount);
    return Number.isInteger(n) && n > 0 ? n : 1;
  } catch {
    return 1;
  }
}

function parseItemIds(raw: string): number[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
  } catch {
    return [];
  }
}

/** The channel name a player embed takes: the last path segment of the channel URL, else the handle. */
function channelOf(url: string | null, handle: string): string {
  const fromUrl = url ? url.replace(/\/+$/, '').split('/').pop() ?? '' : '';
  const name = (fromUrl || handle).replace(/^@/, '').trim();
  return /^[A-Za-z0-9_-]{1,40}$/.test(name) ? name.toLowerCase() : '';
}
