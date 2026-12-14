// The database half of lib/raceHideAhead: load a race's veil, and work out who is looking.
//
// Cheap when off: every caller asks raceHideOn(event) first (a parse of the rules it already has),
// so a board without the setting never touches the database here.

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { completions, eventEditors, events, teams, tiles, users } from '@/db/schema';
import { verifyCaptain, verifyPlayer, verifyUser, type UserPayload } from '@/lib/auth';
import { isEventOver } from '@/lib/eventLock';
import { parseEventRules, visibleTiles, type RaceHideAhead } from '@/lib/eventRules';
import {
  HIDDEN_RACE_TILE_LABEL,
  buildRaceVeil,
  hiddenFromAnotherTeam,
  maskRaceTiles,
  raceSeenFor,
  raceTileHidden,
  type RaceVeil,
  type RaceViewer,
} from '@/lib/raceHideAhead';
import { raceGraph, teamRoute, type TeamRoute } from '@/lib/raceRoutes';
import { eventRaceOpts, loadRacePicksFor } from '@/lib/raceRoutePicks';
import { isStandingsStaff, viewerTeamIds } from '@/lib/standingsAccess';
import { tileWorkKeptOff } from '@/lib/boardOwner';
import { ttlMemo } from '@/lib/ttlMemo';
import { dropHiddenEase, easeHiddenFromOthers, easeVisibleFor, loadEaseContext } from '@/lib/raceEaseDb';

export interface RaceHideEvent {
  id: number;
  clanId?: number;
  format: string | null;
  rules: string | null;
  startDate?: string | null;
  endDate?: string | null;
  forceEndedAt?: string | null;
}

/** The setting in force right now: off unless it's a race that hasn't finished. */
export function raceHideMode(event: RaceHideEvent): RaceHideAhead {
  if (event.format !== 'tilerace') return 'off';
  const mode = parseEventRules(event.rules).raceHideAhead;
  if (mode === 'off') return 'off';
  // Once the race is over there is nothing left to reach: the whole board shows.
  if (isEventOver(event)) return 'off';
  return mode;
}

export const raceHideOn = (event: RaceHideEvent): boolean => raceHideMode(event) !== 'off';

export async function loadRaceVeilFresh(event: RaceHideEvent, mode: Exclude<RaceHideAhead, 'off'>): Promise<RaceVeil> {
  // clan-scope: global -- the event row came from a caller that already scoped it.
  const board = visibleTiles(
    parseEventRules(event.rules),
    await db.select().from(tiles).where(and(eq(tiles.eventId, event.id), isNull(tiles.parentTileId))),
  );
  const graph = raceGraph(board);
  const ids = [...graph.byId.keys()];
  const [teamRows, doneRows] = await Promise.all([
    db.select({ id: teams.id }).from(teams).where(eq(teams.eventId, event.id)),
    ids.length
      ? db.select({ teamId: completions.teamId, tileId: completions.tileId }).from(completions).where(inArray(completions.tileId, ids))
      : Promise.resolve([] as { teamId: number; tileId: number }[]),
  ]);
  const picks = await loadRacePicksFor(event, teamRows.map((t) => t.id));
  const opts = eventRaceOpts(event);
  const doneBy = new Map<number, number[]>();
  for (const r of doneRows) doneBy.set(r.teamId, [...(doneBy.get(r.teamId) ?? []), r.tileId]);
  const routes = new Map<number, TeamRoute>();
  for (const t of teamRows) routes.set(t.id, teamRoute(graph, doneBy.get(t.id) ?? [], picks?.get(t.id) ?? null, opts));
  return buildRaceVeil(mode, graph, routes);
}

/**
 * The race's veil, or null when nothing is hidden. Memoised for a moment per event: one Discord
 * fan-out or one board poll asks several times, and a finish only ever reveals more.
 */
export async function loadRaceVeil(event: RaceHideEvent): Promise<RaceVeil | null> {
  const mode = raceHideMode(event);
  if (mode === 'off') return null;
  return ttlMemo(`race-veil:${event.id}:${mode}`, () => loadRaceVeilFresh(event, mode), 3_000);
}

/**
 * Sees through "Also hide from event staff": the clan's owner, the platform owner (users.isOwner),
 * and anyone holding this board's own tile-editing grant (event_editors, role 'editor') — the board
 * can't be authored otherwise. Not the clan's admins or moderators, not team staff.
 */
export async function seesThroughStaffHide(eventId: number, user: Pick<UserPayload, 'userId' | 'isOwner'> | null): Promise<boolean> {
  if (!user) return false;
  if (user.isOwner) return true;
  // clan-scope: global -- the platform owner flag is the person's own.
  const row = await db.query.users.findFirst({ where: eq(users.id, user.userId), columns: { isOwner: true } });
  if (row?.isOwner) return true;
  // The board's organizer (lib/boardOwner) wrote it, so hiding it from them hides nothing.
  // clan-scope: global -- the callers already scoped the event id.
  const board = await db.query.events.findFirst({ where: eq(events.id, eventId), columns: { ownerUserId: true } });
  if (board?.ownerUserId != null && board.ownerUserId === user.userId) return true;
  const grant = await db.query.eventEditors.findFirst({
    where: and(eq(eventEditors.eventId, eventId), eq(eventEditors.userId, user.userId), eq(eventEditors.role, 'editor')),
    columns: { id: true },
  });
  return !!grant;
}

/** May this person switch "Also hide from event staff" on or off? The clan owner or the platform owner. */
export async function mayChangeStaffHide(user: Pick<UserPayload, 'userId' | 'isOwner'> | null): Promise<boolean> {
  if (!user) return false;
  if (user.isOwner) return true;
  // clan-scope: global -- the platform owner flag is the person's own.
  const row = await db.query.users.findFirst({ where: eq(users.id, user.userId), columns: { isOwner: true } });
  return row?.isOwner === true;
}

/**
 * Who a signed-in person is to this race. Staff see through while only players are hidden from;
 * under "Also hide from event staff" they get the staff view unless they see through (above).
 * Everyone else reads as their own teams.
 */
export async function raceViewerFor(
  event: RaceHideEvent,
  mode: Exclude<RaceHideAhead, 'off'>,
  user: Pick<UserPayload, 'userId' | 'playerId' | 'isOwner'> | null,
  extraTeamIds: number[] = [],
): Promise<RaceViewer> {
  let staff = false;
  if (user) {
    staff = event.clanId != null && (await isStandingsStaff({ id: event.id, clanId: event.clanId }, user.userId));
    // "Hide the tiles from other staff" (lib/boardOwner): those staff don't see past what some team
    // has reached, as if the race hid tiles from staff too.
    const keptOff = staff && (await tileWorkKeptOff(event.id));
    if (staff && mode === 'players' && !keptOff) return 'all';
    if (await seesThroughStaffHide(event.id, user)) return 'all';
  }
  const teamIds = [...new Set([...(user ? await viewerTeamIds(event.id, { userId: user.userId, playerId: user.playerId }) : []), ...extraTeamIds])];
  // Staff who also play read as their team: a moderator on a team gets no head start.
  if (staff && !teamIds.length) return 'staff';
  return { teamIds };
}

/** The viewer behind this web request (session, plus the legacy captain and player cookies). */
export async function raceViewerForSession(event: RaceHideEvent, mode: Exclude<RaceHideAhead, 'off'>): Promise<RaceViewer> {
  const user = await verifyUser();
  const extra = [(await verifyCaptain())?.teamId, (await verifyPlayer())?.teamId].filter((t): t is number => typeof t === 'number');
  return raceViewerFor(event, mode, user, extra);
}

/** What this web request may read of the race: the veil and the tile ids in view (null = all). */
export async function raceSeenForSession(event: RaceHideEvent): Promise<{ veil: RaceVeil | null; seen: Set<number> | null }> {
  const veil = await loadRaceVeil(event);
  if (!veil) return { veil: null, seen: null };
  const viewer = await raceViewerForSession(event, veil.mode);
  // Staff read what some team can already see so they can review its proof. Before the start no
  // team is playing, so there is nothing to review and nothing shows: not the start tile either.
  if (viewer === 'staff' && event.startDate && new Date(event.startDate) > new Date()) return { veil, seen: new Set() };
  return { veil, seen: raceSeenFor(veil, viewer) };
}

/**
 * EASIER OPTIONS (lib/raceEase) ride every one of these gates, whether or not the race hides tiles
 * ahead: an easier option that isn't live for the viewer is dropped from the list altogether. Staff
 * see them all (unless "Also hide from event staff" is on, when they see what any team has live).
 */
async function dropEaseForSession<T extends { id: number }>(event: RaceHideEvent, list: T[]): Promise<T[]> {
  const ctx = await loadEaseContext(event);
  if (!ctx || ctx.over) return list;
  const mode = raceHideMode(event);
  const viewer = await raceViewerForSession(event, mode === 'off' ? 'players' : mode);
  return dropHiddenEase(ctx, easeVisibleFor(ctx, viewer), list);
}

async function dropEaseForTeams<T extends { id: number }>(event: RaceHideEvent, teamIds: number[], list: T[]): Promise<T[]> {
  const ctx = await loadEaseContext(event);
  if (!ctx || ctx.over) return list;
  return dropHiddenEase(ctx, easeVisibleFor(ctx, { teamIds }), list);
}

/** The tiles as this web request may read them: hidden ones masked (lib/raceHideAhead maskRaceTiles). */
export async function maskRaceTilesForSession<T extends { id: number; label?: string | null; parentTileId?: number | null }>(
  event: RaceHideEvent,
  list: T[],
): Promise<T[]> {
  if (event.format !== 'tilerace') return list;
  list = await dropEaseForSession(event, list);
  if (!raceHideOn(event)) return list;
  const { veil, seen } = await raceSeenForSession(event);
  return maskRaceTiles(veil, seen, list);
}

/** The tiles as one team sees them (the plugin, a team's own push or channel). */
export async function maskRaceTilesForTeams<T extends { id: number; label?: string | null; parentTileId?: number | null }>(
  event: RaceHideEvent,
  teamIds: number[],
  list: T[],
): Promise<T[]> {
  if (event.format !== 'tilerace') return list;
  list = await dropEaseForTeams(event, teamIds, list);
  if (!raceHideOn(event)) return list;
  const veil = await loadRaceVeil(event);
  return maskRaceTiles(veil, raceSeenFor(veil, { teamIds }), list);
}

/** What a staff-side tile tool says when "Also hide from event staff" keeps this caller out. */
export const STAFF_HIDE_ERROR =
  'This race hides tiles from event staff. Only the clan owner, the board\'s organizer and its tile editors can see or change them.';

/**
 * Does "Also hide from event staff" keep THIS web caller out of the whole-board tile tools (bulk
 * edits, import, export, history, the route map's save)? Off on every other board.
 */
export async function staffHideBlocksSession(event: RaceHideEvent): Promise<boolean> {
  if (raceHideMode(event) !== 'staff') return false;
  return !(await seesThroughStaffHide(event.id, await verifyUser()));
}

/** Is this one tile a locked "?" for the web caller (a single-tile read or edit)? */
export async function raceTileHiddenForSession(event: RaceHideEvent, tile: { id: number; parentTileId?: number | null }): Promise<boolean> {
  if (event.format !== 'tilerace') return false;
  // An easier option that isn't live for this caller (lib/raceEase) is hidden like a "?".
  if (tile.parentTileId != null && (await dropEaseForSession(event, [tile])).length === 0) return true;
  if (!raceHideOn(event)) return false;
  const { veil, seen } = await raceSeenForSession(event);
  return raceTileHidden(veil, seen, tile);
}

/**
 * Tile authoring (the Board & tiles page, one tile's read, save and delete) under "Also hide from
 * event staff": a caller it keeps out gets EVERY tile as a locked "?", the start and the tiles some
 * team has reached included. What a team can see is for reviewing its proof, not for reading or
 * rewriting the board. Anyone else (a player, staff who also play) reads the board as their session does.
 */
export async function staffKeptOutOfAuthoring(event: RaceHideEvent): Promise<boolean> {
  if (await tileWorkKeptOff(event.id)) return true;
  if (!(await staffHideBlocksSession(event))) return false;
  return (await raceViewerForSession(event, 'staff')) === 'staff';
}

export async function maskRaceTilesForAuthoring<T extends { id: number; label?: string | null; parentTileId?: number | null }>(
  event: RaceHideEvent,
  list: T[],
): Promise<T[]> {
  if (!(await staffKeptOutOfAuthoring(event))) return maskRaceTilesForSession(event, list);
  return maskRaceTiles(await loadRaceVeil(event), new Set(), list);
}

/** Is this one tile a locked "?" for the web caller on the authoring side (above)? */
export async function raceTileHiddenForAuthoring(event: RaceHideEvent, tile: { id: number; parentTileId?: number | null }): Promise<boolean> {
  // "Hide the tiles from other staff" (lib/boardOwner) locks every tile, on any kind of board.
  if (await tileWorkKeptOff(event.id)) return true;
  if (!(await staffKeptOutOfAuthoring(event))) return raceTileHiddenForSession(event, tile);
  return raceTileHidden(await loadRaceVeil(event), new Set(), tile);
}

/** staffHideBlocksSession by event id, for the routes that haven't loaded the event yet. */
export async function staffHideBlocksEventId(eventId: number): Promise<boolean> {
  // clan-scope: global -- the caller already scoped the event id to this request's clan.
  const event = await db.query.events.findFirst({
    where: eq(events.id, eventId),
    columns: { id: true, clanId: true, format: true, rules: true, startDate: true, endDate: true, forceEndedAt: true },
  });
  return event ? staffHideBlocksSession(event) : false;
}

/**
 * Is this tile still a locked "?" for some team other than `teamId`? Then a Discord post, feed line
 * or chat line naming it stays with that team (lib/standingsVisibility curtainRoute). A combo part
 * counts as its combo. False on every board without the setting.
 */
export async function raceTileHiddenFromOthers(eventId: number, tileId: number, teamId: number | null | undefined): Promise<boolean> {
  // clan-scope: global -- the caller already scoped the event id.
  const event = await db.query.events.findFirst({
    where: eq(events.id, eventId),
    columns: { id: true, clanId: true, format: true, rules: true, startDate: true, endDate: true, forceEndedAt: true },
  });
  if (!event) return false;
  // An easier option only a lifeline opened (lib/raceEase) is the spending team's alone.
  if (await easeHiddenFromOthers(event, tileId)) return true;
  if (!raceHideOn(event)) return false;
  const veil = await loadRaceVeil(event);
  if (!veil) return false;
  let cell = tileId;
  if (!veil.covered.has(cell)) {
    const row = await db.query.tiles.findFirst({ where: eq(tiles.id, tileId), columns: { parentTileId: true } });
    if (row?.parentTileId == null) return false;
    cell = row.parentTileId;
  }
  return hiddenFromAnotherTeam(veil, cell, teamId);
}

/**
 * For a reply anyone in a shared Discord channel may read: rows naming race tiles that some team
 * still sees as a locked "?" lose the name. Rows carry `tileId` and `label`; others pass through.
 */
export async function publicRaceLabels<R extends { tileId: number; label: string }>(event: RaceHideEvent, rows: R[]): Promise<R[]> {
  if (event.format !== 'tilerace' || !rows.length) return rows;
  // An easier option the clock hasn't opened for everyone (lib/raceEase) keeps its name too.
  const ease = await loadEaseContext(event);
  if (ease && !ease.over) {
    rows = rows.map((r) => (ease.optionIds.has(r.tileId) && !ease.timedLive.has(r.tileId) ? { ...r, label: HIDDEN_RACE_TILE_LABEL } : r));
  }
  if (!raceHideOn(event)) return rows;
  const veil = await loadRaceVeil(event);
  return rows.map((r) => (raceTileHidden(veil, veil?.everyone ?? null, { id: r.tileId }) ? { ...r, label: HIDDEN_RACE_TILE_LABEL } : r));
}

/** What the editor-grant routes say when "Also hide from event staff" keeps the caller out. */
export const STAFF_HIDE_GRANT_ERROR =
  'This race hides tiles from event staff. Only the clan owner can give or take away tile editing on it.';

/**
 * Tile editing on a board under "Also hide from event staff" sees through the hide
 * (seesThroughStaffHide), so while it's on only the clan owner (or the platform owner) may hand it
 * out or take it back. Any other board, or a treasurer grant: not blocked.
 */
export async function editorGrantBlocked(
  eventIds: number[],
  user: Pick<UserPayload, 'userId' | 'isOwner'> | null,
): Promise<boolean> {
  if (!eventIds.length) return false;
  // clan-scope: global -- the callers already scoped every id to their clan.
  const rows = await db
    .select({ id: events.id, rules: events.rules, format: events.format })
    .from(events)
    .where(inArray(events.id, eventIds));
  // The stored setting, whether or not the race has ended: a grant outlives the race.
  const staffHidden = rows.some((e) => e.format === 'tilerace' && parseEventRules(e.rules).raceHideAhead === 'staff');
  return staffHidden && !(await mayChangeStaffHide(user));
}

/** What a Discord post about a hide-ahead race needs to know (lib/raceSharedPosts). */
export interface RacePostVeil {
  /** One of the named tiles is still a locked "?" for some team other than the posting one. */
  hiddenFromOthers: boolean;
  /** The step (0-based) of the first named route tile, and the race's last step. */
  step: number | null;
  lastStep: number;
  /** That tile's road letter when its step has several tiles ("B"), so the step line says which one. */
  road?: string | null;
  /** The names of every tile the public can't see yet: a shared post must carry none of them. */
  hiddenLabels: string[];
}

/** Every tile's label and combo parent on an event, memoised with the veil. */
function eventTileLabels(eventId: number): Promise<{ id: number; label: string; parentTileId: number | null }[]> {
  // clan-scope: global -- the caller already scoped the event id.
  return ttlMemo(`race-labels:${eventId}`, () => db.select({ id: tiles.id, label: tiles.label, parentTileId: tiles.parentTileId }).from(tiles).where(eq(tiles.eventId, eventId)), 3_000);
}

/**
 * The veil as one Discord post sees it, or null when the race hides nothing (any other board, the
 * setting off, the race over). `tileIds` are the tiles the post names (combo parts count as their
 * combo); `teamId` the team it is about.
 */
export async function racePostVeil(event: RaceHideEvent, tileIds: number[], teamId: number | null | undefined): Promise<RacePostVeil | null> {
  if (!raceHideOn(event)) return null;
  const veil = await loadRaceVeil(event);
  if (!veil) return null;
  const rows = await eventTileLabels(event.id);
  const parentOf = new Map(rows.map((r) => [r.id, r.parentTileId]));
  const cell = (id: number) => (veil.covered.has(id) ? id : (parentOf.get(id) ?? id));
  const cells = tileIds.map(cell).filter((id) => veil.covered.has(id));
  const hiddenFromOthers = cells.some((id) => hiddenFromAnotherTeam(veil, id, teamId));
  const step = cells.map((id) => veil.stepOf.get(id)).find((s): s is number => s != null) ?? null;
  // A name the public can see on another tile isn't a secret: only names that are hidden everywhere.
  const visible = new Set<string>();
  const hidden = new Set<string>();
  for (const r of rows) {
    const id = r.parentTileId ?? r.id;
    (raceTileHidden(veil, veil.everyone, { id }) ? hidden : visible).add(r.label.trim().toLowerCase());
  }
  const hiddenLabels = rows.map((r) => r.label).filter((l) => hidden.has(l.trim().toLowerCase()) && !visible.has(l.trim().toLowerCase()));
  const road = cells.map((id) => veil.roadOf.get(id)).find((r): r is string => !!r) ?? null;
  return { hiddenFromOthers, step, lastStep: veil.lastStep, road, hiddenLabels: [...new Set(hiddenLabels)] };
}
