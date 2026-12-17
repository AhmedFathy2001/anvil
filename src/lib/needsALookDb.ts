import { and, count, eq, isNotNull, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { eventParticipants, submissions, tiles } from '@/db/schema';
import { parseEventRules } from '@/lib/eventRules';
import { eliminationView } from '@/lib/gameModes/eliminationDb';
import { standingsScopeForSession } from '@/lib/standingsAccess';
import { raceGraph } from '@/lib/raceRoutes';
import { CUT_WARNING_HOURS, needsALookItems, stuckRaceTeams, type NeedsALookItem } from '@/lib/needsALook';

type EventRow = Parameters<typeof eliminationView>[0];

/**
 * The facts behind Manage's "Needs a look" bar (lib/needsALook), for a running event. The caller has
 * already scoped the event to this clan and this person to its staff.
 */
export async function needsALookFor(
  event: EventRow,
  board: {
    pendingSignups: number;
    teams: { id: number; name: string }[];
    tiles: { id: number; position: number; raceStep?: number | null; raceNext?: unknown; parentTileId?: number | null; mission?: number | boolean | null }[];
    completions: { teamId: number; tileId: number; completedAt: string }[];
  },
  nowMs: number,
): Promise<NeedsALookItem[]> {
  const rules = parseEventRules(event.rules);
  const [[proofs], [loose]] = await Promise.all([
    // Proofs the checks flagged (the Proofs tab opens on these): "Looks fine" or "Remove" clears one.
    db
      .select({ n: count() })
      .from(submissions)
      .innerJoin(tiles, eq(tiles.id, submissions.tileId))
      .where(and(eq(tiles.eventId, event.id), isNotNull(submissions.flaggedReason))),
    // On the board but on no team: nothing they do counts until someone places them.
    db
      .select({ n: count() })
      .from(eventParticipants)
      .where(and(eq(eventParticipants.eventId, event.id), isNull(eventParticipants.teamId))),
  ]);

  let stuckTeams: { name: string; hours: number }[] = [];
  if (event.format === 'tilerace' && event.startDate && board.teams.length > 0) {
    const graph = raceGraph(board.tiles);
    const finishIds = new Set(graph.nodes.filter((n) => n.step === graph.lastStep).map((n) => n.id));
    stuckTeams = stuckRaceTeams({
      teams: board.teams,
      completions: board.completions.map((c) => ({ teamId: c.teamId, at: Date.parse(c.completedAt), finish: finishIds.has(c.tileId) })),
      startMs: Date.parse(event.startDate),
      nowMs,
    });
  }

  let belowLine: { names: string[]; hoursLeft: number } | null = null;
  if (rules.elimination) {
    const view = await eliminationView(event, rules.elimination, { userId: null, playerId: null }, await standingsScopeForSession(event), nowMs).catch(() => null);
    if (view && view.phase === 'live' && view.cutAtMs != null) {
      const hoursLeft = (view.cutAtMs - nowMs) / 3_600_000;
      if (hoursLeft > 0 && hoursLeft <= CUT_WARNING_HOURS) {
        const names = view.standings.filter((s) => s.danger).map((s) => s.name);
        if (names.length) belowLine = { names, hoursLeft };
      }
    }
  }

  return needsALookItems({
    eventId: event.id,
    flaggedProofs: proofs?.n ?? 0,
    pendingSignups: board.pendingSignups,
    playersWithoutTeam: board.teams.length > 0 ? loose?.n ?? 0 : 0,
    stuckTeams,
    belowLine,
  });
}
