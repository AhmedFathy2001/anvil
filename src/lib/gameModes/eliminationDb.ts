// Elimination (rules.elimination): the database half. The maths is in lib/gameModes/elimination;
// this file reads and writes the rounds.
//
//   eliminationTick      every minute from the engine: sets the round schedule at the start, ends
//                        rounds (close tiles, rank, cut, move players), settles drafts, and ends the
//                        event once the final is over
//   eliminationEndOrder  the final placings for the end step
//   eliminationView      one viewer's board (the API's GET)
//   holdCut / undoLastCut / backDraftPick / draftPick  the actions (the API's POST)
//
// Every write that decides something runs under an advisory lock on the event, so two ticks (or a
// tick and a staff button) can never cut a round twice. Each step re-reads its state under the lock.
//
// clan-scope: every read and write is keyed by an event id the caller already scoped (the tick is
// cron-driven and spans clans by design, like the lifecycle).

import { endStepPending } from '@/lib/practiceScope';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import {
  accounts,
  clanRoster,
  completions,
  eliminationCuts,
  eliminationMoves,
  eventParticipants,
  events,
  gameModeChoices,
  gameModeLog,
  gameModeSuggestions,
  teams,
  tiles,
} from '@/db/schema';
import { emitPlayerLines, emitTeamLines, participantUsers } from '@/lib/chatFeed';
import { eventBoardTiles } from '@/lib/comboSql';
import { withAdvisoryLock } from '@/lib/crossProcess';
import { parseStamp } from '@/lib/dbTime';
import { isMissionTile } from '@/lib/eventRules';
import { syncEventServerMembersFireAndForget } from '@/lib/eventDiscord';
import { log } from '@/lib/logger';
import { captureCloseStats } from '@/lib/revealStatsCapture';
import { deriveTileIcon } from '@/lib/tileIcons';
import { captureStartingStatsSoon } from '@/lib/startingStats';
import { canSeeTeamProgress, type StandingsScope } from '@/lib/standingsVisibility';
import { viewerTeamIds } from '@/lib/standingsAccess';
import { verifyAdmin } from '@/lib/auth';
import type { EliminationRules } from '@/lib/gameModes/rules';
import {
  ELIMINATION_HOLD_MINUTES,
  ELIMINATION_HOW_TO_PLAY,
  assignRounds,
  canHold,
  canUndo,
  currentRound,
  cutLineGap,
  distributeLowest,
  effectiveCuts,
  endOrder,
  joinNames,
  ordinal,
  outWords,
  parseDraftEnds,
  parseRoundEnds,
  parseSchedule,
  planSentence,
  rankRound,
  roundCount,
  roundEndSubject,
  roundLengthLabel,
  roundOfRevealAt,
  roundWindow,
  scheduleSubject,
  settleDraft,
  slotsLowestFirst,
  squeezeRoundMs,
  teamsPerRound,
  teamsToCut,
  type EliminationMoveResult,
  type EliminationRoundResult,
  type EliminationSchedule,
  type RoundCompletion,
  type RoundEndMarker,
  type RoundStanding,
} from '@/lib/gameModes/elimination';
import { logGameMode, postGameMode, recentGameModeLog, tallySuggestions, teamVoice, toggleSuggestion, makeChoice, resolveChoices } from '@/lib/gameModes/common';

type EventRow = typeof events.$inferSelect;
const MINUTE = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
/** A Discord timestamp: shows in each reader's own time. */
const discordTime = (ms: number) => `<t:${Math.floor(ms / 1000)}:t>`;

// ---------------------------------------------------------------------------------------------
// Reading the state
// ---------------------------------------------------------------------------------------------

interface CutRow {
  id: number;
  teamId: number;
  round: number;
  place: number;
  cutAt: string;
  undoneAt: string | null;
}

interface MoveRow {
  id: number;
  participantId: number;
  fromTeamId: number | null;
  toTeamId: number | null;
  round: number;
  undoneAt: string | null;
}

interface ModeState {
  schedule: EliminationSchedule | null;
  ends: Map<number, RoundEndMarker>;
  draftEnds: Set<number>;
  /** Cuts still standing (not undone). */
  cuts: CutRow[];
  /** Moves still standing (not undone). */
  moves: MoveRow[];
}

async function loadState(eventId: number): Promise<ModeState> {
  const [rows, cutRows, moveRows] = await Promise.all([
    db
      .select({ subject: gameModeLog.subject })
      .from(gameModeLog)
      .where(and(eq(gameModeLog.eventId, eventId), eq(gameModeLog.kind, 'round')))
      .orderBy(asc(gameModeLog.id)),
    db.select().from(eliminationCuts).where(and(eq(eliminationCuts.eventId, eventId), isNull(eliminationCuts.undoneAt))),
    db.select().from(eliminationMoves).where(and(eq(eliminationMoves.eventId, eventId), isNull(eliminationMoves.undoneAt))),
  ]);
  const subjects = rows.map((r) => r.subject);
  return {
    schedule: parseSchedule(subjects),
    ends: parseRoundEnds(subjects),
    draftEnds: parseDraftEnds(subjects),
    cuts: cutRows,
    moves: moveRows,
  };
}

interface PoolRow {
  id: number;
  label: string;
  icon: string | null;
  description: string | null;
  points: number;
  position: number;
  revealAt: string | null;
  revealedAt: string | null;
  closedAt: string | null;
}

/** The pool: board cells, missions and combo parts left out. */
async function loadPool(eventId: number): Promise<PoolRow[]> {
  const rows = await db
    .select({
      id: tiles.id,
      label: tiles.label,
      icon: tiles.icon,
      description: tiles.description,
      points: tiles.points,
      position: tiles.position,
      revealAt: tiles.revealAt,
      revealedAt: tiles.revealedAt,
      closedAt: tiles.closedAt,
      mission: tiles.mission,
      tileType: tiles.tileType,
      trackedStat: tiles.trackedStat,
      statType: tiles.statType,
      trackedItemIds: tiles.trackedItemIds,
      itemRequirements: tiles.itemRequirements,
      timedActivity: tiles.timedActivity,
      targetNpcs: tiles.targetNpcs,
    })
    .from(tiles)
    .where(eventBoardTiles(eventId));
  return rows
    .filter((t) => !isMissionTile(t))
    .map((t) => ({ id: t.id, label: t.label, icon: deriveTileIcon(t), description: t.description, points: t.points, position: t.position, revealAt: t.revealAt, revealedAt: t.revealedAt, closedAt: t.closedAt }))
    .sort((a, b) => a.position - b.position);
}

async function loadTeams(eventId: number) {
  return db.select({ id: teams.id, name: teams.name, color: teams.color, clanId: teams.clanId }).from(teams).where(eq(teams.eventId, eventId)).orderBy(asc(teams.id));
}

/** Every board completion, with the points it is worth (awardedPoints, else the tile's points). */
async function loadCompletions(eventId: number): Promise<RoundCompletion[]> {
  const rows = await db
    .select({ teamId: completions.teamId, tileId: completions.tileId, completedAt: completions.completedAt, awarded: completions.awardedPoints, points: tiles.points })
    .from(completions)
    .innerJoin(tiles, eq(tiles.id, completions.tileId))
    .where(and(eq(tiles.eventId, eventId), isNull(tiles.parentTileId)));
  const out: RoundCompletion[] = [];
  for (const r of rows) {
    const atMs = parseStamp(r.completedAt);
    if (atMs != null) out.push({ teamId: r.teamId, tileId: r.tileId, atMs, points: r.awarded ?? r.points });
  }
  return out;
}

function cumulativeOf(comps: RoundCompletion[]): Map<number, number> {
  const seen = new Set<string>();
  const out = new Map<number, number>();
  for (const c of comps) {
    const k = `${c.teamId}:${c.tileId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.set(c.teamId, (out.get(c.teamId) ?? 0) + c.points);
  }
  return out;
}

function roundTileIds(s: EliminationSchedule, pool: PoolRow[], r: number): number[] {
  return pool.filter((t) => roundOfRevealAt(s, parseStamp(t.revealAt)) === r).map((t) => t.id);
}

/** Round r's standings among the teams still in, as of `untilMs` (the cut, or now for a live round). */
function standingsFor(
  s: EliminationSchedule,
  r: number,
  survivors: number[],
  pool: PoolRow[],
  comps: RoundCompletion[],
  untilMs: number,
): { standings: RoundStanding[]; tileIds: number[] } {
  const w = roundWindow(s, r);
  const ids = roundTileIds(s, pool, r);
  const standings = rankRound(survivors, comps, new Set(ids), { startMs: w.startMs, endMs: Math.min(w.endMs, untilMs) }, cumulativeOf(comps));
  return { standings, tileIds: ids };
}

function survivorsOf(teamIds: number[], st: Pick<ModeState, 'cuts'>): number[] {
  const out = new Set(st.cuts.map((c) => c.teamId));
  return teamIds.filter((t) => !out.has(t));
}

/** The open draft, if any: a cut round played with 'draft' whose window hasn't been settled. */
function openDraft(st: ModeState, rules: EliminationRules): { round: number; cutTeamIds: number[]; endsAtMs: number; lowestFirst: number[] } | null {
  for (const [round, m] of [...st.ends.entries()].sort((a, b) => b[0] - a[0])) {
    if (m.mode !== 'draft' || st.draftEnds.has(round)) continue;
    const cut = st.cuts.filter((c) => c.round === round);
    if (!cut.length) continue;
    const cutAtMs = Math.min(...cut.map((c) => parseStamp(c.cutAt) ?? Date.now()));
    const out = new Set(st.cuts.map((c) => c.teamId));
    const lowestFirst = m.order.filter((t) => !out.has(t)).reverse();
    return { round, cutTeamIds: cut.map((c) => c.teamId), endsAtMs: cutAtMs + rules.draftMinutes * MINUTE, lowestFirst };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The tick
// ---------------------------------------------------------------------------------------------

function workDue(st: ModeState, rules: EliminationRules, nowMs: number): boolean {
  if (!st.schedule) return true;
  const R = roundCount(st.schedule);
  for (let r = 1; r <= R; r++) if (!st.ends.has(r) && roundWindow(st.schedule, r).endMs <= nowMs) return true;
  const d = openDraft(st, rules);
  return !!d && d.endsAtMs <= nowMs;
}

/**
 * Every minute. Before the start: nothing (the schedule needs the real start, which a held start can
 * still move). From the start: set the schedule once, then end each round as its clock runs out.
 * Idempotent: catches up round by round after downtime and never cuts a round twice.
 */
export async function eliminationTick(event: EventRow, rules: EliminationRules, nowMs: number): Promise<void> {
  const startMs = parseStamp(event.startDate);
  if (startMs == null || nowMs < startMs || event.forceEndedAt) return;
  if (!workDue(await loadState(event.id), rules, nowMs)) return;
  await withAdvisoryLock('elimination', event.id, async () => {
    let st = await loadState(event.id);
    if (!st.schedule) {
      await createSchedule(event, rules, startMs);
      st = await loadState(event.id);
      if (!st.schedule) return;
    }
    const R = roundCount(st.schedule);
    for (let r = 1; r <= R; r++) {
      if (st.ends.has(r)) continue;
      if (!st.schedule || roundWindow(st.schedule, r).endMs > nowMs) break;
      // A draft still open when the next cut lands is settled first, so its players count for a team.
      if (openDraft(st, rules)) {
        await settleDraftNow(event, rules, st, nowMs);
        st = await loadState(event.id);
      }
      await endRound(event, rules, st, r, nowMs);
      st = await loadState(event.id);
    }
    const d = openDraft(st, rules);
    if (d && d.endsAtMs <= nowMs) await settleDraftNow(event, rules, st, nowMs);
  });
}

async function createSchedule(event: EventRow, rules: EliminationRules, startMs: number): Promise<void> {
  const teamRows = await loadTeams(event.id);
  if (teamRows.length < 2) return;
  const n = teamRows.length;
  const cuts = effectiveCuts(n, rules);
  const R = cuts.length + 1;
  const roundMs = squeezeRoundMs(startMs, parseStamp(event.endDate), R, rules.roundHours);
  const sched: EliminationSchedule = { startMs, roundMs, cuts, teams: n, holds: [] };
  const pool = await loadPool(event.id);
  // A host who set every tile's time by hand on the Tiles tab keeps their schedule; otherwise the
  // pool is dealt into rounds, hardest first.
  const hostScheduled = pool.length > 0 && pool.every((t) => t.revealAt != null);
  if (!hostScheduled) {
    const map = assignRounds(pool, R, rules.tilesPerRound);
    for (let r = 1; r <= R; r++) {
      const ids = pool.filter((t) => map.get(t.id) === r).map((t) => t.id);
      if (ids.length) await db.update(tiles).set({ revealAt: iso(roundWindow(sched, r).startMs) }).where(and(inArray(tiles.id, ids), isNull(tiles.revealedAt)));
    }
    const spare = pool.filter((t) => !map.has(t.id)).map((t) => t.id);
    if (spare.length) await db.update(tiles).set({ revealAt: null }).where(and(inArray(tiles.id, spare), isNull(tiles.revealedAt)));
  }
  const first = teamsPerRound(n, cuts);
  await logGameMode(event.id, [{
    kind: 'round',
    subject: scheduleSubject(sched),
    text: `Round 1 is on. ${planSentence(n, cuts)}, ${roundLengthLabel(roundMs)} a round.`,
  }]);
  postGameMode(event, 'elimination', {
    title: R === 1 ? 'The final is on' : `Round 1 of ${R} is on`,
    description: [
      ELIMINATION_HOW_TO_PLAY,
      R === 1
        ? `${first[0]} teams, one round. It ends at ${discordTime(roundWindow(sched, 1).endMs)}.`
        : `${first[0]} teams. At ${discordTime(roundWindow(sched, 1).endMs)} the bottom ${cuts[0]} ${cuts[0] === 1 ? 'goes' : 'go'} out.`,
    ].join('\n'),
  });
  log.info('elimination.schedule', { eventId: event.id, teams: n, rounds: R, roundMs, hostScheduled });
}

async function endRound(event: EventRow, rules: EliminationRules, st: ModeState, r: number, nowMs: number): Promise<void> {
  const s = st.schedule!;
  const R = roundCount(s);
  const w = roundWindow(s, r);
  const [teamRows, pool, comps] = await Promise.all([loadTeams(event.id), loadPool(event.id), loadCompletions(event.id)]);
  const names = new Map(teamRows.map((t) => [t.id, t.name]));
  const survivors = survivorsOf(teamRows.map((t) => t.id), st);
  const { standings, tileIds } = standingsFor(s, r, survivors, pool, comps, w.endMs);

  // The round's tiles close: from here they count for nobody.
  if (tileIds.length) {
    const closed = await db
      .update(tiles)
      .set({ closedAt: iso(nowMs) })
      .where(and(inArray(tiles.id, tileIds), isNull(tiles.closedAt)))
      .returning({ id: tiles.id });
    if (closed.length) await captureCloseStats(closed.map((c) => c.id)).catch((err) => log.warn('elimination.close-stats', { eventId: event.id }, err));
  }
  const order = standings.map((x) => x.teamId);
  const at = iso(nowMs);

  if (r === R) {
    // The final: its order is the result. The event ends now if its end date is still ahead.
    const winner = names.get(order[0]) ?? 'Nobody';
    await db.insert(gameModeLog).values({
      eventId: event.id,
      kind: 'round',
      teamId: order[0] ?? null,
      subject: roundEndSubject({ round: r, mode: 'final', order }),
      text: `${winner} won the final.`,
      at,
    });
    postGameMode(event, 'elimination', {
      title: `${winner} wins`,
      description: standings.map((x) => `${ordinal(x.place)} ${names.get(x.teamId) ?? 'Team'}`).join('\n'),
      teamId: order[0] ?? null,
    });
    const endMs = parseStamp(event.endDate);
    if (endMs == null || endMs > nowMs) {
      await db
        .update(events)
        .set({ endDate: at, originalEndDate: sql`coalesce(${events.originalEndDate}, ${events.endDate})` })
        .where(and(eq(events.id, event.id), endStepPending(), event.endDate == null ? isNull(events.endDate) : eq(events.endDate, event.endDate)));
    }
    log.info('elimination.final', { eventId: event.id, order });
    return;
  }

  const out = teamsToCut(standings, s.cuts[r - 1] ?? 0);
  const mode = rules.knockedOut;
  const nextOut = s.cuts[r] ?? 0;
  const nextIsFinal = r + 1 === R;
  const outNames = out.map((x) => names.get(x.teamId) ?? 'Team');
  await db.transaction(async (tx) => {
    if (out.length) {
      await tx.insert(eliminationCuts).values(out.map((x) => ({ eventId: event.id, teamId: x.teamId, round: r, place: x.place, cutAt: at })));
    }
    await tx.insert(gameModeLog).values([
      ...out.map((x) => ({
        eventId: event.id,
        kind: 'cut',
        teamId: x.teamId,
        subject: String(r),
        text: `${names.get(x.teamId) ?? 'A team'} went out in round ${r}, ${ordinal(x.place)} of ${standings.length}.`,
        at,
      })),
      {
        eventId: event.id,
        kind: 'round',
        subject: roundEndSubject({ round: r, mode, order }),
        text: nextIsFinal
          ? `Round ${r} is over. The final is on: the top team when it ends wins.`
          : `Round ${r} is over. Round ${r + 1} is on, and ${outWords(nextOut)} at the next cut.`,
        at,
      },
    ]);
  });

  const lowestFirst = order.filter((t) => !out.some((x) => x.teamId === t)).reverse();
  let moveLines: string[] = [];
  if (out.length && mode === 'join-lowest') {
    const players = await db
      .select({ id: eventParticipants.id, teamId: eventParticipants.teamId, name: eventParticipants.name })
      .from(eventParticipants)
      .where(and(eq(eventParticipants.eventId, event.id), inArray(eventParticipants.teamId, out.map((x) => x.teamId))))
      .orderBy(asc(eventParticipants.teamId), asc(eventParticipants.id));
    const map = distributeLowest(players.map((p) => p.id), lowestFirst);
    moveLines = await applyMoves(event, r, players, map, names, at);
  }

  if (out.length) {
    const tail =
      mode === 'join-lowest'
        ? moveLines.length ? `Their players join the lowest teams:\n${moveLines.slice(0, 10).join('\n')}${moveLines.length > 10 ? `\nAnd ${moveLines.length - 10} more teams.` : ''}` : ''
        : mode === 'draft'
          ? `Their players are up for the draft for ${rules.draftMinutes} minutes. Captains pick; anyone unpicked joins the lowest teams.`
          : 'They sit the rest out.';
    postGameMode(event, 'elimination', {
      title: `Round ${r}: ${joinNames(outNames)} ${out.length === 1 ? 'goes' : 'go'} out`,
      description: [
        tail,
        nextIsFinal ? `The final is on until ${discordTime(roundWindow(s, r + 1).endMs)}.` : `Round ${r + 1} is on. At ${discordTime(roundWindow(s, r + 1).endMs)} ${outWords(nextOut)}.`,
      ].filter(Boolean).join('\n\n'),
    });
  }
  log.info('elimination.cut', { eventId: event.id, round: r, out: out.map((x) => x.teamId), mode });
}

/**
 * Move knocked-out players onto their new teams: a guarded update per player (only from the team the
 * move was worked out from, so a pick or an undo in between wins), a move row for each, then the
 * event server's team roles follow. Returns one line per receiving team.
 */
async function applyMoves(
  event: EventRow,
  r: number,
  players: { id: number; teamId: number | null; name: string }[],
  map: ReadonlyMap<number, number>,
  names: ReadonlyMap<number, string>,
  at: string,
): Promise<string[]> {
  const byTeam = new Map<number, string[]>();
  const moved: number[] = [];
  for (const p of players) {
    const to = map.get(p.id);
    if (to == null || p.teamId == null || to === p.teamId) continue;
    const done = await db
      .update(eventParticipants)
      .set({ teamId: to, pickedAt: at })
      .where(and(eq(eventParticipants.id, p.id), eq(eventParticipants.teamId, p.teamId)))
      .returning({ id: eventParticipants.id });
    if (!done.length) continue;
    await db.insert(eliminationMoves).values({ eventId: event.id, participantId: p.id, fromTeamId: p.teamId, toTeamId: to, round: r, movedAt: at });
    moved.push(p.id);
    byTeam.set(to, [...(byTeam.get(to) ?? []), p.name]);
  }
  if (!moved.length) return [];
  void tellMovedPlayers(event.id, players.filter((p) => moved.includes(p.id)).map((p) => ({ id: p.id, name: p.name, to: map.get(p.id)! })), names);
  const lines = [...byTeam.entries()].map(([t, who]) => `${names.get(t) ?? 'A team'} gets ${who.length === 1 ? '1 player' : `${who.length} players`}: ${joinNames(who)}.`);
  await logGameMode(event.id, [...byTeam.entries()].map(([t], i) => ({ kind: 'move' as const, teamId: t, subject: String(r), text: lines[i] })), at);
  captureStartingStatsSoon(event.id, moved);
  syncEventServerMembersFireAndForget(event.id);
  return lines;
}

/**
 * In-game lines for a move (lib/chatFeed): each moved player hears "You joined Squad X.", and the
 * players already on that team hear "Kaz joined your team." The movers are left out of their new
 * team's line. Fire and forget: a line that can't go out never holds up the cut.
 */
async function tellMovedPlayers(eventId: number, moved: { id: number; name: string; to: number }[], names: ReadonlyMap<number, string>): Promise<void> {
  try {
    await emitPlayerLines(eventId, moved.map((m) => ({ participantId: m.id, text: `You joined ${names.get(m.to) ?? 'a new team'}.` })));
    const moverUsers = (await participantUsers(eventId, moved.map((m) => m.id))).map((o) => o.userId);
    const byTeam = new Map<number, string[]>();
    for (const m of moved) byTeam.set(m.to, [...(byTeam.get(m.to) ?? []), m.name]);
    for (const [teamId, who] of byTeam) {
      await emitTeamLines(eventId, teamId, [who.length > 4 ? `${who.length} players joined your team.` : `${joinNames(who)} joined your team.`], { exceptUserIds: moverUsers });
    }
  } catch (err) {
    log.warn('elimination.move-lines-failed', { eventId, message: (err as Error).message });
  }
}

/** The draft's state for one open window: the players still up, and each team's free slots. */
async function draftPool(eventId: number, st: ModeState, d: NonNullable<ReturnType<typeof openDraft>>) {
  const players = await db
    .select({ id: eventParticipants.id, teamId: eventParticipants.teamId, name: eventParticipants.name })
    .from(eventParticipants)
    .where(and(eq(eventParticipants.eventId, eventId), inArray(eventParticipants.teamId, d.cutTeamIds)))
    .orderBy(asc(eventParticipants.name));
  const picked = st.moves.filter((m) => m.round === d.round);
  const slots = slotsLowestFirst(players.length + picked.length, d.lowestFirst);
  const free = new Map<number, number>();
  for (const t of d.lowestFirst) free.set(t, (slots.get(t) ?? 0) - picked.filter((m) => m.toTeamId === t).length);
  return { players, slots, free };
}

/** Close the draft window: backed players first, then everyone left to the lowest teams. */
async function settleDraftNow(event: EventRow, rules: EliminationRules, st: ModeState, nowMs: number): Promise<void> {
  const d = openDraft(st, rules);
  if (!d) return;
  const { players, free } = await draftPool(event.id, st, d);
  const sugg = await db
    .select({ teamId: gameModeSuggestions.teamId, subject: gameModeSuggestions.subject, userId: gameModeSuggestions.userId, createdAt: gameModeSuggestions.createdAt })
    .from(gameModeSuggestions)
    .where(and(eq(gameModeSuggestions.eventId, event.id), eq(gameModeSuggestions.kind, 'pick')));
  const backed = new Map<number, number[]>();
  for (const t of d.lowestFirst) {
    backed.set(t, tallySuggestions(sugg.filter((x) => x.teamId === t), null).map((x) => Number(x.subject)).filter(Number.isInteger));
  }
  const map = settleDraft(players.map((p) => p.id), free, d.lowestFirst, backed);
  const at = iso(nowMs);
  const names = new Map((await loadTeams(event.id)).map((t) => [t.id, t.name]));
  const lines = await applyMoves(event, d.round, players, map, names, at);
  await closeDraft(event.id, d.round, lines.length ? 'The draft is over. Everyone left joined a team.' : 'The draft is over.', at);
  if (lines.length) postGameMode(event, 'elimination', { title: `Round ${d.round} draft is over`, description: lines.join('\n') });
}

async function closeDraft(eventId: number, round: number, text: string, at: string): Promise<void> {
  await logGameMode(eventId, [{ kind: 'round', subject: `draft-end:${round}`, text }], at);
  await db.delete(gameModeSuggestions).where(and(eq(gameModeSuggestions.eventId, eventId), eq(gameModeSuggestions.kind, 'pick')));
  const open = await db
    .select({ id: gameModeChoices.id })
    .from(gameModeChoices)
    .where(and(eq(gameModeChoices.eventId, eventId), eq(gameModeChoices.kind, 'pick'), isNull(gameModeChoices.resolvedAt)));
  await resolveChoices(open.map((c) => c.id));
}

// ---------------------------------------------------------------------------------------------
// The end order
// ---------------------------------------------------------------------------------------------

/**
 * Final placings: survivors in the final's order (or, if the event ended early, the round being
 * played), then the knocked-out teams by the round they went out (later is better) and their place
 * in it. Empty when the rounds never started (the scoreboard ranks as usual).
 */
export async function eliminationEndOrder(eventId: number): Promise<number[]> {
  const st = await loadState(eventId);
  if (!st.schedule) return [];
  const teamRows = await loadTeams(eventId);
  const survivors = survivorsOf(teamRows.map((t) => t.id), st);
  const R = roundCount(st.schedule);
  let ordered: number[];
  const final = st.ends.get(R);
  if (final) {
    ordered = final.order.filter((t) => survivors.includes(t));
  } else {
    const nowMs = Date.now();
    const r = Math.min(Math.max(1, currentRound(st.schedule, nowMs)), R);
    const [pool, comps] = await Promise.all([loadPool(eventId), loadCompletions(eventId)]);
    ordered = standingsFor(st.schedule, r, survivors, pool, comps, nowMs).standings.map((x) => x.teamId);
  }
  for (const t of survivors) if (!ordered.includes(t)) ordered.push(t);
  return endOrder(ordered, st.cuts.map((c) => ({ teamId: c.teamId, round: c.round, place: c.place })));
}

/**
 * What the recap's awards read (lib/gameModes/modeAwards): every finished round's teams, best first,
 * with their points in that round and who went out, plus the standing moves. Rounds still to play
 * are left out.
 */
export async function eliminationRecapInput(eventId: number): Promise<{ rounds: EliminationRoundResult[]; moves: EliminationMoveResult[]; finalRound: number } | null> {
  const st = await loadState(eventId);
  if (!st.schedule || !st.ends.size) return null;
  const s = st.schedule;
  const R = roundCount(s);
  const [pool, comps] = await Promise.all([loadPool(eventId), loadCompletions(eventId)]);
  const rounds: EliminationRoundResult[] = [];
  for (const [r, marker] of [...st.ends.entries()].sort((a, b) => a[0] - b[0])) {
    const { standings } = standingsFor(s, r, marker.order, pool, comps, roundWindow(s, r).endMs);
    rounds.push({
      round: r,
      order: marker.order,
      out: st.cuts.filter((c) => c.round === r).map((c) => c.teamId),
      points: new Map(standings.map((x) => [x.teamId, x.points])),
      final: r === R,
    });
  }
  const moves = st.moves
    .filter((m): m is MoveRow & { toTeamId: number } => m.toTeamId != null)
    .map((m) => ({ participantId: m.participantId, toTeamId: m.toTeamId, round: m.round }));
  return { rounds, moves, finalRound: R };
}

// ---------------------------------------------------------------------------------------------
// Staff actions
// ---------------------------------------------------------------------------------------------

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

/** Push the current round's cut (and every later round) back 15 minutes. */
export async function holdCut(event: EventRow, rules: EliminationRules, nowMs: number): Promise<ActionResult> {
  return withAdvisoryLock('elimination', event.id, async () => {
    const st = await loadState(event.id);
    const s = st.schedule;
    if (!s) return { ok: false, error: 'The rounds have not started yet.' };
    const r = currentRound(s, nowMs);
    if (!canHold(s, r, nowMs) || st.ends.has(r)) return { ok: false, error: 'This cut cannot be held any longer.' };
    const pool = await loadPool(event.id);
    // Later rounds' tiles open later by the same amount. Moved before the hold is written: either way
    // round, a tile still reads back into its own round.
    for (const t of pool) {
      const tr = roundOfRevealAt(s, parseStamp(t.revealAt));
      if (tr == null || tr <= r || t.revealedAt != null) continue;
      await db.update(tiles).set({ revealAt: iso(parseStamp(t.revealAt)! + ELIMINATION_HOLD_MINUTES * MINUTE) }).where(and(eq(tiles.id, t.id), isNull(tiles.revealedAt)));
    }
    const held: EliminationSchedule = { ...s, holds: [...s.holds, { round: r, minutes: ELIMINATION_HOLD_MINUTES }] };
    await logGameMode(event.id, [{ kind: 'round', subject: `hold:${r}:${ELIMINATION_HOLD_MINUTES}`, text: `Staff held the round ${r} cut for ${ELIMINATION_HOLD_MINUTES} minutes.` }]);
    // The final must still finish before the event ends.
    const lastEnd = roundWindow(held, roundCount(held)).endMs;
    const endMs = parseStamp(event.endDate);
    if (endMs != null && endMs < lastEnd) {
      await db
        .update(events)
        .set({ endDate: iso(lastEnd), originalEndDate: sql`coalesce(${events.originalEndDate}, ${events.endDate})` })
        .where(and(eq(events.id, event.id), endStepPending()));
    }
    const cutAt = roundWindow(held, r).endMs;
    postGameMode(event, 'elimination', { title: `Round ${r} cut held ${ELIMINATION_HOLD_MINUTES} minutes`, description: `The cut is now at ${discordTime(cutAt)}.` });
    return { ok: true, message: `Held. The cut is ${ELIMINATION_HOLD_MINUTES} minutes later.` };
  });
}

/** Take the last cut back, within the undo window: the teams are back in and moved players go home. */
export async function undoLastCut(event: EventRow, rules: EliminationRules, nowMs: number): Promise<ActionResult> {
  return withAdvisoryLock('elimination', event.id, async () => {
    const st = await loadState(event.id);
    if (!st.cuts.length) return { ok: false, error: 'There is no cut to undo.' };
    const round = Math.max(...st.cuts.map((c) => c.round));
    const cut = st.cuts.filter((c) => c.round === round);
    const cutAtMs = Math.max(...cut.map((c) => parseStamp(c.cutAt) ?? 0));
    if (!canUndo(cutAtMs, rules.undoMinutes, nowMs)) return { ok: false, error: 'The undo window for that cut has passed.' };
    const at = iso(nowMs);
    const moves = st.moves.filter((m) => m.round === round);
    for (const m of moves) {
      if (m.fromTeamId == null || m.toTeamId == null) continue;
      await db
        .update(eventParticipants)
        .set({ teamId: m.fromTeamId })
        .where(and(eq(eventParticipants.id, m.participantId), eq(eventParticipants.teamId, m.toTeamId)));
    }
    if (moves.length) await db.update(eliminationMoves).set({ undoneAt: at }).where(inArray(eliminationMoves.id, moves.map((m) => m.id)));
    await db.update(eliminationCuts).set({ undoneAt: at }).where(inArray(eliminationCuts.id, cut.map((c) => c.id)));
    const names = new Map((await loadTeams(event.id)).map((t) => [t.id, t.name]));
    const back = cut.map((c) => names.get(c.teamId) ?? 'A team');
    if (st.ends.get(round)?.mode === 'draft' && !st.draftEnds.has(round)) await closeDraft(event.id, round, 'The draft was called off.', at);
    await logGameMode(event.id, cut.map((c) => ({ kind: 'cut-undone' as const, teamId: c.teamId, subject: String(round), text: `Staff undid the round ${round} cut: ${names.get(c.teamId) ?? 'A team'} is back in.` })), at);
    if (moves.length) syncEventServerMembersFireAndForget(event.id);
    postGameMode(event, 'elimination', { title: `Round ${round} cut undone`, description: `${joinNames(back)} ${back.length === 1 ? 'is' : 'are'} back in.${moves.length ? ' Moved players are back on their own teams.' : ''}` });
    return { ok: true, message: `${joinNames(back)} ${back.length === 1 ? 'is' : 'are'} back in.` };
  });
}

// ---------------------------------------------------------------------------------------------
// Draft actions
// ---------------------------------------------------------------------------------------------

/** A team member backs (or un-backs) a free agent for their team. */
export async function backDraftPick(event: EventRow, rules: EliminationRules, teamId: number, participantId: number, userId: number, nowMs: number): Promise<ActionResult> {
  const st = await loadState(event.id);
  const d = openDraft(st, rules);
  if (!d || d.endsAtMs <= nowMs) return { ok: false, error: 'No draft is open.' };
  if (!d.lowestFirst.includes(teamId)) return { ok: false, error: 'Only teams still in can pick.' };
  const p = await db.query.eventParticipants.findFirst({ where: and(eq(eventParticipants.id, participantId), eq(eventParticipants.eventId, event.id)) });
  if (!p || p.teamId == null || !d.cutTeamIds.includes(p.teamId)) return { ok: false, error: 'That player is not up for the draft.' };
  const on = await toggleSuggestion(event.id, teamId, 'pick', String(participantId), userId);
  return { ok: true, message: on ? 'Backed.' : 'Backing removed.' };
}

/** The captain (or whoever decides for the team) picks a free agent: they join straight away. */
export async function draftPick(event: EventRow, rules: EliminationRules, teamId: number, participantId: number, userId: number | null, nowMs: number): Promise<ActionResult> {
  return withAdvisoryLock('elimination', event.id, async () => {
    const st = await loadState(event.id);
    const d = openDraft(st, rules);
    if (!d || d.endsAtMs <= nowMs) return { ok: false, error: 'No draft is open.' };
    if (!d.lowestFirst.includes(teamId)) return { ok: false, error: 'Only teams still in can pick.' };
    const { players, free } = await draftPool(event.id, st, d);
    const p = players.find((x) => x.id === participantId);
    if (!p) return { ok: false, error: 'That player has already joined a team.' };
    if ((free.get(teamId) ?? 0) <= 0) return { ok: false, error: 'Your team has used all its picks.' };
    const names = new Map((await loadTeams(event.id)).map((t) => [t.id, t.name]));
    const at = iso(nowMs);
    const lines = await applyMoves(event, d.round, [p], new Map([[p.id, teamId]]), names, at);
    if (!lines.length) return { ok: false, error: 'That player has already joined a team.' };
    await makeChoice(event.id, teamId, 'pick', String(participantId), userId).catch(() => false);
    const [choice] = await db
      .select({ id: gameModeChoices.id })
      .from(gameModeChoices)
      .where(and(eq(gameModeChoices.teamId, teamId), eq(gameModeChoices.kind, 'pick'), eq(gameModeChoices.subject, String(participantId))));
    if (choice) await resolveChoices([choice.id]);
    await db.delete(gameModeSuggestions).where(and(eq(gameModeSuggestions.eventId, event.id), eq(gameModeSuggestions.kind, 'pick'), eq(gameModeSuggestions.subject, String(participantId))));
    return { ok: true, message: `${p.name} joined ${names.get(teamId) ?? 'your team'}.` };
  });
}

// ---------------------------------------------------------------------------------------------
// The viewer's board
// ---------------------------------------------------------------------------------------------

export interface EliminationView {
  phase: 'setup' | 'live' | 'ended';
  howTo: string;
  nowMs: number;
  startMs: number | null;
  teamCount: number;
  /** What a team is called on this board: 'clan' when every team is one clan (clan v clan), else 'team'. */
  noun: { one: string; many: string };
  /** Players on the board, every team. */
  playerCount: number;
  /** The rules that shape the explanation. */
  rules: { tilesPerRound: number; draftMinutes: number; undoMinutes: number };
  /** `tiles` = how many tiles each round opens. */
  plan: { cuts: number[]; perRound: number[]; sentence: string; roundLabel: string; tiles: number[] };
  rounds: { n: number; startMs: number; endMs: number; teams: number; out: number; status: 'done' | 'now' | 'next'; final: boolean }[];
  /** 0 before the start, R + 1 after the final. */
  current: number;
  roundTotal: number;
  cutAtMs: number | null;
  outThisRound: number;
  tiles: { id: number; label: string; icon: string | null; detail: string | null; points: number; mineDone: boolean; teamsDone: number | null }[];
  pool: { round: number | null; state: 'gone' | 'live' | 'hidden' | 'spare'; label: string | null; icon: string | null }[];
  standingsHidden: boolean;
  /** Before the start: every team in, by name, with no points. */
  standings: {
    teamId: number;
    name: string;
    color: string;
    players: number;
    points: number | null;
    place: number | null;
    mine: boolean;
    danger: boolean;
    /** This round's tiles the team has (null while hidden or before the start). */
    tilesDone: number | null;
    /** Players who joined from knocked-out teams. */
    joined: number;
  }[];
  /** Where the last cut's players went: "Squad Rellekka gets 2 players". Null before any move. */
  arrivals: { round: number; teams: { teamId: number; name: string; color: string; count: number }[] } | null;
  myLine: { place: number; danger: boolean; gap: number; out: number } | null;
  knockedOut: { teamId: number; name: string; color: string; round: number; place: number }[];
  final: { teamId: number; name: string; color: string }[] | null;
  knockedOutMode: EliminationRules['knockedOut'];
  viewer: {
    signedIn: boolean;
    teamId: number | null;
    teamName: string | null;
    member: boolean;
    decider: boolean;
    staff: boolean;
    out: { round: number; fromTeam: string; joinedTeam: string | null; joinedRound: number | null } | null;
  };
  draft: {
    round: number;
    endsAtMs: number;
    players: { participantId: number; name: string; fromTeam: string; backers: number; mine: boolean }[];
    slots: { teamId: number; name: string; total: number; free: number }[];
    myFree: number;
  } | null;
  staff: {
    canHold: boolean;
    holdMinutes: number;
    undoMinutes: number;
    undo: { round: number; untilMs: number; teams: string[] } | null;
    /** Every pool tile and the round it opens in (null = left out). `fixed` once the start set it. */
    schedule: { tileId: number; label: string; icon: string | null; points: number; round: number | null }[];
    fixed: boolean;
  } | null;
  feed: { id: number; kind: string; text: string; at: string }[];
}

/** A tile's description cut to one short line for the round board: its first sentence or line. */
function shortDetail(d: string | null): string | null {
  const line = (d ?? '').split(/\n/)[0].trim();
  if (!line) return null;
  const first = /^(.{8,}?[.!?])(\s|$)/.exec(line)?.[1] ?? line;
  return first.length > 110 ? `${first.slice(0, 107).trimEnd()}…` : first;
}

/** The viewer's participant rows on this event (any of their characters). */
async function viewerParticipantIds(eventId: number, playerId: number | null): Promise<number[]> {
  if (playerId == null) return [];
  // clan-scope: global -- the subject is a PERSON, whose seats span clans by design; scoped to the event.
  const seats = await db.select({ id: clanRoster.id }).from(clanRoster).where(and(eq(clanRoster.playerId, playerId), isNull(clanRoster.leftAt)));
  // clan-scope: global -- the viewer's own characters.
  const owned = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.playerId, playerId));
  const ids: number[] = [];
  if (seats.length) {
    const rows = await db.select({ id: eventParticipants.id }).from(eventParticipants).where(and(eq(eventParticipants.eventId, eventId), inArray(eventParticipants.clanMemberId, seats.map((s) => s.id))));
    ids.push(...rows.map((r) => r.id));
  }
  if (owned.length) {
    const rows = await db.select({ id: eventParticipants.id }).from(eventParticipants).where(and(eq(eventParticipants.eventId, eventId), inArray(eventParticipants.accountId, owned.map((a) => a.id))));
    ids.push(...rows.map((r) => r.id));
  }
  return [...new Set(ids)];
}

/**
 * One viewer's board. Hidden information stays out: later rounds' tiles go out as blanks (no label,
 * no icon), and while the standings curtain is down a viewer sees only their own team's points.
 */
export async function eliminationView(
  event: EventRow,
  rules: EliminationRules,
  person: { userId: number | null; playerId: number | null },
  scope: StandingsScope,
  nowMs: number,
): Promise<EliminationView> {
  const [st, teamRows, pool, comps, counts] = await Promise.all([
    loadState(event.id),
    loadTeams(event.id),
    loadPool(event.id),
    loadCompletions(event.id),
    db
      .select({ teamId: eventParticipants.teamId, n: sql<number>`count(*)::int` })
      .from(eventParticipants)
      .where(eq(eventParticipants.eventId, event.id))
      .groupBy(eventParticipants.teamId),
  ]);
  const byId = new Map(teamRows.map((t) => [t.id, t]));
  const players = new Map(counts.map((c) => [c.teamId, c.n]));
  const playerCount = counts.filter((c) => c.teamId != null).reduce((n, c) => n + c.n, 0);
  const survivors = survivorsOf(teamRows.map((t) => t.id), st);
  const clanBoard = teamRows.length >= 2 && teamRows.every((t) => t.clanId != null);
  const noun = clanBoard ? { one: 'clan', many: 'clans' } : { one: 'team', many: 'teams' };
  const s = st.schedule;
  const startMs = parseStamp(event.startDate);
  const endMs = parseStamp(event.endDate);
  const ended = !!event.forceEndedAt || (endMs != null && endMs <= nowMs) || (!!s && st.ends.has(roundCount(s)));

  // The plan: the schedule once set, else what it would be with today's teams and rules.
  const cuts = s ? s.cuts : effectiveCuts(teamRows.length, rules);
  const R = cuts.length + 1;
  const per = teamsPerRound(s ? s.teams : teamRows.length, cuts);
  const roundMs = s ? s.roundMs : squeezeRoundMs(startMs ?? 0, startMs != null ? endMs : null, R, rules.roundHours);
  const sched: EliminationSchedule = s ?? { startMs: startMs ?? nowMs, roundMs, cuts, teams: teamRows.length, holds: [] };
  const current = s ? currentRound(s, nowMs) : 0;
  const rounds = Array.from({ length: R }, (_, i) => {
    const n = i + 1;
    const w = roundWindow(sched, n);
    const status: 'done' | 'now' | 'next' = st.ends.has(n) ? 'done' : current === n ? 'now' : n < current ? 'done' : 'next';
    return { n, startMs: w.startMs, endMs: w.endMs, teams: per[i] ?? 0, out: cuts[i] ?? 0, status, final: n === R };
  });

  // The viewer.
  const myTeamIds = person.userId != null || person.playerId != null ? await viewerTeamIds(event.id, person) : [];
  const myTeam = myTeamIds.find((t) => survivors.includes(t)) ?? myTeamIds[0] ?? null;
  const voice = myTeam != null ? await teamVoice(event.id, myTeam) : null;
  const staff = voice?.staff ?? (person.userId != null ? await verifyAdmin().catch(() => false) : false);
  let out: EliminationView['viewer']['out'] = null;
  const myParticipants = await viewerParticipantIds(event.id, person.playerId);
  const myMove = st.moves.filter((m) => myParticipants.includes(m.participantId)).sort((a, b) => b.round - a.round || b.id - a.id)[0];
  if (myMove) {
    out = {
      round: myMove.round,
      fromTeam: byId.get(myMove.fromTeamId ?? -1)?.name ?? 'your team',
      joinedTeam: byId.get(myMove.toTeamId ?? -1)?.name ?? null,
      joinedRound: myMove.round < R ? myMove.round + 1 : null,
    };
  } else if (myTeam != null && !survivors.includes(myTeam)) {
    const c = st.cuts.find((x) => x.teamId === myTeam);
    out = { round: c?.round ?? 0, fromTeam: byId.get(myTeam)?.name ?? 'your team', joinedTeam: null, joinedRound: null };
  }

  // This round: its tiles and standings.
  const liveRound = current >= 1 && current <= R ? current : 0;
  // After the end: the final, or the round being played when the event ended early.
  const shownRound = liveRound || (ended && s ? Math.min(Math.max(1, current), R) : 0);
  const seeAll = !scope.hidden;
  let standingsRows: RoundStanding[] = [];
  let tileIds: number[] = [];
  if (s && shownRound) {
    const r = standingsFor(s, shownRound, survivors, pool, comps, nowMs);
    standingsRows = r.standings;
    tileIds = r.tileIds;
  }
  const outNow = liveRound && liveRound < R ? Math.min(cuts[liveRound - 1] ?? 0, Math.max(0, standingsRows.length - 1)) : 0;
  const doneBy = new Map<number, Set<number>>();
  for (const c of comps) {
    if (!survivors.includes(c.teamId)) continue;
    doneBy.set(c.tileId, (doneBy.get(c.tileId) ?? new Set()).add(c.teamId));
  }
  const tilesOut = pool
    .filter((t) => tileIds.includes(t.id) && t.revealedAt != null)
    .map((t) => ({
      id: t.id,
      label: t.label,
      icon: t.icon,
      detail: shortDetail(t.description),
      points: t.points,
      mineDone: myTeam != null && !!doneBy.get(t.id)?.has(myTeam),
      teamsDone: seeAll ? (doneBy.get(t.id)?.size ?? 0) : null,
    }));
  // Which round each pool tile opens in: the schedule's, once set; before that, the deal the start
  // will make (createSchedule): the host's own times when every tile has one, else hardest first.
  const hostScheduled = pool.length > 0 && pool.every((t) => t.revealAt != null);
  const planned = !s && !hostScheduled ? assignRounds(pool, R, rules.tilesPerRound) : null;
  const roundOf = (t: PoolRow): number | null => (planned ? planned.get(t.id) ?? null : roundOfRevealAt(sched, parseStamp(t.revealAt)));
  const poolOut = pool
    .map((t) => {
      const r = roundOf(t);
      const revealed = t.revealedAt != null;
      const state: 'gone' | 'live' | 'hidden' | 'spare' = !revealed ? (r == null ? 'spare' : 'hidden') : t.closedAt != null ? 'gone' : 'live';
      return { round: r, state, label: revealed ? t.label : null, icon: revealed ? t.icon : null };
    })
    .sort((a, b) => (a.round ?? 99) - (b.round ?? 99));
  const tilesPerRound = Array.from({ length: R }, (_, i) => poolOut.filter((p) => p.round === i + 1).length);

  // Each team's tiles this round, inside the round's window.
  const doneThisRound = new Map<number, Set<number>>();
  if (s && shownRound) {
    const w = roundWindow(s, shownRound);
    const ids = new Set(tileIds);
    for (const c of comps) {
      if (!ids.has(c.tileId) || c.atMs < w.startMs || c.atMs > Math.min(w.endMs, nowMs)) continue;
      doneThisRound.set(c.teamId, (doneThisRound.get(c.teamId) ?? new Set()).add(c.tileId));
    }
  }
  const joinedBy = new Map<number, number>();
  for (const m of st.moves) if (m.toTeamId != null) joinedBy.set(m.toTeamId, (joinedBy.get(m.toTeamId) ?? 0) + 1);
  const lastMoveRound = st.moves.reduce((n, m) => Math.max(n, m.round), 0);
  const arrivalCounts = new Map<number, number>();
  for (const m of st.moves) if (m.round === lastMoveRound && m.toTeamId != null) arrivalCounts.set(m.toTeamId, (arrivalCounts.get(m.toTeamId) ?? 0) + 1);
  const arrivals = lastMoveRound
    ? {
        round: lastMoveRound,
        teams: [...arrivalCounts.entries()]
          .sort((a, b) => b[1] - a[1] || a[0] - b[0])
          .map(([t, count]) => ({ teamId: t, name: byId.get(t)?.name ?? 'Team', color: byId.get(t)?.color ?? '#9aa3ad', count })),
      }
    : null;

  // Before the start (or a board whose rounds have not set up yet): every team in, by name.
  if (!standingsRows.length && !ended) {
    standingsRows = survivors
      .map((t) => ({ teamId: t, place: 0, points: 0, reachedAtMs: null, cumulative: 0 }))
      .sort((a, b) => (byId.get(a.teamId)?.name ?? '').localeCompare(byId.get(b.teamId)?.name ?? ''));
  }
  const entrants = !(s && shownRound);

  const safeCount = standingsRows.length - outNow;
  const standings = (seeAll ? standingsRows : [...standingsRows].sort((a, b) => (byId.get(a.teamId)?.name ?? '').localeCompare(byId.get(b.teamId)?.name ?? ''))).map((x) => {
    const visible = seeAll || canSeeTeamProgress(scope, x.teamId);
    return {
      teamId: x.teamId,
      name: byId.get(x.teamId)?.name ?? 'Team',
      color: byId.get(x.teamId)?.color ?? '#9aa3ad',
      players: players.get(x.teamId) ?? 0,
      points: visible && !entrants ? x.points : null,
      place: seeAll && !entrants ? x.place : null,
      mine: x.teamId === myTeam,
      danger: seeAll && !ended && outNow > 0 && x.place > safeCount,
      tilesDone: visible && !entrants ? (doneThisRound.get(x.teamId)?.size ?? 0) : null,
      joined: joinedBy.get(x.teamId) ?? 0,
    };
  });
  const gap = seeAll && myTeam != null && liveRound ? cutLineGap(standingsRows, outNow, myTeam) : null;

  const finalMarker = s ? st.ends.get(roundCount(s)) : undefined;
  const final = ended && s
    ? (finalMarker ? finalMarker.order.filter((t) => survivors.includes(t)) : entrants ? survivors : standingsRows.map((x) => x.teamId))
        .map((t) => ({ teamId: t, name: byId.get(t)?.name ?? 'Team', color: byId.get(t)?.color ?? '#9aa3ad' }))
    : null;

  // The draft.
  let draft: EliminationView['draft'] = null;
  const d = openDraft(st, rules);
  if (d && d.endsAtMs > nowMs) {
    const dp = await draftPool(event.id, st, d);
    const tallies =
      myTeam != null && d.lowestFirst.includes(myTeam)
        ? tallySuggestions(
            await db
              .select({ subject: gameModeSuggestions.subject, userId: gameModeSuggestions.userId, createdAt: gameModeSuggestions.createdAt })
              .from(gameModeSuggestions)
              .where(and(eq(gameModeSuggestions.teamId, myTeam), eq(gameModeSuggestions.kind, 'pick'))),
            person.userId,
          )
        : [];
    draft = {
      round: d.round,
      endsAtMs: d.endsAtMs,
      players: dp.players.map((p) => {
        const t = tallies.find((x) => x.subject === String(p.id));
        return { participantId: p.id, name: p.name, fromTeam: byId.get(p.teamId ?? -1)?.name ?? '', backers: t?.backers ?? 0, mine: !!t?.mine };
      }),
      slots: d.lowestFirst.map((t) => ({ teamId: t, name: byId.get(t)?.name ?? 'Team', total: dp.slots.get(t) ?? 0, free: Math.max(0, dp.free.get(t) ?? 0) })),
      myFree: myTeam != null ? Math.max(0, dp.free.get(myTeam) ?? 0) : 0,
    };
  }

  // Staff controls.
  let staffOut: EliminationView['staff'] = null;
  if (staff) {
    let undo: { round: number; untilMs: number; teams: string[] } | null = null;
    if (st.cuts.length) {
      const round = Math.max(...st.cuts.map((c) => c.round));
      const cut = st.cuts.filter((c) => c.round === round);
      const cutAtMs = Math.max(...cut.map((c) => parseStamp(c.cutAt) ?? 0));
      if (canUndo(cutAtMs, rules.undoMinutes, nowMs)) undo = { round, untilMs: cutAtMs + rules.undoMinutes * MINUTE, teams: cut.map((c) => byId.get(c.teamId)?.name ?? 'Team') };
    }
    staffOut = {
      canHold: !!s && !ended && liveRound > 0 && canHold(s, liveRound, nowMs),
      holdMinutes: ELIMINATION_HOLD_MINUTES,
      undoMinutes: rules.undoMinutes,
      undo,
      schedule: [...pool]
        .sort((a, b) => (roundOf(a) ?? 99) - (roundOf(b) ?? 99) || b.points - a.points || a.position - b.position)
        .map((t) => ({ tileId: t.id, label: t.label, icon: t.icon, points: t.points, round: roundOf(t) })),
      fixed: !!s,
    };
  }

  const feed = (await recentGameModeLog(event.id, 30)).map((l) => ({ id: l.id, kind: l.kind, text: l.text, at: l.at }));

  return {
    phase: ended ? 'ended' : s && current >= 1 ? 'live' : 'setup',
    howTo: ELIMINATION_HOW_TO_PLAY,
    nowMs,
    startMs,
    teamCount: s ? s.teams : teamRows.length,
    noun,
    playerCount,
    rules: { tilesPerRound: rules.tilesPerRound, draftMinutes: rules.draftMinutes, undoMinutes: rules.undoMinutes },
    plan: { cuts, perRound: per, sentence: planSentence(s ? s.teams : teamRows.length, cuts, noun.many), roundLabel: roundLengthLabel(roundMs), tiles: tilesPerRound },
    rounds,
    current,
    roundTotal: R,
    cutAtMs: liveRound ? roundWindow(sched, liveRound).endMs : null,
    outThisRound: outNow,
    tiles: tilesOut,
    pool: poolOut,
    standingsHidden: scope.hidden,
    standings,
    arrivals,
    myLine: gap ? { ...gap, out: outNow } : null,
    knockedOut: [...st.cuts]
      .sort((a, b) => b.round - a.round || a.place - b.place)
      .map((c) => ({ teamId: c.teamId, name: byId.get(c.teamId)?.name ?? 'Team', color: byId.get(c.teamId)?.color ?? '#9aa3ad', round: c.round, place: c.place })),
    final,
    knockedOutMode: rules.knockedOut,
    viewer: {
      signedIn: person.userId != null,
      teamId: myTeam,
      teamName: myTeam != null ? byId.get(myTeam)?.name ?? null : null,
      member: !!voice?.member,
      decider: !!voice?.decider,
      staff,
      out,
    },
    draft,
    staff: staffOut,
    feed,
  };
}
