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
import { type CompeteMeasure, type CompeteRun, type CompeteStanding, type CompeteWindow, gainInWindow, inCompeteWindow, isCompeteMeasure, lowerWins, parsePlaces, rankCompete, resultWords, runValue } from '@/lib/competeRules';
import { formatGp } from '@/lib/itemPrices';
import { buildRuns, type RunOut, type RunRef } from '@/lib/competeRuns';
import { type ScoreRule, normalizeScoreRule, parseRunFacts, scoreSentence } from '@/lib/competeScore';
import { isRunId, parseConditions } from '@/lib/tileConditions';
import { activityIsRaid } from '@/lib/tileEditorFields';
import { parseEventRules } from '@/lib/eventRules';
import { type PlacePrize, ordinal, parsePlacePrize, prizeAwards, prizeTotal, settledPlaces } from '@/lib/challengePrizes';
import { getTilePool, detachTileAwards, findAwardForCompletion, paidTilePlaces, recordUnfundedAward, releaseTilePool, reserveAward, setTilePool } from '@/lib/coffer';
import { log } from '@/lib/logger';

/** What a challenge event's tile pays by place when it sets nothing itself. */
export { CHALLENGE_PLACES } from '@/lib/competeRules';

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

export type { CompeteWindow } from '@/lib/competeRules';

/** Each competitive tile's ranked runs: what the plugin measured (or staff set), never a typed-in web time. */
async function competeRuns(eventId: number, windows?: ReadonlyMap<number, CompeteWindow>): Promise<TileRuns[]> {
  const rows = await db
    .select({ id: tiles.id, compete: tiles.compete, trackingMode: tiles.trackingMode, scoring: tiles.scoring, conditions: tiles.conditions, tileType: tiles.tileType, timedActivity: tiles.timedActivity, sourceNpcs: tiles.sourceNpcs, statType: tiles.statType, trackedStat: tiles.trackedStat, itemRequirements: tiles.itemRequirements })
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
      const w = windows?.get(t.id);
      const players = (g?.players ?? []).map((p) => ({ ...p, gained: gainInWindow(p.gained, p.playerId, w) }));
      statRuns.push({ tileId: t.id, measure: 'most', unit: competeUnit(t), solo: isSoloMode(t.trackingMode), rule: null, runs: statGainRuns(players), out: [] });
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
    const w = windows?.get(t.id);
    const mine = runs.filter((r) => r.tileId === t.id && (r.source === 'plugin' || r.source === 'staff') && inCompeteWindow(ms(r.createdAt), w));
    // An item set counts each of its items up to the set's own number of it (lib/competeMore).
    const reqs = t.tileType === 'drop' ? (parseJson(t.itemRequirements) as { itemId: number; requiredAmount: number }[] | null) : null;
    if (t.compete === 'most' && Array.isArray(reqs) && reqs.length) {
      const capped = cappedItemRuns(mine.map((r) => ({ id: r.id, teamId: r.teamId, playerId: r.creditPlayerId ?? r.playerId, itemId: r.itemId, amount: r.amount, at: ms(r.createdAt) })), reqs, solo);
      return { tileId: t.id, measure: t.compete, unit, solo, rule: null, runs: capped, out: [] };
    }
    const rule = t.compete === 'score' ? normalizeScoreRule(parseJson(t.scoring)) : null;
    const conditions = parseConditions(t.conditions);
    const teamCap = conditions?.gear?.maxTeamGp ?? null;
    const built = buildRuns(
      t.compete,
      rule,
      teamCap,
      mine
        .map((r) => ({ id: r.id, teamId: r.teamId, playerId: r.creditPlayerId ?? r.playerId, amount: r.amount, durationSeconds: r.durationSeconds, gearValue: r.gearValue, facts: parseRunFacts(r.runFacts), at: ms(r.createdAt) })),
      formatGp,
      // A raid by any of the ways a tile asks for one: its own kind, a raid time, or a raid's drops.
      (t.tileType === 'raid' && !!conditions?.raids?.some((p) => !isRunId(p.raid))) || activityIsRaid(t.timedActivity ?? '') || activityIsRaid(t.sourceNpcs ?? ''),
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

/**
 * Every competitive tile on the event's board, with each team's best result, leader first. A tile
 * in `windows` counts only what was done in its window (lib/gameModes/territory rotation).
 */
export async function competeStandings(eventId: number, windows?: ReadonlyMap<number, CompeteWindow>): Promise<CompeteTile[]> {
  return (await competeRuns(eventId, windows)).map((t) => ({ tileId: t.tileId, measure: t.measure, unit: t.unit, rule: t.rule, standings: rankCompete(t.measure, t.runs, t.solo), out: t.out }));
}

/**
 * The event is over: each competitive tile completes for its leader and nobody else, credited to the
 * player who set the result. Idempotent: the leader's completion is added once, any other removed.
 * A tile with coin prizes (lib/challengePrizes) then pays each placed team from the clan coffer.
 */
export async function settleCompeteTiles(eventId: number): Promise<number> {
  const board = await competeStandings(eventId);
  if (board.length === 0) return 0;
  // clan-scope: this clan -- the event being settled, by its id.
  const [event] = await db.select({ scoringMode: events.scoringMode, rules: events.rules, clanId: events.clanId, practice: events.practice }).from(events).where(eq(events.id, eventId)).limit(1);
  // A challenge event pays its places by default (5, 3, 1) when a tile doesn't say otherwise.
  const challenge = parseEventRules(event?.rules ?? null).challenge === true;
  const rows = await db.select({ id: tiles.id, label: tiles.label, places: tiles.places }).from(tiles).where(inArray(tiles.id, board.map((t) => t.tileId)));
  const placesOf = new Map(rows.map((t) => [t.id, parsePlaces(t.places)]));
  // A practice board (lib/practice) pays nothing from the coffer.
  const prizeOf = new Map(event && !event.practice ? rows.map((t) => [t.id, parsePlacePrize(t.places)]) : []);
  const labelOf = new Map(rows.map((t) => [t.id, t.label]));
  let settled = 0;
  for (const t of board) {
    // A prize counts only with its coffer row, which only the treasurer-gated save writes: a prize
    // that reached `places` any other way (a copied tile, an import) pays nothing.
    const prize = prizeOf.get(t.tileId) && (await getTilePool(t.tileId)) ? prizeOf.get(t.tileId)! : null;
    // The hold goes first, whoever placed: the awards below take back what was won, the rest stays in the pot.
    if (prize) await releaseTilePool(t.tileId);
    const lead = t.standings[0];
    if (!lead) continue;
    // A points board may pay by place ([5,3,1]): each placed team's completion carries its points. Else
    // the leader's alone, worth the tile's own points.
    const places = settledPlaces(placesOf.get(t.tileId) ?? null, { pointsBoard: event?.scoringMode === 'points', challenge });
    const placed = places ? t.standings.slice(0, places.length).map((s, i) => ({ s, pts: places[i] as number | null, place: i + 1 })).filter((w) => (w.pts ?? 0) > 0) : [];
    const winners = placed.length ? placed : [{ s: lead, pts: null as number | null, place: 1 }];
    const keep = winners.map((w) => w.s.teamId);
    // A team losing its place keeps the ledger's record of any prize (lib/coffer detachTileAwards).
    if (prize) {
      const gone = await db.select({ id: completions.id }).from(completions).where(and(eq(completions.tileId, t.tileId), notInArray(completions.teamId, keep)));
      await detachTileAwards(gone.map((c) => c.id));
    }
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
    if (prize && event) await payTilePrizes({ clanId: event.clanId, eventId, tileId: t.tileId, label: labelOf.get(t.tileId) ?? 'Challenge', prize, placed: winners.map((w) => ({ teamId: w.s.teamId, place: w.place })) });
  }
  if (settled) log.info('compete.settled', { eventId, tiles: settled });
  return settled;
}

/**
 * Each placed team's coin prize, as one award row naming the team, against the completion the settle
 * gave it (the unique index there makes a second pass a no-op). Funded against what is available once
 * the tile's hold is released; a place the pot can't cover is written unfunded, and the team keeps its
 * points either way.
 */
async function payTilePrizes(args: { clanId: number; eventId: number; tileId: number; label: string; prize: PlacePrize; placed: { teamId: number; place: number }[] }): Promise<void> {
  const owed = prizeAwards(args.placed, args.prize);
  if (owed.length === 0) return;
  const claims = await db.select({ id: completions.id, teamId: completions.teamId }).from(completions).where(and(eq(completions.tileId, args.tileId), inArray(completions.teamId, owed.map((o) => o.teamId))));
  const claimOf = new Map(claims.map((c) => [c.teamId, c.id]));
  const names = new Map((await db.select({ id: teams.id, name: teams.name }).from(teams).where(inArray(teams.id, owed.map((o) => o.teamId)))).map((t) => [t.id, t.name]));
  const paid = await paidTilePlaces(args.tileId);
  for (const o of owed) {
    const completionId = claimOf.get(o.teamId);
    // Already decided on an earlier pass, or sent before the event was reopened.
    if (completionId == null || paid.has(o.place) || (await findAwardForCompletion(completionId))) continue;
    const award = { clanId: args.clanId, amount: o.gp, eventId: args.eventId, tileId: args.tileId, completionId, place: o.place, clanMemberId: null, rsn: names.get(o.teamId) ?? null };
    const funded = await reserveAward({ ...award, note: `${args.label}: ${ordinal(o.place)} place` });
    if (!funded) await recordUnfundedAward(award);
    log.info('compete.prize', { eventId: args.eventId, tileId: args.tileId, place: o.place, gp: o.gp, funded: !!funded });
  }
}

/** An ended event reopened: its competitive tiles are back in play, so the settled completions go. */
export async function unsettleCompeteTiles(eventId: number): Promise<void> {
  const rows = await db.select({ id: tiles.id, places: tiles.places }).from(tiles).where(and(eventBoardTiles(eventId), isNotNull(tiles.compete)));
  const ids = rows.map((t) => t.id);
  if (ids.length === 0) return;
  const prized = rows.map((t) => ({ id: t.id, prize: parsePlacePrize(t.places) })).filter((t): t is { id: number; prize: PlacePrize } => t.prize != null);
  // clan-scope: this clan -- the event being reopened, by its id.
  const [event] = prized.length ? await db.select({ clanId: events.clanId, practice: events.practice }).from(events).where(eq(events.id, eventId)).limit(1) : [];
  if (prized.length && event && !event.practice) {
    // Prizes not yet sent go back to the pot (a paid one stays paid), and each ladder is promised again.
    const claims = await db.select({ id: completions.id }).from(completions).where(inArray(completions.tileId, prized.map((t) => t.id)));
    await detachTileAwards(claims.map((c) => c.id));
    for (const t of prized) {
      const again = { clanId: event.clanId, eventId, tileId: t.id, amount: prizeTotal(t.prize), userId: null };
      const held = await setTilePool({ ...again, hold: t.prize.hold });
      // The pot may no longer cover the hold: keep the promise on the ledger without it.
      if (!held.ok) await setTilePool({ ...again, hold: false });
    }
  }
  await db.delete(completions).where(inArray(completions.tileId, ids));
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
