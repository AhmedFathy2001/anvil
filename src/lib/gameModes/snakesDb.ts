// Shortcuts and skulls (rules.snakes): the tick, the rolls, and everything the board route reads and
// writes. The rules themselves are pure (lib/gameModes/snakes); this file only loads and stores.
//
//   - At the start: every team is put before step 1 (with a Ring of life when the host chose 'start').
//   - Every minute: a team whose tile is done rolls ('auto' at once, 'captain' an hour after it was
//     done if nobody pressed Roll), and a team stuck past the swap time plus an hour swaps itself.
//   - A roll: picks up the step's Ring of life if it has one, rolls the die on the server, walks, and
//     lets a shortcut or skull move the team. Logged to game_mode_log, which is also the one record of
//     which jumps were used. The first team over the line ends the event (unless the host said not to).
//
// clan-scope: every read and write is keyed by an event id the caller (the cron, or a route that
// scoped the event with eventForRequest / readableEventForRequest) already holds.

import { endStepPending } from '@/lib/practiceScope';
import { randomInt } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { completions, events, gameModeLog, snakesTeams, teams, tiles } from '@/db/schema';
import { verifyAdmin } from '@/lib/auth';
import { eventBoardTiles } from '@/lib/comboSql';
import { parseStamp } from '@/lib/dbTime';
import { isMissionTile } from '@/lib/eventRules';
import { log } from '@/lib/logger';
import { captureRaceOpenStats } from '@/lib/revealStatsCapture';
import { viewerTeamIds } from '@/lib/standingsAccess';
import { canSeeTeamProgress, type StandingsScope } from '@/lib/standingsVisibility';
import { deriveTileIcon } from '@/lib/tileIcons';
import { tilesForViewer } from '@/lib/tilesForViewer';
import type { SnakesRules } from '@/lib/gameModes/rules';
import { type GameModeLogEntry, logGameMode, postGameMode, recentGameModeLog, teamVoice } from '@/lib/gameModes/common';
import {
  JUMP_KINDS, type JumpUse, type Move, autoRollDue, jumpGone, jumpStateFor, moveWords, resolveRoll, roadOf, roadSeed, snakesOrder, stuckState, swapStep,
} from '@/lib/gameModes/snakes';

type EventRow = typeof events.$inferSelect;
type TeamRow = typeof snakesTeams.$inferSelect;

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

const iso = (ms: number) => new Date(ms).toISOString();
const ms = (s: string | null | undefined) => parseStamp(s);

/** The road's tiles, in board order: step 1 is the first. Missions sit beside the road, not on it. */
export async function roadTiles(eventId: number) {
  const rows = await db
    .select({
      id: tiles.id, label: tiles.label, icon: tiles.icon, position: tiles.position, mission: tiles.mission,
      tileType: tiles.tileType, trackedStat: tiles.trackedStat, statType: tiles.statType, trackedItemIds: tiles.trackedItemIds,
      itemRequirements: tiles.itemRequirements, timedActivity: tiles.timedActivity, targetNpcs: tiles.targetNpcs,
    })
    .from(tiles)
    .where(eventBoardTiles(eventId));
  return rows
    .filter((t) => !isMissionTile(t))
    .sort((a, b) => a.position - b.position || a.id - b.id)
    .map((t) => ({ id: t.id, label: t.label, icon: deriveTileIcon(t) }));
}

export async function loadRoad(event: Pick<EventRow, 'id'>, rules: SnakesRules) {
  const steps = await roadTiles(event.id);
  return { steps, road: roadOf(rules, steps.length, roadSeed(event.id)) };
}

async function eventTeams(eventId: number) {
  return db.select({ id: teams.id, name: teams.name, color: teams.color }).from(teams).where(eq(teams.eventId, eventId)).orderBy(teams.id);
}

async function loadRows(eventId: number): Promise<TeamRow[]> {
  return db.select().from(snakesTeams).where(eq(snakesTeams.eventId, eventId));
}

/** Every jump use so far, from the log. */
async function loadUses(eventId: number): Promise<JumpUse[]> {
  const rows = await db
    .select({ teamId: gameModeLog.teamId, kind: gameModeLog.kind, subject: gameModeLog.subject })
    .from(gameModeLog)
    .where(and(eq(gameModeLog.eventId, eventId), inArray(gameModeLog.kind, ['shortcut', 'knocked', 'saved'])));
  return rows
    .filter((r) => r.teamId != null && r.subject != null && /^\d+$/.test(r.subject))
    .map((r) => ({ teamId: r.teamId!, from: Number(r.subject), kind: r.kind as JumpUse['kind'] }));
}

/** Team → tile → when it was done (board tiles only). */
async function doneMap(eventId: number): Promise<Map<number, Map<number, number>>> {
  const rows = await db
    .select({ teamId: completions.teamId, tileId: completions.tileId, completedAt: completions.completedAt })
    .from(completions)
    .innerJoin(tiles, eq(tiles.id, completions.tileId))
    .where(eventBoardTiles(eventId));
  const out = new Map<number, Map<number, number>>();
  for (const r of rows) {
    if (!out.has(r.teamId)) out.set(r.teamId, new Map());
    out.get(r.teamId)!.set(r.tileId, ms(r.completedAt) ?? 0);
  }
  return out;
}

/** Put every team that has no place yet before step 1. Teams added mid-event start from the start too. */
async function seatTeams(event: EventRow, rules: SnakesRules, teamIds: number[], atMs: number): Promise<void> {
  if (!teamIds.length) return;
  await db
    .insert(snakesTeams)
    .values(teamIds.map((teamId) => ({ eventId: event.id, teamId, step: 0, rings: rules.ring === 'start' ? 1 : 0, arrivedAt: iso(atMs) })))
    .onConflictDoNothing();
}

/**
 * The step a team is on, and whether it may roll. A team on its tile is ready once the team has it
 * done; at the start it is ready from the start.
 */
function readiness(row: TeamRow, stepTiles: { id: number }[], done: Map<number, number> | undefined, startMs: number) {
  if (row.finishedAt) return { ready: false, readyMs: null as number | null, tileId: null as number | null };
  if (row.step <= 0) return { ready: true, readyMs: startMs, tileId: null };
  const tile = stepTiles[row.step - 1];
  if (!tile) return { ready: true, readyMs: ms(row.arrivedAt) ?? startMs, tileId: null };
  const at = done?.get(tile.id);
  if (at == null) return { ready: false, readyMs: null, tileId: tile.id };
  return { ready: true, readyMs: Math.max(at, ms(row.arrivedAt) ?? 0), tileId: tile.id };
}

/** Has the road closed: the event ended (planned or forced) or its end step ran? */
function roadClosed(e: Pick<EventRow, 'endDate' | 'forceEndedAt' | 'endNotified' | 'practice'>, nowMs: number): boolean {
  const endMs = ms(e.forceEndedAt) ?? ms(e.endDate);
  // A practice board is born with its end step marked done (lib/practice).
  return (!!e.endNotified && !e.practice) || (endMs != null && nowMs >= endMs);
}

/** Inside a move's locked transaction: is the event, read fresh, still running? */
async function stillOpen(tx: Pick<typeof db, 'select'>, eventId: number, nowMs: number): Promise<boolean> {
  // clan-scope: this clan -- the event id came from a route or the cron that already scoped it.
  const [e] = await tx.select({ endDate: events.endDate, forceEndedAt: events.forceEndedAt, endNotified: events.endNotified, practice: events.practice }).from(events).where(eq(events.id, eventId)).limit(1);
  return !!e && !roadClosed(e, nowMs);
}

/** End the event now: the first team is over the line. Same guard as battleship's early end. */
async function endNow(event: EventRow, nowMs: number, winner: string): Promise<void> {
  const ended = await db
    .update(events)
    .set({ endDate: iso(nowMs), originalEndDate: sql`coalesce(${events.originalEndDate}, ${events.endDate})` })
    .where(and(
      eq(events.id, event.id),
      endStepPending(),
      isNull(events.forceEndedAt),
      event.endDate == null ? isNull(events.endDate) : eq(events.endDate, event.endDate),
    ))
    .returning({ id: events.id });
  if (ended.length) {
    log.info('snakes.ended-early', { eventId: event.id });
    postGameMode(event, 'snakes', { title: `${winner} reached the end of the road`, description: 'First over the line, so the event ends now. Final results follow.' });
  }
}

/**
 * One roll for a team: server-side die, the move, the logs. Serialised per event so two rolls (the
 * tick and a captain's press) can never both move a team off the same step.
 */
async function rollTeam(event: EventRow, rules: SnakesRules, teamId: number, byUserId: number | null, nowMs: number): Promise<ActionResult & { move?: Move }> {
  const startMs = ms(event.startDate);
  if (startMs == null || nowMs < startMs) return { ok: false, error: 'The road opens when the event starts.' };
  const [{ steps, road }, teamRows] = await Promise.all([loadRoad(event, rules), eventTeams(event.id)]);
  if (road.steps < 1) return { ok: false, error: 'This road has no tiles yet.' };
  const name = teamRows.find((t) => t.id === teamId)?.name ?? 'A team';
  const at = iso(nowMs);
  const res = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7341, ${event.id})`);
    // Read fresh under the lock, so a roll racing the first finisher's end can't slip through.
    if (!(await stillOpen(tx, event.id, nowMs))) return { ok: false as const, error: 'The event is over.' };
    const [row] = await tx.select().from(snakesTeams).where(and(eq(snakesTeams.eventId, event.id), eq(snakesTeams.teamId, teamId))).limit(1);
    if (!row) return { ok: false as const, error: 'Your team is not on the road yet.' };
    const done = (await tx.select({ tileId: completions.tileId, completedAt: completions.completedAt }).from(completions).where(eq(completions.teamId, teamId)))
      .reduce((m, r) => m.set(r.tileId, ms(r.completedAt) ?? 0), new Map<number, number>());
    const ready = readiness(row, steps, done, startMs);
    if (row.finishedAt) return { ok: false as const, error: 'Your team is already over the line.' };
    if (!ready.ready) return { ok: false as const, error: 'Finish the tile on your step first.' };
    const usesRows = await tx
      .select({ teamId: gameModeLog.teamId, kind: gameModeLog.kind, subject: gameModeLog.subject })
      .from(gameModeLog)
      .where(and(eq(gameModeLog.eventId, event.id), inArray(gameModeLog.kind, ['shortcut', 'knocked', 'saved', 'ring'])));
    const uses: JumpUse[] = usesRows.filter((r) => r.kind !== 'ring' && r.teamId != null && /^\d+$/.test(r.subject ?? '')).map((r) => ({ teamId: r.teamId!, from: Number(r.subject), kind: r.kind as JumpUse['kind'] }));
    const entries: GameModeLogEntry[] = [];
    let rings = row.rings;
    // A ring step hands its Ring of life to each team once, as it leaves the step.
    if (rules.ring === 'tiles' && road.ringSteps.includes(row.step) && !usesRows.some((r) => r.kind === 'ring' && r.teamId === teamId && r.subject === String(row.step))) {
      rings += 1;
      entries.push({ kind: 'ring', teamId, subject: String(row.step), tileId: ready.tileId, text: `${name} picked up a Ring of life at ${row.step}.` });
    }
    const move = resolveRoll({ step: row.step, roll: randomInt(1, 7), road, rules, teamId, uses, rings });
    let place: number | null = null;
    if (move.outcome === 'finish') {
      const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(snakesTeams).where(and(eq(snakesTeams.eventId, event.id), sql`${snakesTeams.finishedAt} is not null`));
      place = n + 1;
    }
    await tx
      .update(snakesTeams)
      .set({
        step: move.to, rings: move.rings, arrivedAt: at,
        lastRoll: move.roll, lastFrom: move.from, lastLanded: move.landed, lastJumpFrom: move.jump?.from ?? null, lastAt: at,
        ...(place != null ? { finishedAt: at, place } : {}),
      })
      .where(eq(snakesTeams.id, row.id));
    const text = moveWords(name, move);
    // tileId: the tile whose finish sent this roll (none off the start), so a recap can credit who finished it.
    entries.push({ kind: move.outcome === 'shortcut' || move.outcome === 'knocked' || move.outcome === 'saved' ? move.outcome : move.outcome === 'finish' ? 'finish' : 'roll', teamId, subject: move.jump ? String(move.jump.from) : String(move.to), tileId: ready.tileId, text });
    return { ok: true as const, move, entries, place };
  });
  if (!res.ok) return res;
  await logGameMode(event.id, res.entries, at);
  const { move } = res;
  log.info('snakes.roll', { eventId: event.id, teamId, roll: move.roll, from: move.from, to: move.to, outcome: move.outcome, byUserId });
  // A stat tile counts from when the team reached it (lib/revealStatsCapture, as on a race).
  const next = move.outcome !== 'finish' ? steps[move.to - 1] : null;
  if (next) void captureRaceOpenStats(event.id, teamId, [next.id]).catch(() => {});
  if (move.outcome === 'shortcut' || move.outcome === 'knocked' || move.outcome === 'finish') {
    postGameMode(event, 'snakes', { title: moveWords(name, move), teamId, tileId: next?.id ?? null });
  }
  if (move.outcome === 'finish' && res.place === 1 && rules.endOnFinish) await endNow(event, nowMs, name);
  return { ok: true, move };
}

/** Swap a stuck tile: the team steps back one (from step 1, on one). Jumps don't fire on a swap. */
async function swapTeam(event: EventRow, rules: SnakesRules, teamId: number, byUserId: number | null, nowMs: number, auto: boolean): Promise<ActionResult> {
  const startMs = ms(event.startDate);
  if (startMs == null || nowMs < startMs) return { ok: false, error: 'The road opens when the event starts.' };
  const [{ steps, road }, teamRows] = await Promise.all([loadRoad(event, rules), eventTeams(event.id)]);
  const name = teamRows.find((t) => t.id === teamId)?.name ?? 'A team';
  const at = iso(nowMs);
  const res = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7341, ${event.id})`);
    // Read fresh under the lock, so a roll racing the first finisher's end can't slip through.
    if (!(await stillOpen(tx, event.id, nowMs))) return { ok: false as const, error: 'The event is over.' };
    const [row] = await tx.select().from(snakesTeams).where(and(eq(snakesTeams.eventId, event.id), eq(snakesTeams.teamId, teamId))).limit(1);
    if (!row || row.finishedAt || row.step <= 0) return { ok: false as const, error: 'There is no tile to swap.' };
    const tile = steps[row.step - 1];
    const doneRow = tile ? await tx.select({ id: completions.id }).from(completions).where(and(eq(completions.teamId, teamId), eq(completions.tileId, tile.id))).limit(1) : [];
    if (doneRow.length) return { ok: false as const, error: 'Your tile is done: roll instead.' };
    const st = stuckState(rules, ms(row.arrivedAt) ?? nowMs, nowMs);
    if (!(auto ? st.autoSwap : st.canSwap)) return { ok: false as const, error: rules.stuckHours > 0 ? `A tile can be swapped after ${rules.stuckHours} hours on it.` : 'Tiles never swap on this road.' };
    const to = swapStep(row.step, road.steps);
    await tx.update(snakesTeams).set({ step: to, arrivedAt: at, lastRoll: null, lastFrom: row.step, lastLanded: to, lastJumpFrom: null, lastAt: at }).where(eq(snakesTeams.id, row.id));
    return { ok: true as const, from: row.step, to };
  });
  if (!res.ok) return res;
  const text = auto ? `${name} were stuck on ${res.from}, so the tile swapped itself: on to ${res.to}.` : `${name} swapped their tile at ${res.from}: on to ${res.to}.`;
  await logGameMode(event.id, [{ kind: 'swap', teamId, subject: String(res.to), text }], at);
  log.info('snakes.swap', { eventId: event.id, teamId, from: res.from, to: res.to, auto, byUserId });
  const next = steps[res.to - 1];
  if (next) void captureRaceOpenStats(event.id, teamId, [next.id]).catch(() => {});
  return { ok: true, message: `On to step ${res.to}.` };
}

/** The minute's work (lib/gameModes/engine). Idempotent: a team only moves when it is ready. */
export async function snakesTick(event: EventRow, rules: SnakesRules, nowMs: number): Promise<void> {
  const startMs = ms(event.startDate);
  const endMs = ms(event.forceEndedAt) ?? ms(event.endDate);
  if (startMs == null || nowMs < startMs) return;
  if (endMs != null && nowMs >= endMs) return;
  const teamRows = await eventTeams(event.id);
  let rows = await loadRows(event.id);
  const missing = teamRows.filter((t) => !rows.some((r) => r.teamId === t.id)).map((t) => t.id);
  if (missing.length) {
    await seatTeams(event, rules, missing, startMs);
    rows = await loadRows(event.id);
  }
  const [{ steps }, done] = await Promise.all([loadRoad(event, rules), doneMap(event.id)]);
  if (!steps.length) return;
  for (const row of rows) {
    if (row.finishedAt || !teamRows.some((t) => t.id === row.teamId)) continue;
    const r = readiness(row, steps, done.get(row.teamId), startMs);
    if (r.ready) {
      if (r.readyMs != null && autoRollDue(rules, r.readyMs, nowMs)) {
        const out = await rollTeam(event, rules, row.teamId, null, nowMs);
        // The first team over the line may have ended it: stop moving the rest.
        if (out.ok && out.move?.outcome === 'finish' && rules.endOnFinish) return;
      }
      continue;
    }
    if (stuckState(rules, ms(row.arrivedAt) ?? nowMs, nowMs).autoSwap) await swapTeam(event, rules, row.teamId, null, nowMs, true);
  }
}

/** The final order (lib/gameModes/engine gameModeEndOrder): first over the line, then furthest along. */
export async function snakesEndOrder(eventId: number): Promise<number[] | null> {
  const rows = await loadRows(eventId);
  if (!rows.length) return null;
  return snakesOrder(rows.map((r) => ({ teamId: r.teamId, step: r.step, place: r.place, arrivedMs: ms(r.arrivedAt) ?? 0 })));
}

// ─── Actions (the board route) ─────────────────────────────────────────────────────────────

/** The captain's Roll (or any member's, on a team with no captain). */
export async function rollNow(event: EventRow, rules: SnakesRules, teamId: number, byUserId: number, nowMs: number): Promise<ActionResult> {
  const r = await rollTeam(event, rules, teamId, byUserId, nowMs);
  return r.ok ? { ok: true, message: r.move ? moveWords('You', r.move) : undefined } : r;
}

/** The captain swaps a stuck tile. */
export async function swapNow(event: EventRow, rules: SnakesRules, teamId: number, byUserId: number, nowMs: number): Promise<ActionResult> {
  return swapTeam(event, rules, teamId, byUserId, nowMs, false);
}

/** Staff put a team on a step by hand (a mistake, a dispute). No jump fires. Logged. */
export async function staffPlace(event: EventRow, rules: SnakesRules, teamId: number, step: number, nowMs: number, staffName: string): Promise<ActionResult> {
  const startMs = ms(event.startDate);
  if (startMs == null || nowMs < startMs) return { ok: false, error: 'Teams can be moved once the event starts.' };
  if (roadClosed(event, nowMs)) return { ok: false, error: 'The event is over.' };
  const [{ road, steps }, teamRows] = await Promise.all([loadRoad(event, rules), eventTeams(event.id)]);
  const team = teamRows.find((t) => t.id === teamId);
  if (!team) return { ok: false, error: 'That team is not in this event.' };
  if (!Number.isInteger(step) || step < 0 || step > road.steps) return { ok: false, error: `Pick a step from 0 to ${road.steps}.` };
  await seatTeams(event, rules, [teamId], startMs);
  const at = iso(nowMs);
  await db
    .update(snakesTeams)
    .set({ step, arrivedAt: at, finishedAt: null, place: null, lastRoll: null, lastFrom: null, lastLanded: null, lastJumpFrom: null, lastAt: at })
    .where(and(eq(snakesTeams.eventId, event.id), eq(snakesTeams.teamId, teamId)));
  await logGameMode(event.id, [{ kind: 'staff', teamId, subject: String(step), text: `${staffName} moved ${team.name} to ${step === 0 ? 'the start' : `step ${step}`}.` }], at);
  const next = step > 0 ? steps[step - 1] : null;
  if (next) void captureRaceOpenStats(event.id, teamId, [next.id]).catch(() => {});
  return { ok: true, message: `${team.name} are on ${step === 0 ? 'the start' : `step ${step}`}.` };
}

// ─── The board ─────────────────────────────────────────────────────────────────────────────

export interface SnakesJumpView {
  to: number;
  kind: string;
  name: string;
  short: string;
  up: boolean;
  how: 'tele' | 'ride' | 'mob';
  art: string;
  pixel: boolean;
  scene: string;
  /** 'live': it works for the viewer. 'gone': used up for everyone. 'closed': not for the viewer's team (used, or past the cap). */
  state: 'live' | 'gone' | 'closed';
  /** Who used it, when it is gone. */
  usedBy: string | null;
}

export interface SnakesView {
  nowMs: number;
  steps: number;
  started: boolean;
  ended: boolean;
  startMs: number | null;
  road: { step: number; tileId: number; label: string; icon: string | null; ring: boolean; jump: SnakesJumpView | null }[];
  teams: { id: number; name: string; color: string | null; step: number; place: number | null; rings: number; mine: boolean;
    last: { roll: number | null; from: number | null; landed: number | null; jumpFrom: number | null; at: string } | null }[];
  hiddenTeams: number;
  viewer: {
    teamId: number;
    decider: boolean;
    step: number;
    tileDone: boolean;
    canRoll: boolean;
    /** 'captain' rolling: when the die rolls by itself. */
    autoRollAtMs: number | null;
    canSwap: boolean;
    swapAtMs: number | null;
    rings: number;
    finished: boolean;
    /** Shortcuts the team has taken, and skulls that knocked it back (against rules.shortCap / skullCap). */
    shortcuts: number;
    knocked: number;
  } | null;
  rules: Pick<SnakesRules, 'shortUse' | 'shortCap' | 'skullUse' | 'skullCap' | 'ring' | 'finish' | 'roll' | 'stuckHours' | 'endOnFinish'>;
  staff: boolean;
  /** step: the step the line is about (a jump's square for a shortcut or skull), when it names one. */
  feed: { id: number; kind: string; text: string; at: string; step: number | null }[];
}

export async function snakesView(event: EventRow, rules: SnakesRules, person: { userId: number | null; playerId: number | null }, scope: StandingsScope, nowMs: number): Promise<SnakesView> {
  const [{ steps, road }, teamRows, rows, uses, done, rawFeed] = await Promise.all([
    loadRoad(event, rules), eventTeams(event.id), loadRows(event.id), loadUses(event.id), doneMap(event.id), recentGameModeLog(event.id, 40),
  ]);
  const startMs = ms(event.startDate);
  const endMs = ms(event.forceEndedAt) ?? ms(event.endDate);
  const started = startMs != null && nowMs >= startMs;
  const ended = !!event.forceEndedAt || (endMs != null && nowMs >= endMs);
  const name = new Map(teamRows.map((t) => [t.id, t.name]));
  // What a tile SAYS only for tiles this viewer may see: nothing before the board is revealed.
  const shownIds = new Set((await tilesForViewer(event, await db.select().from(tiles).where(eventBoardTiles(event.id)))).map((t) => t.id));

  const myTeamIds = person.userId != null || person.playerId != null ? await viewerTeamIds(event.id, person) : [];
  const myTeam = myTeamIds.find((t) => teamRows.some((x) => x.id === t)) ?? null;
  const voice = myTeam != null ? await teamVoice(event.id, myTeam) : null;
  const staff = voice?.staff ?? (person.userId != null ? await verifyAdmin().catch(() => false) : false);

  const firstUse = new Map<number, number>();
  for (const u of uses) if (!firstUse.has(u.from)) firstUse.set(u.from, u.teamId);
  const jumpAt = new Map(road.jumps.map((j) => [j.from, j]));
  const roadView = steps.map((t, i) => {
    const step = i + 1;
    const j = jumpAt.get(step);
    let jump: SnakesJumpView | null = null;
    if (j) {
      const k = JUMP_KINDS[j.kind];
      const gone = jumpGone(j, uses, rules);
      const state = gone ? 'gone' : myTeam != null && !jumpStateFor(j, myTeam, uses, rules).live ? 'closed' : 'live';
      // Who used it up, only when the viewer may see that team (the standings curtain).
      const user = firstUse.get(step);
      const usedBy = gone && user != null && canSeeTeamProgress(scope, user) ? name.get(user) ?? null : null;
      jump = { to: j.to, kind: j.kind, name: k.name, short: k.short, up: k.up, how: k.how, art: k.art, pixel: k.pixel, scene: k.scene, state, usedBy };
    }
    const shown = shownIds.has(t.id);
    return { step, tileId: t.id, label: shown ? t.label : 'Hidden until the board is revealed', icon: shown ? t.icon : null, ring: road.ringSteps.includes(step), jump };
  });

  // Before the start, every team waits at the start.
  const shown = started ? rows : teamRows.map((t) => ({ teamId: t.id, step: 0, place: null, rings: rules.ring === 'start' ? 1 : 0, lastAt: null, lastRoll: null, lastFrom: null, lastLanded: null, lastJumpFrom: null }) as Partial<TeamRow> & { teamId: number });
  const visible = shown.filter((r) => canSeeTeamProgress(scope, r.teamId));
  const teams = visible.map((r) => {
    const t = teamRows.find((x) => x.id === r.teamId);
    return {
      id: r.teamId, name: t?.name ?? 'Team', color: t?.color ?? null, step: r.step ?? 0, place: r.place ?? null, rings: r.rings ?? 0, mine: r.teamId === myTeam,
      last: r.lastAt ? { roll: r.lastRoll ?? null, from: r.lastFrom ?? null, landed: r.lastLanded ?? null, jumpFrom: r.lastJumpFrom ?? null, at: r.lastAt } : null,
    };
  });

  let viewer: SnakesView['viewer'] = null;
  if (myTeam != null) {
    const row = rows.find((r) => r.teamId === myTeam);
    const step = row?.step ?? 0;
    const ready = row && started && startMs != null ? readiness(row, steps, done.get(myTeam), startMs) : { ready: false, readyMs: null, tileId: null };
    const st = row && step > 0 && !ready.ready && !row.finishedAt ? stuckState(rules, ms(row.arrivedAt) ?? nowMs, nowMs) : null;
    viewer = {
      teamId: myTeam,
      decider: !!voice?.decider,
      step,
      tileDone: ready.ready && step > 0,
      canRoll: !ended && ready.ready && !!voice?.decider,
      autoRollAtMs: rules.roll === 'captain' && ready.ready && ready.readyMs != null ? ready.readyMs + 3_600_000 : null,
      canSwap: !ended && !!st?.canSwap && !!voice?.decider,
      swapAtMs: st?.swapAtMs ?? null,
      rings: row?.rings ?? 0,
      finished: !!row?.finishedAt,
      shortcuts: uses.filter((u) => u.teamId === myTeam && u.kind === 'shortcut').length,
      knocked: uses.filter((u) => u.teamId === myTeam && u.kind === 'knocked').length,
    };
  }

  const hiddenIds = new Set(rows.filter((r) => !canSeeTeamProgress(scope, r.teamId)).map((r) => r.teamId));
  const feed = rawFeed.filter((f) => f.teamId == null || !hiddenIds.has(f.teamId)).map((f) => ({ id: f.id, kind: f.kind, text: f.text, at: f.at, step: f.subject != null && /^\d+$/.test(f.subject) ? Number(f.subject) : null }));
  return {
    nowMs, steps: road.steps, started, ended, startMs, road: roadView, teams, hiddenTeams: Math.max(0, teamRows.length - teams.length), viewer,
    rules: { shortUse: rules.shortUse, shortCap: rules.shortCap, skullUse: rules.skullUse, skullCap: rules.skullCap, ring: rules.ring, finish: rules.finish, roll: rules.roll, stuckHours: rules.stuckHours, endOnFinish: rules.endOnFinish },
    staff, feed,
  };
}

/** The tile a team may finish right now, for the completion gate: null = none (at the start, or over the line). */
/** The plugin panel's "Your road" card: where the team stands, and the tile it is on. */
export interface SnakesPanel {
  steps: number;
  step: number;
  finished: boolean;
  place: number | null;
  roll: SnakesRules['roll'];
  tileId: number | null;
}

export async function snakesPanel(event: Pick<EventRow, 'id'>, rules: SnakesRules, teamId: number): Promise<SnakesPanel> {
  const [[row], steps] = await Promise.all([
    db.select().from(snakesTeams).where(and(eq(snakesTeams.eventId, event.id), eq(snakesTeams.teamId, teamId))).limit(1),
    roadTiles(event.id),
  ]);
  const step = row?.step ?? 0;
  const finished = !!row?.finishedAt;
  return { steps: steps.length, step, finished, place: row?.place ?? null, roll: rules.roll, tileId: !finished && step > 0 ? steps[step - 1]?.id ?? null : null };
}

export async function snakesOpenTile(event: Pick<EventRow, 'id' | 'rules'>, rules: SnakesRules, teamId: number): Promise<{ tileId: number | null; finished: boolean }> {
  const [row] = await db.select().from(snakesTeams).where(and(eq(snakesTeams.eventId, event.id), eq(snakesTeams.teamId, teamId))).limit(1);
  if (!row || row.step <= 0) return { tileId: null, finished: false };
  if (row.finishedAt) return { tileId: null, finished: true };
  const steps = await roadTiles(event.id);
  return { tileId: steps[row.step - 1]?.id ?? null, finished: false };
}
