// Competitive tiles (lib/competeRules): the standings from the credited runs, and the end of the
// event handing each tile to its leader.
//
// clan-scope: these read and write one event's own tiles, by the event id the caller already holds.

import { and, eq, inArray, isNotNull, isNull, notInArray } from 'drizzle-orm';

import { db } from '@/db';
import { completions, events, submissions, teams, tiles } from '@/db/schema';
import { standingsScopeForPlugin } from '@/lib/standingsAccess';
import { canSeeTeamProgress } from '@/lib/standingsVisibility';
import { eventBoardTiles } from '@/lib/comboSql';
import { type CompeteMeasure, type CompeteRun, type CompeteStanding, isCompeteMeasure, lowerWins, parsePlaces, rankCompete, resultWords, runValue } from '@/lib/competeRules';
import { formatGp } from '@/lib/itemPrices';
import { buildRuns, type RunOut, type RunRef } from '@/lib/competeRuns';
import { type ScoreRule, normalizeScoreRule, parseRunFacts, scoreSentence } from '@/lib/competeScore';
import { parseConditions } from '@/lib/tileConditions';
import { parseEventRules } from '@/lib/eventRules';

/** What a challenge event's tile pays by place when it sets nothing itself. */
export const CHALLENGE_PLACES = [5, 3, 1];
import { log } from '@/lib/logger';
import { cappedItemRuns, competeUnit, isSoloMode, statGainRuns, type CompeteUnit } from '@/lib/competeMore';
import { getStatStandings } from '@/lib/statStandings';

/** A stored timestamp in either of the two formats (SQL "YYYY-MM-DD HH:MM:SS" UTC, or ISO). */
function ms(s: string): number {
  const t = Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isFinite(t) ? t : 0;
}

export interface CompeteTile {
  tileId: number;
  measure: CompeteMeasure;
  /** What a 'most' count is of: kills, items, XP (lib/competeMore). */
  unit: CompeteUnit;
  /** A 'score' tile's weights. */
  rule: ScoreRule | null;
  standings: CompeteStanding[];
  /** Runs that didn't count, and why (a team budget broken or unknown, a fact a score needs missing). */
  out: RunOut[];
}

interface TileRuns {
  tileId: number;
  measure: CompeteMeasure;
  /** What a 'most' count is of (lib/competeMore): kills, items, XP. */
  unit: CompeteUnit;
  solo: boolean;
  rule: ScoreRule | null;
  runs: CompeteRun[];
  out: RunOut[];
}

/** Each competitive tile's ranked runs: what the plugin measured (or staff set), never a typed-in web time. */
async function competeRuns(eventId: number): Promise<TileRuns[]> {
  const rows = await db
    .select({ id: tiles.id, compete: tiles.compete, trackingMode: tiles.trackingMode, scoring: tiles.scoring, conditions: tiles.conditions, tileType: tiles.tileType, statType: tiles.statType, trackedStat: tiles.trackedStat, itemRequirements: tiles.itemRequirements })
    .from(tiles)
    .where(and(eventBoardTiles(eventId), isNotNull(tiles.compete)));
  const competing = rows.filter((t): t is typeof t & { compete: CompeteMeasure } => isCompeteMeasure(t.compete));
  // XP and hiscores KC tiles rank on their stat gains (lib/competeMore), not on credits.
  const statTiles = competing.filter((t) => !!t.trackedStat && !!t.statType && t.compete === 'most');
  const live = competing.filter((t) => !statTiles.includes(t));
  const statRuns: TileRuns[] = [];
  if (statTiles.length) {
    const gains = await getStatStandings(eventId, statTiles.map((t) => t.id));
    for (const t of statTiles) {
      const g = gains.find((x) => x.tileId === t.id);
      statRuns.push({ tileId: t.id, measure: 'most', unit: competeUnit(t), solo: isSoloMode(t.trackingMode), rule: null, runs: statGainRuns(g?.players ?? []), out: [] });
    }
  }
  if (live.length === 0) return statRuns;
  if (live.length === 0) return [];
  const runs = await db
    .select({
      id: submissions.id,
      tileId: submissions.tileId,
      teamId: submissions.teamId,
      playerId: submissions.playerId,
      creditPlayerId: submissions.creditPlayerId,
      amount: submissions.amount,
      durationSeconds: submissions.durationSeconds,
      gearValue: submissions.gearValue,
      runFacts: submissions.runFacts,
      createdAt: submissions.createdAt,
      source: submissions.source,
      itemId: submissions.itemId,
    })
    .from(submissions)
    // A tile's own credits only (a cap counter's rows are another counter). A run whose screenshot is
    // still on its way counts: if it never comes, the credit is reversed and the run goes with it.
    .where(and(inArray(submissions.tileId, live.map((t) => t.id)), isNull(submissions.goal)));
  return [...statRuns, ...live.map((t) => {
    const unit = competeUnit(t);
    const solo = isSoloMode(t.trackingMode);
    const mine = runs.filter((r) => r.tileId === t.id && (r.source === 'plugin' || r.source === 'staff'));
    // An item set counts each of its items up to the set's own number of it (lib/competeMore).
    const reqs = t.tileType === 'drop' ? (parseJson(t.itemRequirements) as { itemId: number; requiredAmount: number }[] | null) : null;
    if (t.compete === 'most' && Array.isArray(reqs) && reqs.length) {
      const capped = cappedItemRuns(mine.map((r) => ({ id: r.id, teamId: r.teamId, playerId: r.creditPlayerId ?? r.playerId, itemId: r.itemId, amount: r.amount, at: ms(r.createdAt) })), reqs, solo);
      return { tileId: t.id, measure: t.compete, unit, solo, rule: null, runs: capped, out: [] };
    }
    const rule = t.compete === 'score' ? normalizeScoreRule(parseJson(t.scoring)) : null;
    const teamCap = parseConditions(t.conditions)?.gear?.maxTeamGp ?? null;
    const built = buildRuns(
      t.compete,
      rule,
      teamCap,
      mine
        .map((r) => ({ id: r.id, teamId: r.teamId, playerId: r.creditPlayerId ?? r.playerId, amount: r.amount, durationSeconds: r.durationSeconds, gearValue: r.gearValue, facts: parseRunFacts(r.runFacts), at: ms(r.createdAt) })),
      formatGp,
    );
    return { tileId: t.id, measure: t.compete, unit, solo, rule, ...built };
  })];
}

function parseJson(s: string | null): unknown {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** Every competitive tile on the event's board, with each team's best result, leader first. */
export async function competeStandings(eventId: number): Promise<CompeteTile[]> {
  return (await competeRuns(eventId)).map((t) => ({ tileId: t.tileId, measure: t.measure, unit: t.unit, rule: t.rule, standings: rankCompete(t.measure, t.runs, t.solo), out: t.out }));
}

/**
 * The event is over: each competitive tile completes for its leader and nobody else, credited to the
 * player who set the result. Idempotent: the leader's completion is added once, any other removed.
 */
export async function settleCompeteTiles(eventId: number): Promise<number> {
  const board = await competeStandings(eventId);
  if (board.length === 0) return 0;
  // clan-scope: this clan -- the event being settled, by its id.
  const [event] = await db.select({ scoringMode: events.scoringMode, rules: events.rules }).from(events).where(eq(events.id, eventId)).limit(1);
  // A challenge event pays its places by default (5, 3, 1) when a tile doesn't say otherwise.
  const challenge = parseEventRules(event?.rules ?? null).challenge === true;
  const placesOf = new Map((await db.select({ id: tiles.id, places: tiles.places }).from(tiles).where(inArray(tiles.id, board.map((t) => t.tileId)))).map((t) => [t.id, parsePlaces(t.places)]));
  let settled = 0;
  for (const t of board) {
    const lead = t.standings[0];
    if (!lead) continue;
    // A points board may pay by place ([5,3,1]): each placed team's completion carries its points. Else
    // the leader's alone, worth the tile's own points.
    const places = event?.scoringMode === 'points' ? placesOf.get(t.tileId) ?? (challenge ? CHALLENGE_PLACES : null) : null;
    const placed = places ? t.standings.slice(0, places.length).map((s, i) => ({ s, pts: places[i] as number | null })).filter((w) => (w.pts ?? 0) > 0) : [];
    const winners = placed.length ? placed : [{ s: lead, pts: null as number | null }];
    const keep = winners.map((w) => w.s.teamId);
    const added = await db.transaction(async (tx) => {
      // The placed teams' alone: any other completion on the tile (a hand-made one) goes.
      await tx.delete(completions).where(and(eq(completions.tileId, t.tileId), notInArray(completions.teamId, keep)));
      let n = 0;
      for (const w of winners) {
        const row = await tx.insert(completions).values({ teamId: w.s.teamId, tileId: t.tileId, creditPlayerId: w.s.playerId, ...(w.pts != null ? { awardedPoints: w.pts } : {}) }).onConflictDoNothing().returning({ id: completions.id });
        n += row.length;
      }
      return n;
    });
    if (added) settled++;
  }
  if (settled) log.info('compete.settled', { eventId, tiles: settled });
  return settled;
}

/** An ended event reopened: its competitive tiles are back in play, so the settled completions go. */
export async function unsettleCompeteTiles(eventId: number): Promise<void> {
  const ids = (await db.select({ id: tiles.id }).from(tiles).where(and(eventBoardTiles(eventId), isNotNull(tiles.compete)))).map((t) => t.id);
  if (ids.length) await db.delete(completions).where(inArray(completions.tileId, ids));
}

/**
 * What the plugin says after a competitive credit lands: where the team stands on each tile, and a
 * popup when this player's run took or bettered the lead, or beat their own best this event (a PB
 * for a time or a gear bill; a count has none).
 * "Fastest Inferno: your team leads with 58:12." / "…: Team Blue leads with 55:40; yours is 58:12."
 */
export async function competeLines(eventId: number, teamId: number, playerId: number | null, labels: Map<number, string>): Promise<{ text: string; pop: [string, string, string] | null }[]> {
  const board = (await competeRuns(eventId)).filter((t) => labels.has(t.tileId));
  if (board.length === 0) return [];
  // Hidden standings (lib/standingsVisibility): another team's result is theirs to keep.
  // clan-scope: this clan -- the event the caller's credit was filed on, by its id.
  const [event] = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
  const scope = event ? await standingsScopeForPlugin(event, { userId: null, teamId }) : null;
  const visible = (id: number) => id === teamId || (scope != null && canSeeTeamProgress(scope, id));
  const names = new Map((await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.eventId, eventId))).map((t) => [t.id, t.name]));
  return board.map((t) => {
    const label = labels.get(t.tileId)!;
    const words = (v: number) => resultWords(t.measure, v, formatGp, t.rule, t.unit);
    const after = rankCompete(t.measure, t.runs, t.solo).filter((s) => visible(s.teamId));
    // This player's newest run: the one just filed. The standings without it say what it changed.
    const own = t.runs.filter((r) => r.teamId === teamId && r.playerId === playerId);
    const newest = own.reduce<CompeteRun | null>((a, r) => (!a || (r.seq ?? 0) > (a.seq ?? 0) ? r : a), null);
    const before = rankCompete(t.measure, t.runs.filter((r) => r !== newest), t.solo).filter((s) => visible(s.teamId));
    const lead = after[0];
    const mine = after.find((s) => s.teamId === teamId);
    // The run just filed didn't make the standings (a team budget, a fact a score needs): say why. A
    // team's gear is known only once every member's report is in, which may be seconds away.
    const lastOut = t.out.filter((o) => o.teamId === teamId && o.playerId === playerId).sort((a, b) => b.at - a.at)[0];
    if (lastOut && (!newest || lastOut.at >= newest.at)) {
      return { text: lastOut.why.startsWith('team gear unknown') ? `${label}: waiting on your team's gear reports; it counts once everyone's is in.` : `Not counted: ${label}: ${lastOut.why}.`, pop: null };
    }
    if (!lead || !mine) return { text: `${label}: counted.`, pop: null };
    // A custom score says how it was reached.
    const ref = newest?.ref as RunRef | undefined;
    const how = t.measure === 'score' && t.rule && ref?.parts && newest?.value != null ? ` Your run: ${scoreSentence(t.rule, newest.value, ref.parts)}.` : '';
    let pop: [string, string, string] | null = null;
    const ahead = !scope?.hidden && lead.teamId === teamId;
    if (ahead && newest && (before[0]?.teamId !== teamId || before[0].value !== lead.value)) {
      pop = ['Anvil Bingo', before[0] && before[0].teamId !== teamId ? 'You took the lead!' : 'Your team leads!', `${label}: ${words(lead.value)}`];
    } else if (newest?.value != null && t.measure !== 'most') {
      const prev = own.filter((r) => r !== newest && r.value != null).map((r) => r.value as number);
      if (prev.length === 0 || (lowerWins(t.measure) ? newest.value < Math.min(...prev) : newest.value > Math.max(...prev))) pop = ['Anvil Bingo', 'New event PB!', `${label}: ${words(newest.value)}`];
    }
    // Hidden standings: only the team's own result, never whether it leads.
    if (scope?.hidden) return { text: `${label}: your team's best is ${words(mine.value)}.${how}`, pop };
    if (ahead) return { text: `${label}: your team leads with ${words(lead.value)}.${how}`, pop };
    return { text: `${label}: ${names.get(lead.teamId) ?? 'another team'} leads with ${words(lead.value)}; yours is ${words(mine.value)}.${how}`, pop };
  });
}
