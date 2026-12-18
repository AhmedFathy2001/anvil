// Point Hunt region unlocks, the database half (lib/regionUnlocks is the pure half): which regions each
// team holds, the member board's view, the captain's pick and the drawer's region tag.
//
// clan-scope: every read and write here is keyed by an event or team id the caller already scoped.

import { and, asc, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { completions, eventTeamRegions, events, teams, tiles, users } from '@/db/schema';
import { verifyAdmin } from '@/lib/auth';
import { eventBoardTiles } from '@/lib/comboSql';
import { parseStamp } from '@/lib/dbTime';
import { isMissionTile, parseEventRules } from '@/lib/eventRules';
import { logGameMode, postGameMode, teamVoice } from '@/lib/gameModes/common';
import { regionName, type RegionKey } from '@/lib/gameModes/territoryMap';
import { log } from '@/lib/logger';
import {
  ANYWHERE, type RegionProgress, type RegionUnlockRules, type TileRegion, TILE_REGIONS, heldRegions, isTileRegion,
  pickRefusal, regionOpen, regionPlanLine, regionProgress, tileRegion, unlockThresholds,
} from '@/lib/regionUnlocks';
import { viewerTeamIds } from '@/lib/standingsAccess';
import { getTeamStandings } from '@/lib/statStandings';
import { canSeeTeamProgress, type StandingsScope } from '@/lib/standingsVisibility';
import { deriveTileIcon } from '@/lib/tileIcons';
import { tilesForViewer } from '@/lib/tilesForViewer';

type EventRow = typeof events.$inferSelect;
export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

/** The regions one team holds (the implied Misthalin start included). */
export async function teamHeldRegions(eventId: number, teamId: number, rules: RegionUnlockRules): Promise<Set<string>> {
  const rows = await db
    .select({ region: eventTeamRegions.region })
    .from(eventTeamRegions)
    .where(and(eq(eventTeamRegions.eventId, eventId), eq(eventTeamRegions.teamId, teamId)));
  return heldRegions(rules, rows.map((r) => r.region));
}

/** A team's rows in the order they were opened. */
async function teamRows(eventId: number, teamId: number) {
  return db
    .select()
    .from(eventTeamRegions)
    .where(and(eq(eventTeamRegions.eventId, eventId), eq(eventTeamRegions.teamId, teamId)))
    .orderBy(asc(eventTeamRegions.unlockedAt), asc(eventTeamRegions.id));
}

/** Board tiles (no missions, no combo parts) the region rules apply to, each with its region. */
async function regionTiles(eventId: number) {
  const rows = await db.select().from(tiles).where(eventBoardTiles(eventId));
  return rows.filter((t) => !isMissionTile(t)).map((t) => ({ ...t, regionTag: tileRegion(t) }));
}

/** The tile ids a team may watch in the plugin: Anywhere tiles and tiles in its regions. Missions pass separately. */
export async function regionWatchTiles(eventId: number, teamId: number, rules: RegionUnlockRules): Promise<Set<number>> {
  const [held, rows] = await Promise.all([teamHeldRegions(eventId, teamId, rules), regionTiles(eventId)]);
  return new Set(rows.filter((t) => regionOpen(t.regionTag, held)).map((t) => t.id));
}

async function teamPoints(event: Pick<EventRow, 'id' | 'scoringMode'>, teamId: number): Promise<{ points: number; rank: number | null }> {
  const standings = await getTeamStandings(event.id, event.scoringMode ?? 'points');
  const i = standings.findIndex((s) => s.teamId === teamId);
  return { points: i >= 0 ? standings[i].score : 0, rank: i >= 0 ? i + 1 : null };
}

export interface RegionCard {
  key: RegionKey;
  name: string;
  tiles: number;
  points: number;
  /** The biggest tiles, for the pick card's "Top:" line. */
  top: { label: string; points: number }[];
  /** How many of its tiles the viewer's team has finished (0 with no team). */
  done: number;
}

export interface RegionBoardTile {
  id: number;
  label: string;
  icon: string | null;
  points: number;
  region: TileRegion;
  done: boolean;
}

export interface RegionBoardView {
  rules: { max: number; start: RegionUnlockRules['start']; thresholds: number[]; plan: string };
  started: boolean;
  ended: boolean;
  /** Every region's tiles and points on this board (Anywhere not included). */
  regions: RegionCard[];
  anywhere: { tiles: number; points: number };
  tiles: RegionBoardTile[];
  /** The viewer's team, when they are on one. */
  team: null | {
    id: number;
    name: string;
    points: number;
    rank: number | null;
    /** Held regions in the order opened, with what opened each: 'start' or the threshold. */
    held: { region: RegionKey; at: 'start' | number; by: string | null }[];
    progress: RegionProgress;
    /** May pick for the team (captain, team staff, event staff; any member when the team has neither). */
    decider: boolean;
    /** The pick owed is the starting region. */
    startPick: boolean;
  };
  staff: boolean;
  /**
   * Every team's regions, for staff and for anyone the standings let see every team: what each holds,
   * its points and the picks it is owed. Null when the viewer may not see them all.
   */
  teams: null | { id: number; name: string; points: number; held: RegionKey[]; owed: number }[];
}

export async function regionBoardView(
  event: EventRow,
  rules: RegionUnlockRules,
  person: { userId: number | null; playerId: number | null },
  scope: StandingsScope,
  nowMs: number,
): Promise<RegionBoardView> {
  const startMs = parseStamp(event.startDate);
  const endMs = parseStamp(event.forceEndedAt) ?? parseStamp(event.endDate);
  const started = startMs != null && nowMs >= startMs;
  const ended = !!event.forceEndedAt || (endMs != null && nowMs >= endMs);

  const all = await regionTiles(event.id);
  const shown = await tilesForViewer(event, all);
  const any = shown.filter((t) => t.regionTag === ANYWHERE);

  const myTeamIds = person.userId != null || person.playerId != null ? await viewerTeamIds(event.id, person) : [];
  const eventTeams = await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.eventId, event.id));
  const myTeam = myTeamIds.find((t) => eventTeams.some((x) => x.id === t)) ?? null;
  const staff = person.userId != null ? await verifyAdmin().catch(() => false) : false;

  let team: RegionBoardView['team'] = null;
  let doneIds = new Set<number>();
  if (myTeam != null && canSeeTeamProgress(scope, myTeam)) {
    const [rows, pts, voice, done] = await Promise.all([
      teamRows(event.id, myTeam),
      teamPoints(event, myTeam),
      teamVoice(event.id, myTeam),
      db.select({ tileId: completions.tileId }).from(completions).where(eq(completions.teamId, myTeam)),
    ]);
    doneIds = new Set(done.map((d) => d.tileId));
    const t = unlockThresholds(rules);
    const pickerIds = [...new Set(rows.map((r) => r.pickedBy).filter((x): x is number => x != null))];
    const names = pickerIds.length ? await db.select({ id: users.id, name: users.username }).from(users).where(inArray(users.id, pickerIds)) : [];
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    const held: NonNullable<RegionBoardView['team']>['held'] = [];
    if (rules.start === 'misthalin') held.push({ region: 'misthalin', at: 'start', by: null });
    for (const r of rows) {
      if (r.region === 'misthalin' && rules.start === 'misthalin') continue;
      const k = held.length;
      held.push({ region: r.region as RegionKey, at: k === 0 ? 'start' : t[k - 1] ?? 0, by: r.pickedBy != null ? nameOf.get(r.pickedBy) ?? null : null });
    }
    team = {
      id: myTeam,
      name: eventTeams.find((x) => x.id === myTeam)?.name ?? 'Your team',
      points: pts.points,
      rank: pts.rank,
      held,
      progress: regionProgress(rules, pts.points, held.length),
      decider: voice.decider,
      startPick: held.length === 0,
    };
  }

  const regions: RegionCard[] = TILE_REGIONS.filter((r): r is RegionKey => r !== ANYWHERE).map((key) => {
    const mine = shown.filter((t) => t.regionTag === key);
    return {
      key,
      name: regionName(key),
      tiles: mine.length,
      points: mine.reduce((s, t) => s + (t.points ?? 0), 0),
      done: mine.filter((t) => doneIds.has(t.id)).length,
      top: [...mine].sort((a, b) => (b.points ?? 0) - (a.points ?? 0)).slice(0, 2).map((t) => ({ label: t.label, points: t.points ?? 0 })),
    };
  });

  // Every team at once, for staff (and for anyone allowed to see every team's progress).
  let allTeams: RegionBoardView['teams'] = null;
  if (staff || eventTeams.every((t) => canSeeTeamProgress(scope, t.id))) {
    const [rows, standings] = await Promise.all([
      db.select({ teamId: eventTeamRegions.teamId, region: eventTeamRegions.region }).from(eventTeamRegions)
        .where(eq(eventTeamRegions.eventId, event.id)).orderBy(asc(eventTeamRegions.unlockedAt), asc(eventTeamRegions.id)),
      getTeamStandings(event.id, event.scoringMode ?? 'points'),
    ]);
    const pointsOf = new Map(standings.map((s) => [s.teamId, s.score]));
    allTeams = eventTeams
      .map((t) => {
        const held = [...heldRegions(rules, rows.filter((r) => r.teamId === t.id).map((r) => r.region))] as RegionKey[];
        const points = pointsOf.get(t.id) ?? 0;
        return { id: t.id, name: t.name, points, held, owed: regionProgress(rules, points, held.length).pending };
      })
      .sort((a, b) => b.points - a.points);
  }

  return {
    rules: { max: rules.max, start: rules.start, thresholds: unlockThresholds(rules), plan: regionPlanLine(rules) },
    started,
    ended,
    regions,
    anywhere: { tiles: any.length, points: any.reduce((s, t) => s + (t.points ?? 0), 0) },
    tiles: shown.map((t) => ({ id: t.id, label: t.label, icon: deriveTileIcon(t), points: t.points ?? 0, region: t.regionTag, done: doneIds.has(t.id) })),
    team,
    staff,
    teams: allTeams,
  };
}

/**
 * The captain's pick: permanent, one at a time, only when the team is owed one. Locked on the team
 * row so two quick taps can't both land. Then a line in the mode log and the team's Discord, and a
 * catch-up so what the team already did on the region's tiles counts now.
 */
export async function pickRegion(event: EventRow, rules: RegionUnlockRules, teamId: number, region: string, userId: number | null, nowMs: number): Promise<ActionResult> {
  const startMs = parseStamp(event.startDate);
  const endMs = parseStamp(event.forceEndedAt) ?? parseStamp(event.endDate);
  const started = startMs != null && nowMs >= startMs;
  const ended = !!event.forceEndedAt || (endMs != null && nowMs >= endMs);
  const { points } = await teamPoints(event, teamId);

  const result = await db.transaction(async (tx) => {
    await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for('update');
    const rows = await tx.select({ region: eventTeamRegions.region }).from(eventTeamRegions).where(and(eq(eventTeamRegions.eventId, event.id), eq(eventTeamRegions.teamId, teamId)));
    const held = heldRegions(rules, rows.map((r) => r.region));
    const refusal = pickRefusal({ rules, region, held, points, started, ended });
    if (refusal) return { ok: false as const, error: refusal, held };
    await tx.insert(eventTeamRegions).values({ eventId: event.id, teamId, region, unlockedAt: new Date(nowMs).toISOString(), pickedBy: userId }).onConflictDoNothing();
    held.add(region);
    return { ok: true as const, held };
  });
  if (!result.ok) return { ok: false, error: result.error };

  const name = regionName(region);
  const [team] = await db.select({ name: teams.name }).from(teams).where(eq(teams.id, teamId));
  const [picker] = userId != null ? await db.select({ name: users.username }).from(users).where(eq(users.id, userId)) : [];
  const progress = regionProgress(rules, points, result.held.size);
  const isStart = result.held.size === 1;
  const nextLine = progress.full ? 'That was the last region.' : progress.next != null ? `Next pick at ${progress.next} points.` : '';
  const who = picker?.name ?? 'The captain';
  const text = isStart
    ? `${who} picked ${name} as ${team?.name ?? 'the team'}'s starting region.`
    : `${who} picked ${name}. Its tiles score from now. ${nextLine}`.trim();
  await logGameMode(event.id, [{ kind: 'region', teamId, subject: region, text }]).catch(() => undefined);
  const threshold = isStart ? null : unlockThresholds(rules)[result.held.size - 2] ?? null;
  postGameMode(event, 'regions', {
    title: threshold != null ? `${team?.name ?? 'A team'} reached ${threshold} points` : `${team?.name ?? 'A team'} picked a starting region`,
    description: text,
    teamId,
  });
  if (started) void creditOpenedRegion(event.id, teamId, region).catch((err) => log.warn('regions.catch-up-failed', { eventId: event.id, teamId, region }, err));
  return { ok: true, message: `${name} unlocked.` };
}

/** Re-run the completion checks on a newly opened region's tiles for one team: add-only, as the maintenance recompute. */
async function creditOpenedRegion(eventId: number, teamId: number, region: string): Promise<void> {
  const rows = (await regionTiles(eventId)).filter((t) => t.regionTag === region);
  if (!rows.length) return;
  const done = new Set((await db.select({ tileId: completions.tileId }).from(completions).where(and(eq(completions.teamId, teamId), inArray(completions.tileId, rows.map((r) => r.id))))).map((r) => r.tileId));
  const open = rows.filter((t) => !done.has(t.id) && !t.autoTrackDisabled);
  const isStat = (t: (typeof open)[number]) => !!t.trackedStat && !!t.statType && !!t.statGoal;
  const { syncDropTileCompletion } = await import('@/lib/submissions');
  const { creditStatTilesForTeam } = await import('@/lib/statTileCredit');
  const { syncComboParent } = await import('@/lib/comboCompletion');
  const { isComboTile } = await import('@/lib/combo');
  for (const t of open.filter((x) => !isStat(x) && !isComboTile(x))) await syncDropTileCompletion(t.id, teamId);
  const stats = open.filter(isStat);
  if (stats.length) await creditStatTilesForTeam({ eventId, teamId, statTiles: stats });
  for (const t of open.filter((x) => isComboTile(x))) await syncComboParent(t.id, teamId);
}

/** The drawer's Region field: a region or Anywhere set by hand, or null to go back to auto. */
export async function setTileRegion(eventId: number, tileId: number, region: string | null): Promise<ActionResult> {
  if (region != null && !isTileRegion(region)) return { ok: false, error: 'Pick a region or Anywhere.' };
  const [row] = await db.select({ id: tiles.id }).from(tiles).where(and(eq(tiles.id, tileId), eq(tiles.eventId, eventId), isNull(tiles.parentTileId)));
  if (!row) return { ok: false, error: 'Tile not found.' };
  // updatedAt is left alone: it is the editor's save-conflict stamp, and this field sits in the same drawer.
  await db.update(tiles).set({ region }).where(eq(tiles.id, tileId));
  return { ok: true };
}

/** Is region unlocks on for this event row? */
export function regionRulesOf(event: Pick<EventRow, 'rules' | 'scoringMode'>): RegionUnlockRules | null {
  if (event.scoringMode !== 'points') return null;
  return parseEventRules(event.rules).regionUnlocks ?? null;
}
