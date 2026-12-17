// Territory war: what one viewer may see of the board (the GET of /api/events/:id/territory). The
// standings curtain (lib/standingsVisibility) holds: while it is down, a player sees their own team's
// holds, results and points and nothing that tells them how anyone else is doing; staff see it all.
//
// clan-scope: the caller scoped the event (readableEventForRequest); everything here is keyed by it.

import { verifyCaptain, verifyUser } from '@/lib/auth';
import { canSeeTeamProgress, standingsHiddenNotice } from '@/lib/standingsVisibility';
import { standingsScopeForSession, viewerTeamIds } from '@/lib/standingsAccess';
import { COMPETE_LABEL, isCompeteMeasure } from '@/lib/competeRules';
import type { TerritoryRules } from '@/lib/gameModes/rules';
import { recentGameModeLog, suggestionTallies, teamVoice, type SuggestionTally } from '@/lib/gameModes/common';
import {
  type TerritoryAwards, TERRITORY_HOW_TO_PLAY, areasHeld, canAttack, heldByTeam, incomePerHour, nextRotationMs, regionOrder, regionTilesAt, regionWorth, rotationMs, rotationSlot,
  slotDay, slotStartMs, territoryAwards, territoryPoints,
} from '@/lib/gameModes/territory';
import { deriveTileIcon } from '@/lib/tileIcons';
import { AREAS, REGIONS, regionName, type RegionKey } from '@/lib/gameModes/territoryMap';
import { tilesForViewer } from '@/lib/tilesForViewer';
import { db } from '@/db';
import { eventParticipants, gameModeChoices } from '@/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { boardTiles, eventEndMs, eventTeams, holdingsOf, loadHolds, loadHomes, standingWords, territoryStandings, tsMs } from '@/lib/gameModes/territoryDb';
import type { events } from '@/db/schema';

type EventRow = typeof events.$inferSelect;

export interface TerritoryRegionView {
  key: RegionKey;
  name: string;
  content: string;
  tileId: number | null;
  tileLabel: string | null;
  /** How the tile is won: "Fastest", "Most". */
  measure: string | null;
  /** The challenge's icon (lib/tileIcons), through our image cache. Null before the board is revealed. */
  icon: string | null;
  /** Points an hour it earns its holder. */
  worth: number;
  /** The holder now. Null = unclaimed, or hidden by the curtain (see `hidden`). */
  holderTeamId: number | null;
  hidden: boolean;
  /** ISO: held since. */
  since: string | null;
  /** The team whose home this is. */
  homeTeamId: number | null;
  /** The best visible result: who, and in words. */
  best: { teamId: number; words: string; by: string | null } | null;
  /** The viewer team's own best. */
  mine: { words: string; by: string | null } | null;
  /**
   * While it runs: the best visible result of a team that could take it from its holder, and how far
   * behind the holder's result it is ("9 kills"). Null when unclaimed, hidden or nobody is pressing.
   */
  challenger: { teamId: number; words: string; by: string | null; behind: string | null } | null;
  /** Visible teams that may attack it now (the holder included). */
  attackers: number[];
  /** Can the viewer's team take it now. */
  canAttack: boolean;
  /**
   * Rotating regions: the region's pool in order (labels only once the viewer may see the tiles),
   * where the live tile sits in it, and the tile live a day from now. Null with rotation off.
   */
  pool: { tileId: number; label: string | null; icon: string | null }[] | null;
  poolIndex: number | null;
  tomorrow: { tileId: number; label: string | null; icon: string | null } | null;
}

export interface TerritoryTeamView {
  id: number;
  name: string;
  color: string;
  home: RegionKey | null;
  /** Null when hidden by the curtain. */
  regions: number | null;
  income: number | null;
  points: number | null;
  areas: string[] | null;
}

export interface TerritoryView {
  eventId: number;
  phase: 'setup' | 'live' | 'ended';
  startAt: string | null;
  endAt: string | null;
  now: string;
  rules: Omit<TerritoryRules, 'regions' | 'pools'>;
  /**
   * Rotating regions (rules.rotateHours). Null when rotation is off or no region has more than one
   * tile. `nextAt` = the next switch (null at the last); `tomorrowAt` = the moment "Tomorrow" shows.
   */
  rotation: { hours: number; onRotate: 'keep' | 'open'; day: number; nextAt: string | null; tomorrowAt: string | null } | null;
  howTo: string;
  curtain: string | null;
  regions: TerritoryRegionView[];
  teams: TerritoryTeamView[];
  areas: { key: string; name: string; regions: RegionKey[]; holderTeamId: number | null }[];
  viewer: { signedIn: boolean; teamId: number | null; member: boolean; decider: boolean; staff: boolean };
  focus: { region: RegionKey | null; suggestions: SuggestionTally[] } | null;
  homeSuggestions: SuggestionTally[] | null;
  feed: { id: number; kind: string; text: string; at: string; teamId: number | null }[];
  /** After the end: the recap's awards, from the hold history. */
  awards: TerritoryAwards | null;
}

async function names(ids: number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ id: eventParticipants.id, name: eventParticipants.name }).from(eventParticipants).where(inArray(eventParticipants.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** The viewer's team on this event (first of theirs), or null for a spectator. */
async function viewerTeam(eventId: number, teamIdsInEvent: number[]): Promise<number | null> {
  const user = await verifyUser();
  const mine = user ? await viewerTeamIds(eventId, { userId: user.userId, playerId: user.playerId }) : [];
  const captain = await verifyCaptain().catch(() => null);
  const all = [...mine, ...(captain ? [captain.teamId] : [])].filter((t) => teamIdsInEvent.includes(t));
  return all[0] ?? null;
}

export async function territoryView(event: EventRow, rules: TerritoryRules, nowMs = Date.now()): Promise<TerritoryView> {
  const startMs = tsMs(event.startDate);
  const endMs = eventEndMs(event);
  const phase: TerritoryView['phase'] = endMs != null && nowMs >= endMs ? 'ended' : startMs != null && nowMs >= startMs ? 'live' : 'setup';
  const [teamRows, homes, holds, tileRows, scope] = await Promise.all([
    eventTeams(event.id),
    loadHomes(event.id),
    loadHolds(event.id),
    boardTiles(event.id),
    standingsScopeForSession(event),
  ]);
  const teamIds = teamRows.map((t) => t.id);
  const myTeam = await viewerTeam(event.id, teamIds);
  // A spectator's voice on no team: staff or nothing.
  const voice = await teamVoice(event.id, myTeam ?? -1);
  const user = await verifyUser();
  const staff = voice.staff;
  const visible = (teamId: number | null | undefined) => teamId != null && (staff || teamId === myTeam || canSeeTeamProgress(scope, teamId));

  const ranked = phase === 'setup' ? null : await territoryStandings(event, rules, tileRows, phase === 'ended' && endMs != null ? endMs - 1 : nowMs);
  const standings = ranked?.standings ?? [];
  const tileOf = new Map(standings.map((t) => [t.tileId, t]));
  const atMs = phase === 'ended' && endMs != null ? endMs - 1 : nowMs;
  const byRegion = regionTilesAt(rules, tileRows, rotationSlot(rules, startMs, atMs));
  // Rotation: what "Tomorrow" shows is the tiles live a day on (before the start, a day after it).
  const order = regionOrder(rules, tileRows);
  const rotating = rotationMs(rules) > 0 && Object.values(order).some((p) => new Set(p).size > 1) && phase !== 'ended';
  const liveSlot = rotationSlot(rules, startMs, atMs);
  // The slot live a day from now, and when it begins (the switch "Tomorrow" shows). A 48h rotation
  // may have no switch by then: tomorrow is today's tiles.
  const tomorrowSlot = rotationSlot(rules, startMs, (startMs != null && nowMs < startMs ? startMs : nowMs) + 24 * 3_600_000);
  const tomorrowMs = startMs != null && tomorrowSlot > liveSlot ? slotStartMs(rules, startMs, tomorrowSlot) : null;
  const tomorrowMap = rotating ? regionTilesAt(rules, tileRows, tomorrowSlot) : null;
  // Which tile decides a region is worked out from every tile, but what a tile SAYS (its name, its
  // measure) only from the tiles this viewer may see: nothing before the board is revealed.
  const shownTiles = await tilesForViewer(event, tileRows);
  const labelOf = new Map(shownTiles.map((t) => [t.id, t.label]));
  const iconOf = new Map(shownTiles.map((t) => [t.id, deriveTileIcon(t)]));
  const competeOf = new Map(shownTiles.map((t) => [t.id, t.compete]));
  const tileBrief = (id: number) => ({ tileId: id, label: labelOf.get(id) ?? null, icon: iconOf.get(id) ?? null });
  const measureOf = (m: unknown) => (isCompeteMeasure(m) ? COMPETE_LABEL[m] : null);
  const holdings = holdingsOf(holds);
  const held = heldByTeam(holdings);
  const homeOf = new Map(homes.map((h) => [h.regionKey, h.teamId]));
  const homeByTeam = new Map(homes.map((h) => [h.teamId, h.regionKey as RegionKey]));
  const playerIds = standings.flatMap((t) => t.standings.filter((s) => visible(s.teamId)).map((s) => s.playerId).filter((p): p is number => p != null));
  const who = await names([...new Set(playerIds)]);
  const myHeld = myTeam != null ? held.get(myTeam) ?? new Set<string>() : new Set<string>();

  const regions: TerritoryRegionView[] = REGIONS.map((r) => {
    const tileId = byRegion[r.key];
    const tile = tileId != null ? tileOf.get(tileId) : undefined;
    const holder = holdings[r.key] ?? null;
    const show = holder == null || visible(holder);
    const seen = (tile?.standings ?? []).filter((s) => visible(s.teamId));
    const best = seen[0];
    const mine = myTeam != null ? tile?.standings.find((s) => s.teamId === myTeam) : undefined;
    const openHold = holds.find((h) => h.regionKey === r.key && h.toAt == null);
    const live = phase === 'live';
    // Who is pressing the holder: the best visible result of a team allowed to take it.
    const held0 = show && holder != null ? tile?.standings.find((s) => s.teamId === holder) : undefined;
    const press = live && show && holder != null
      ? seen.find((s) => s.teamId !== holder && canAttack(r.key, held.get(s.teamId) ?? new Set(), rules.attack))
      : undefined;
    const gapMeasure = tile && tile.measure !== 'score';
    const challenger = press && tile
      ? {
          teamId: press.teamId,
          words: standingWords(tile, press.value),
          by: press.playerId != null ? who.get(press.playerId) ?? null : null,
          behind: held0 && gapMeasure ? standingWords(tile, Math.abs(held0.value - press.value)) : null,
        }
      : null;
    return {
      key: r.key,
      name: r.name,
      content: r.content,
      tileId,
      tileLabel: tileId != null ? labelOf.get(tileId) ?? null : null,
      measure: measureOf(tileId != null && labelOf.has(tileId) ? tile?.measure ?? competeOf.get(tileId) : null),
      icon: tileId != null ? iconOf.get(tileId) ?? null : null,
      worth: regionWorth(r.key, rules),
      holderTeamId: show ? holder : null,
      hidden: !show,
      since: show && openHold ? openHold.fromAt : null,
      homeTeamId: homeOf.get(r.key) ?? null,
      best: best && tile ? { teamId: best.teamId, words: standingWords(tile, best.value), by: best.playerId != null ? who.get(best.playerId) ?? null : null } : null,
      mine: mine && tile ? { words: standingWords(tile, mine.value), by: mine.playerId != null ? who.get(mine.playerId) ?? null : null } : null,
      challenger,
      attackers: live ? teamIds.filter((t) => visible(t) && (holder === t || canAttack(r.key, held.get(t) ?? new Set(), rules.attack))) : [],
      canAttack: live && myTeam != null && (holder === myTeam || canAttack(r.key, myHeld, rules.attack)),
      pool: rotating && order[r.key].length ? order[r.key].map(tileBrief) : null,
      poolIndex: rotating && order[r.key].length ? liveSlot % order[r.key].length : null,
      tomorrow: tomorrowMap?.[r.key] != null ? tileBrief(tomorrowMap[r.key]!) : null,
    };
  });

  const points = startMs != null
    ? territoryPoints(holds.map((h) => ({ region: h.regionKey, teamId: h.teamId, fromMs: tsMs(h.fromAt) ?? startMs, toMs: tsMs(h.toAt) })), { startMs, endMs }, nowMs, rules)
    : new Map();
  const teamsView: TerritoryTeamView[] = teamRows.map((t) => {
    const show = visible(t.id);
    const h = held.get(t.id) ?? new Set<string>();
    return {
      id: t.id,
      name: t.name,
      color: t.color,
      home: homeByTeam.get(t.id) ?? null,
      regions: show ? h.size : null,
      income: show ? (phase === 'live' ? incomePerHour(h, rules) : 0) : null,
      points: show ? points.get(t.id)?.points ?? 0 : null,
      areas: show ? areasHeld(h) : null,
    };
  });

  let focus: TerritoryView['focus'] = null;
  let homeSuggestions: TerritoryView['homeSuggestions'] = null;
  if (myTeam != null && (voice.member || voice.decider)) {
    const [choice] = await db.select({ subject: gameModeChoices.subject }).from(gameModeChoices).where(and(eq(gameModeChoices.teamId, myTeam), eq(gameModeChoices.kind, 'focus'))).limit(1);
    focus = { region: (choice?.subject as RegionKey) ?? null, suggestions: await suggestionTallies(myTeam, 'focus', voice.userId) };
    if (rules.homes === 'captains' && phase === 'setup') homeSuggestions = await suggestionTallies(myTeam, 'home', voice.userId);
  }

  const feed = (await recentGameModeLog(event.id, 30))
    .filter((e) => staff || !scope.hidden || visible(e.teamId) || (e.otherTeamId != null && visible(e.otherTeamId)) || e.kind === 'home')
    // Behind the curtain a line can reach the viewer because it names THEIR team (a region taken from
    // them). It must not name the hidden team that took it, so it is said without them.
    .map((e) => {
      const hiddenActor = !staff && scope.hidden && e.kind !== 'home' && !visible(e.teamId);
      return hiddenActor
        ? { id: e.id, kind: e.kind, text: e.kind === 'capture' && e.subject ? `Another team took ${regionName(e.subject)} from you.` : 'Another team made a move against you.', at: e.at, teamId: null }
        : { id: e.id, kind: e.kind, text: e.text, at: e.at, teamId: e.teamId };
    });

  return {
    eventId: event.id,
    phase,
    startAt: startMs != null ? new Date(startMs).toISOString() : null,
    endAt: endMs != null ? new Date(endMs).toISOString() : null,
    now: new Date(nowMs).toISOString(),
    rules: { flip: rules.flip, homes: rules.homes, attack: rules.attack, pointsPerHour: rules.pointsPerHour, regionWorth: rules.regionWorth, areaBonus: rules.areaBonus, rotateHours: rules.rotateHours, onRotate: rules.onRotate },
    rotation: rotating
      ? {
          hours: rules.rotateHours,
          onRotate: rules.onRotate,
          day: slotDay(rules, liveSlot),
          nextAt: (() => {
            const n = nextRotationMs(rules, startMs, endMs, nowMs);
            return n != null ? new Date(n).toISOString() : null;
          })(),
          tomorrowAt: tomorrowMs != null ? new Date(tomorrowMs).toISOString() : null,
        }
      : null,
    howTo: TERRITORY_HOW_TO_PLAY,
    curtain: scope.hidden && !staff ? standingsHiddenNotice(scope) : null,
    regions,
    teams: teamsView,
    areas: AREAS.map((a) => {
      const holder = teamIds.find((t) => visible(t) && a.regions.every((r) => holdings[r] === t)) ?? null;
      return { key: a.key, name: a.name, regions: a.regions, holderTeamId: holder };
    }),
    viewer: { signedIn: !!user, teamId: myTeam, member: voice.member, decider: voice.decider, staff },
    focus,
    homeSuggestions,
    feed,
    awards: phase === 'ended' && startMs != null && endMs != null
      ? territoryAwards(holds.map((h) => ({ regionKey: h.regionKey, teamId: h.teamId, fromMs: tsMs(h.fromAt) ?? startMs, toMs: tsMs(h.toAt) })), { startMs, endMs }, (t) => visible(t))
      : null,
  };
}
