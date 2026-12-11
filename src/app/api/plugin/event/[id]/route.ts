import { maskRaceTilesForTeams } from '@/lib/raceHideAheadDb';
import { NextResponse } from 'next/server';
import { eventForPluginRequest } from '@/lib/eventScope';
import { db } from '@/db';
import { events, tiles } from '@/db/schema';
import { eventBoardTiles } from '@/lib/comboSql';
import { eq } from 'drizzle-orm';
import { parseEventRules, visibleTiles } from '@/lib/eventRules';

// GET /api/plugin/event/[id] — lightweight event + tile rundown for the plugin's
// schedule detail view. Anonymous (mirrors the schedule list endpoint), so anyone
// who can see the event in the upcoming list can drill in.
//
// Trims tile rows to fields the plugin actually renders (label, position, type,
// stat goals) so we don't ship admin-only metadata.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await params;
  const id = Number(rawId);
  if (!Number.isFinite(id) || id <= 0) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  }

  // Anonymous by design — which is exactly why the clan has to come from the host rather than from
  // whoever is asking. Without it this previews any clan's board to anyone who guesses an id.
  // A co-host's address answers too: its members' plugins ask there (lib/eventScope).
  const event = (await eventForPluginRequest(request, id))?.event;
  if (!event) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Tiles stay hidden in this anonymous preview until the host reveals them — return an
  // empty list so the schedule detail view shows the event without leaking its board.
  // Reveal-policy events additionally trim to the revealed subset (lib/eventRules).
  const allTileRows = event.tilesRevealed
    ? await db
        .select({
          id: tiles.id,
          position: tiles.position,
          label: tiles.label,
          icon: tiles.icon,
          description: tiles.description,
          tileType: tiles.tileType,
          requiredAmount: tiles.requiredAmount,
          trackedStat: tiles.trackedStat,
          statType: tiles.statType,
          statGoal: tiles.statGoal,
          trackingMode: tiles.trackingMode,
          optional: tiles.optional,
          revealedAt: tiles.revealedAt,
        })
        .from(tiles)
        // Board cells only — a combo's parts (lib/combo) aren't cells of their own.
        .where(eventBoardTiles(id))
        .orderBy(tiles.position)
    : [];
  // Anonymous preview: a race hiding the tiles past each team's next step (lib/raceHideAhead) shows
  // only what every team can see; the rest are locked "?" cells.
  const tileRows = await maskRaceTilesForTeams(event, [], visibleTiles(parseEventRules(event.rules), allTileRows));

  return NextResponse.json({
    id: event.id,
    name: event.name,
    boardSize: event.boardSize,
    // A classic grid's columns when it isn't square (lib/gridDims); absent = square.
    ...(event.boardCols != null ? { boardCols: event.boardCols } : {}),
    startDate: event.startDate,
    endDate: event.endDate,
    forceEndedAt: event.forceEndedAt,
    tilesRevealed: !!event.tilesRevealed,
    tiles: tileRows.map((t) => ({
      id: t.id,
      position: t.position,
      label: t.label,
      icon: t.icon,
      description: t.description,
      tileType: t.tileType,
      requiredAmount: t.requiredAmount,
      trackedStat: t.trackedStat,
      statType: t.statType,
      statGoal: t.statGoal,
      trackingMode: t.trackingMode,
      optional: t.optional === 1,
    })),
  });
}
