// Competitive tiles (lib/competeRules): the standings from the credited runs, and the end of the
// event handing each tile to its leader.
//
// clan-scope: these read and write one event's own tiles, by the event id the caller already holds.

import { and, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';

import { db } from '@/db';
import { completions, events, submissions, teams, tiles } from '@/db/schema';
import { standingsScopeForPlugin } from '@/lib/standingsAccess';
import { canSeeTeamProgress } from '@/lib/standingsVisibility';
import { eventBoardTiles } from '@/lib/comboSql';
import { type CompeteMeasure, type CompeteStanding, isCompeteMeasure, rankCompete, resultWords, runValue } from '@/lib/competeRules';
import { formatGp } from '@/lib/itemPrices';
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
      id: submissions.id,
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
      source: submissions.source,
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
        // Results the plugin measured (or staff set), never a time typed into a web upload; and a run
        // still waiting on its screenshot (lib/proofAfter) isn't a result yet.
        .filter((r) => r.tileId === t.id && (r.source === 'plugin' || r.source === 'staff') && !(r.proofKey && !r.imageUrl))
        .map((r) => ({ teamId: r.teamId, playerId: r.creditPlayerId ?? r.playerId, value: runValue(t.compete, r), at: ms(r.createdAt), seq: r.id })),
      t.trackingMode === 'solo',
    ),
  }));
}

/**
 * The event is over: each competitive tile completes for its leader and nobody else, credited to the
 * player who set the result. Idempotent: the leader's completion is added once, any other removed.
 */
export async function settleCompeteTiles(eventId: number): Promise<number> {
  const board = await competeStandings(eventId);
  let settled = 0;
  for (const t of board) {
    const lead = t.standings[0];
    if (!lead) continue;
    // The leader's alone: any other completion on the tile (a hand-made one) goes.
    const added = await db.transaction(async (tx) => {
      await tx.delete(completions).where(and(eq(completions.tileId, t.tileId), ne(completions.teamId, lead.teamId)));
      return tx.insert(completions).values({ teamId: lead.teamId, tileId: t.tileId, creditPlayerId: lead.playerId }).onConflictDoNothing().returning({ id: completions.id });
    });
    if (added.length) settled++;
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
 * What the plugin says after a competitive credit lands: where the team stands on each tile.
 * "Fastest Inferno: your team leads with 58:12." / "…: Team Blue leads with 55:40; yours is 58:12."
 */
export async function competeLines(eventId: number, teamId: number, labels: Map<number, string>): Promise<{ text: string; pop: [string, string, string] | null }[]> {
  const board = (await competeStandings(eventId)).filter((t) => labels.has(t.tileId));
  if (board.length === 0) return [];
  // Hidden standings (lib/standingsVisibility): another team's result is theirs to keep.
  // clan-scope: this clan -- the event the caller's credit was filed on, by its id.
  const [event] = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
  const scope = event ? await standingsScopeForPlugin(event, { userId: null, teamId }) : null;
  const visible = (id: number) => id === teamId || (scope != null && canSeeTeamProgress(scope, id));
  const names = new Map((await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.eventId, eventId))).map((t) => [t.id, t.name]));
  return board.map((t) => {
    const label = labels.get(t.tileId)!;
    const seen = t.standings.filter((s) => visible(s.teamId));
    const lead = seen[0];
    const mine = seen.find((s) => s.teamId === teamId);
    const words = (v: number) => resultWords(t.measure, v, formatGp);
    // The in-game popup (the plugin's tile banner): the lead taken, or the run counted.
    const counted = (v: number): [string, string, string] => ['Anvil Bingo', 'Run counted', `${label}: ${words(v)}`];
    if (!lead || !mine) return { text: `${label}: counted.`, pop: null };
    // Hidden standings: only the team's own result, never whether it leads.
    if (scope?.hidden) return { text: `${label}: your team's best is ${words(mine.value)}.`, pop: counted(mine.value) };
    if (lead.teamId === teamId) return { text: `${label}: your team leads with ${words(lead.value)}.`, pop: ['Anvil Bingo', 'Your team leads!', `${label}: ${words(lead.value)}`] };
    return { text: `${label}: ${names.get(lead.teamId) ?? 'another team'} leads with ${words(lead.value)}; yours is ${words(mine.value)}.`, pop: counted(mine.value) };
  });
}
