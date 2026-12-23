import { NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { completions, events, teams, tiles } from '@/db/schema';
import { notifyTeamWin, notifyTileCompletion } from '@/lib/discord';
import { isCompeteMeasure } from '@/lib/competeRules';
import { evaluateCompletionGate } from '@/lib/completionGate';
import { handleBountyClaim, reopenBountyTileIfUnclaimed } from '@/lib/revealEngine';
import { afterPartCompletion } from '@/lib/comboCompletion';
import { emitCompletionRow } from '@/lib/panelRows';
import { afterRaceCompletion, branchingRaceWin } from '@/lib/raceRoutesDb';
import { raceGraph, canCreditRaceTile, canUndoRaceTile } from '@/lib/raceRoutes';
import { eventRaceOpts, loadRacePicks } from '@/lib/raceRoutePicks';

/**
 * Flip one team's completion on one tile: the manual "mark done" every board toggles through.
 *
 * Shared by the clan's own route (POST /api/events/:id/completions: an admin or the team's captain)
 * and platform staff (lib/staffBoardEdit). The caller has already settled who is asking, that the
 * event is editable, and that the team and tile are this event's; `isAdmin` is what that settled to.
 * An admin bypasses the rules blocks (combo/drop toggles, race order, reveal gates), which is board
 * surgery, but never the start block. A completion added here is announced and checked for a win
 * exactly as before; one removed reopens what it closed.
 */
export async function toggleCompletion(args: {
  eId: number;
  event: typeof events.$inferSelect;
  team: typeof teams.$inferSelect;
  tile: typeof tiles.$inferSelect;
  isAdmin: boolean;
  /** The clan whose Discord hears it: the clan the request came through. */
  clanId: number;
}): Promise<NextResponse> {
  const { eId, event, team, tile, isAdmin, clanId } = args;
  const teamId = team.id;
  const tileId = tile.id;
  // A combo (lib/combo) completes from its parts — only an admin can force it either way.
  if (tile.tileType === 'combo' && !isAdmin) {
    return NextResponse.json({ error: 'A combo completes from its parts, not a manual toggle' }, { status: 400 });
  }

  // A contest is won when the event ends, by the results, and the settle (lib/competeSettle) removes any
  // other team's mark: one made by hand now would be gone at the end. Removing an old one stays possible.
  if (isCompeteMeasure(tile.compete)) {
    const marked = await db.query.completions.findFirst({ where: and(eq(completions.teamId, teamId), eq(completions.tileId, tileId)) });
    if (!marked && !event.endNotified) {
      return NextResponse.json(
        { error: 'This tile is a contest: the best result wins it when the event ends, so it can’t be marked by hand. To change who leads, add or correct a result on the tile.' },
        { status: 400 },
      );
    }
  }

  // Drop tiles: only admin can force-toggle; captains/players use submissions
  if (tile.tileType === 'drop' && !isAdmin) {
    return NextResponse.json(
      { error: 'Drop tiles are completed through submissions, not manual toggle' },
      { status: 400 }
    );
  }

  // Tile race: completions follow the route (lib/raceRoutes). A team may only complete a tile that
  // is open for it — a start before it has finished anything, else a link from its committed tile —
  // and may only un-complete a tile with nothing finished at a later step. On a board with no steps
  // laid out that is exactly the old straight line. Admins bypass so they can correct the board.
  // A combo PART (lib/combo) has no place in the race — its combo does.
  const isPart = tile.parentTileId != null;
  if (event.format === 'tilerace' && !isAdmin && !isPart) {
    const raceTiles = await db.query.tiles.findMany({ where: and(eq(tiles.eventId, eId), isNull(tiles.parentTileId)) });
    const teamDone = await db.query.completions.findMany({ where: eq(completions.teamId, teamId) });
    const doneTileIds = new Set(teamDone.map((c) => c.tileId));
    const graph = raceGraph(raceTiles);

    if (!doneTileIds.has(tileId)) {
      if (!canCreditRaceTile(graph, doneTileIds, tileId, await loadRacePicks(event, teamId), eventRaceOpts(event))) {
        return NextResponse.json(
          { error: graph.branching ? 'That tile isn’t open on your team’s route' : 'Complete the earlier tiles in the race first' },
          { status: 400 },
        );
      }
    } else if (!canUndoRaceTile(graph, doneTileIds, tileId)) {
      return NextResponse.json({ error: 'Un-complete the later tiles in the race first' }, { status: 400 });
    }
  }

  // Toggle: check if completion exists
  const existing = await db.query.completions.findFirst({
    where: and(eq(completions.teamId, teamId), eq(completions.tileId, tileId)),
  });

  if (existing) {
    // Remove completion
    await db.delete(completions).where(eq(completions.id, existing.id));
    // A combo part undone may undo its combo (lib/comboCompletion).
    if (isPart) {
      await afterPartCompletion(tile, teamId, { change: 'removed' });
      return NextResponse.json({ action: 'removed', tileId, teamId });
    }
    // Bounty events: pulling back the claiming completion reopens the tile (no-op elsewhere).
    await reopenBountyTileIfUnclaimed(eId, tileId).catch(() => {});
    return NextResponse.json({ action: 'removed', tileId, teamId });
  } else {
    // Event-rules gate (lib/completionGate): captains can't complete unrevealed/claimed/locked
    // tiles. Admins bypass the block (board surgery) but still get the frozen award stamped so
    // an admin-forced completion scores consistently with everyone else's.
    const gate = await evaluateCompletionGate({ event, tile, teamId });
    // Admins bypass the RULES blocks (board surgery) — but not the start block: a tile completed
    // before the event began is nonsensical no matter who does it (gate.beforeStart).
    if (!gate.allowed && (!isAdmin || gate.beforeStart)) {
      return NextResponse.json({ error: gate.reason ?? 'This tile cannot be completed right now.' }, { status: 400 });
    }

    // Add completion
    const [completion] = await db
      .insert(completions)
      .values({ teamId, tileId, awardedPoints: gate.awardedPoints })
      .returning();

    // A combo part's row is progress: recompute (and maybe announce) its combo instead.
    if (isPart) {
      await afterPartCompletion(tile, teamId, { change: 'added', notifyClanId: clanId });
      return NextResponse.json({ action: 'added', ...completion });
    }
    emitCompletionRow(tileId, teamId);
    afterRaceCompletion(event, teamId);

    // Bounty rotation: close the claimed tile and draw the next immediately (cron backstops).
    if (gate.bounty) handleBountyClaim(eId, tileId).catch(() => {});

    // Send Discord notification for tile completion
    notifyTileCompletion({
      clanId: clanId,
      eventName: event?.name || 'Unknown Event',
      tileLabel: tile.label,
      teamName: team.name,
      teamId: team.id,
      teamColor: team.color,
      tileType: tile.tileType,
      trackedStat: tile.trackedStat,
      statType: tile.statType,
      eventId: eId,
      tile,
    }).catch(() => {}); // Silently ignore errors

    // Check for blackout win — board tiles only (combo parts aren't cells).
    const eventTiles = await db.query.tiles.findMany({
      where: and(eq(tiles.eventId, eId), isNull(tiles.parentTileId)),
    });
    const teamCompletions = await db.query.completions.findMany({
      where: eq(completions.teamId, teamId),
    });
    const eventTileIds = new Set(eventTiles.map(t => t.id));
    const completedTileIds = new Set(teamCompletions.map(c => c.tileId).filter(id => eventTileIds.has(id)));

    // A branching race is won by the first team to finish an end tile instead (lib/raceRoutesDb).
    const race = await branchingRaceWin(event, teamId);
    if (race ? race.won : completedTileIds.size === eventTiles.length && eventTiles.length > 0) {
      notifyTeamWin({
        clanId: clanId,
        eventName: event.name,
        teamName: team.name,
        teamId: team.id,
        teamColor: team.color,
        totalTiles: race ? race.steps : eventTiles.length,
        eventId: eId,
      }).catch(() => {}); // Silently ignore errors
    }

    return NextResponse.json({ action: 'added', ...completion });
  }
}
