// Competitive tiles (lib/competeRules): the standings from the credited runs, and the end of the
// event handing each tile to its leader.
//
// clan-scope: these read and write one event's own tiles, by the event id the caller already holds.

import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { completions, submissions, tiles } from '@/db/schema';
import { eventBoardTiles } from '@/lib/comboSql';
import { type CompeteMeasure, type CompeteStanding, isCompeteMeasure, rankCompete, runValue } from '@/lib/competeRules';
import { log } from '@/lib/logger';

/** A stored timestamp in either of the two formats (SQL "YYYY-MM-DD HH:MM:SS" UTC, or ISO). */
function ms(s: string): number {
  const t = Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isFinite(t) ? t : 0;
}

export interface CompeteTile {
  tileId: number;
  measure: CompeteMeasure;
  standings: CompeteStanding[];
}

/** Every competitive tile on the event's board, with each team's best result, leader first. */
export async function competeStandings(eventId: number): Promise<CompeteTile[]> {
  const rows = await db
    .select({ id: tiles.id, compete: tiles.compete, trackingMode: tiles.trackingMode })
    .from(tiles)
    .where(and(eventBoardTiles(eventId), isNotNull(tiles.compete)));
  const live = rows.filter((t): t is typeof t & { compete: CompeteMeasure } => isCompeteMeasure(t.compete));
  if (live.length === 0) return [];
  const runs = await db
    .select({
      tileId: submissions.tileId,
      teamId: submissions.teamId,
      playerId: submissions.playerId,
      creditPlayerId: submissions.creditPlayerId,
      amount: submissions.amount,
      durationSeconds: submissions.durationSeconds,
      gearValue: submissions.gearValue,
      createdAt: submissions.createdAt,
      proofKey: submissions.proofKey,
      imageUrl: submissions.imageUrl,
    })
    .from(submissions)
    // A tile's own credits only (a cap counter's rows are another counter).
    .where(and(inArray(submissions.tileId, live.map((t) => t.id)), isNull(submissions.goal)));
  return live.map((t) => ({
    tileId: t.id,
    measure: t.compete,
    standings: rankCompete(
      t.compete,
      runs
        // A run still waiting on its screenshot (lib/proofAfter) isn't a result yet.
        .filter((r) => r.tileId === t.id && !(r.proofKey && !r.imageUrl))
        .map((r) => ({ teamId: r.teamId, playerId: r.creditPlayerId ?? r.playerId, value: runValue(t.compete, r), at: ms(r.createdAt) })),
      t.trackingMode === 'solo',
    ),
  }));
}

/**
 * The event is over: each competitive tile completes for its leader and nobody else, credited to the
 * player who set the result. Idempotent (a completion already there stays, nothing is added twice).
 */
export async function settleCompeteTiles(eventId: number): Promise<number> {
  const board = await competeStandings(eventId);
  let settled = 0;
  for (const t of board) {
    const lead = t.standings[0];
    if (!lead) continue;
    const had = await db.select({ teamId: completions.teamId }).from(completions).where(eq(completions.tileId, t.tileId));
    if (had.length > 0) continue;
    await db.insert(completions).values({ teamId: lead.teamId, tileId: t.tileId, creditPlayerId: lead.playerId }).onConflictDoNothing();
    settled++;
  }
  if (settled) log.info('compete.settled', { eventId, tiles: settled });
  return settled;
}

/** An ended event reopened: its competitive tiles are back in play, so the settled completions go. */
export async function unsettleCompeteTiles(eventId: number): Promise<void> {
  const ids = (await db.select({ id: tiles.id }).from(tiles).where(and(eventBoardTiles(eventId), isNotNull(tiles.compete)))).map((t) => t.id);
  if (ids.length) await db.delete(completions).where(inArray(completions.tileId, ids));
}
