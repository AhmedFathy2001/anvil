import { tilesFrozenByStart } from '@/lib/practiceRules';
import { withLabFlag } from '@/lib/lab';
import { STAFF_HIDE_ERROR, maskRaceTilesForSession, raceTileHiddenForAuthoring } from '@/lib/raceHideAheadDb';
import { maskRaceTile } from '@/lib/raceHideAhead';
import { NextResponse } from 'next/server';
import { eventForRequest } from '@/lib/eventScope';
import { db } from '@/db';
import { tiles, events } from '@/db/schema';
import { eq, and, gt, sql, asc, isNull } from 'drizzle-orm';
import { verifyEventTreasurer, verifyTileEditorForEvent } from '@/lib/auth';
import { logTileAudit, snapshotTile } from '@/lib/tile-audit';
import { assertEventEditable } from '@/lib/eventLock';
import { atLeast } from '@/lib/clanRoles';
import { easeChanged } from '@/lib/raceEaseDb';
import { releaseTilePool, tileCofferMoney } from '@/lib/coffer';
import { TILE_DELETE_TREASURER_ERROR, tileDeleteNeedsTreasurer } from '@/lib/challengePrizes';

// Fresh single-tile read for the editor: opening a tile re-fetches it (instead of trusting
// the page-load list) so a save starts from the latest state — and carries the updatedAt
// stamp the concurrency check on PUT compares against.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string; tileId: string }> },
) {
  const { eventId, tileId } = await params;
  // Whose board? A global editor passes verifyTileEditorForEvent for ANY event id, so without this
  // an editor of one clan could read another clan's tiles — hidden ones included, before reveal.
  if (!(await eventForRequest(request, parseInt(eventId, 10)))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const editor = await verifyTileEditorForEvent(parseInt(eventId, 10));
  if (!editor) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const tile = await db.query.tiles.findFirst({
    where: and(eq(tiles.id, parseInt(tileId, 10)), eq(tiles.eventId, parseInt(eventId, 10))),
  });
  if (!tile) {
    return NextResponse.json({ error: 'Tile not found in this event' }, { status: 404 });
  }
  // "Also hide from event staff" (lib/raceHideAhead): a tile past every team's reach is a "?" here too.
  const ev = await db.query.events.findFirst({ where: eq(events.id, tile.eventId) });
  if (ev && (await raceTileHiddenForAuthoring(ev, tile))) return NextResponse.json(maskRaceTile(tile));
  // A combo (lib/combo) comes with its parts, so the editor opens all of it from one fresh read.
  // A race tile's easier options (lib/raceEase) come with it too, first level first.
  const children = tile.parentTileId == null ? await db.select().from(tiles).where(eq(tiles.parentTileId, tile.id)).orderBy(asc(tiles.id)) : [];
  // Through the same gate as every other read: under "Also hide from event staff" a caller who
  // doesn't see through gets only the ones live for some team.
  const easeRows = children.filter((c) => c.easeLevel != null).sort((a, b) => (a.easeLevel as number) - (b.easeLevel as number) || a.id - b.id);
  const easier = ev ? await maskRaceTilesForSession(ev, easeRows) : [];
  const extra = easier.length ? { easier } : {};
  if (tile.tileType === 'combo') {
    return NextResponse.json({ ...tile, parts: children.filter((c) => c.easeLevel == null), ...extra });
  }
  return NextResponse.json({ ...tile, ...extra });
}

// Remove a tile from a Leagues (bingo+points) or Tile-race board and close the position gap
// so positions stay contiguous (0..n-1). Classic bingo grids are a fixed N×N shape and reject
// deletes, except of a mission, which is no square of it. Pre-start only. Completions/submissions for the tile cascade-delete via their FK.
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string; tileId: string }> },
) {
  const { eventId, tileId } = await params;
  const eId = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, eId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const editor = await verifyTileEditorForEvent(eId, 'delete');
  if (!editor) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(eId);
  if (lockedResponse) return lockedResponse;
  const tId = parseInt(tileId, 10);

  const event = await db.query.events.findFirst({ where: eq(events.id, eId) });
  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }

  // An easier option on a race tile (lib/raceEase) is no board cell: it goes on its own, at any time
  // (after the start that is an admin's call, like every other live change to what a tile asks).
  {
    const option = await db.query.tiles.findFirst({ where: and(eq(tiles.id, tId), eq(tiles.eventId, eId)) });
    if (option && option.parentTileId != null && option.easeLevel != null) {
      if (await raceTileHiddenForAuthoring(event, option)) return NextResponse.json({ error: STAFF_HIDE_ERROR }, { status: 403 });
      const started = tilesFrozenByStart(await withLabFlag(event));
      if (started && !atLeast(editor.role, 'admin')) {
        return NextResponse.json({ error: 'Removing an easier option on a live race is admin-only.' }, { status: 403 });
      }
      await db.delete(tiles).where(eq(tiles.id, tId));
      await easeChanged(eId);
      logTileAudit({ eventId: eId, action: 'deleted', tileId: tId, tileLabel: option.label, oldValue: snapshotTile(option), actorUserId: editor.userId });
      return NextResponse.json({ ok: true });
    }
  }

  const isClassicGrid = (event.format ?? 'bingo') === 'bingo' && (event.scoringMode ?? 'tiles') === 'tiles';
  const target = await db.query.tiles.findFirst({ where: and(eq(tiles.id, tId), eq(tiles.eventId, eId)), columns: { mission: true } });
  if (isClassicGrid && !target?.mission) {
    return NextResponse.json(
      { error: 'A classic bingo grid has a fixed size, so tiles cannot be removed one at a time. Change its columns or rows in Settings instead.' },
      { status: 400 },
    );
  }
  if (tilesFrozenByStart(await withLabFlag(event))) {
    return NextResponse.json({ error: 'Tiles cannot be removed after the event has started.' }, { status: 400 });
  }

  const tile = await db.query.tiles.findFirst({ where: and(eq(tiles.id, tId), eq(tiles.eventId, eId)) });
  if (tile && (await raceTileHiddenForAuthoring(event, tile))) return NextResponse.json({ error: STAFF_HIDE_ERROR }, { status: 403 });
  if (!tile) {
    return NextResponse.json({ error: 'Tile not found in this event' }, { status: 404 });
  }
  // A combo's part is removed by saving its combo without it (lib/combo).
  if (tile.parentTileId != null) {
    return NextResponse.json({ error: 'That tile is part of a combo — remove it from the combo instead.' }, { status: 400 });
  }

  // Board tiles only — parts aren't cells (and go with their combo via the FK cascade).
  // Nor are missions: one going leaves the board, and its size, as they are.
  const cells = await db.$count(tiles, and(eq(tiles.eventId, eId), isNull(tiles.parentTileId), eq(tiles.mission, 0)));
  if (!tile.mission && cells <= 1) {
    return NextResponse.json({ error: 'An event must keep at least one tile.' }, { status: 400 });
  }

  // A challenge tile's prize hold goes back to the coffer with it (lib/challengePrizes). Coffer money
  // moves only by a treasurer's hand: a tile editor who isn't one is refused while money hangs on it.
  if (tileDeleteNeedsTreasurer(await tileCofferMoney(tId))) {
    if (!(await verifyEventTreasurer(eId))) return NextResponse.json({ error: TILE_DELETE_TREASURER_ERROR }, { status: 403 });
  }
  await releaseTilePool(tId, editor.userId);
  await db.transaction(async (tx) => {
    await tx.delete(tiles).where(eq(tiles.id, tId));
    // A race route's links to it go too (lib/raceRoutes); the editor then flags any tile left leading nowhere.
    await tx
      .update(tiles)
      .set({ raceNext: sql`(SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(${tiles.raceNext}) x WHERE x <> to_jsonb(${tId}::int))` })
      .where(and(eq(tiles.eventId, eId), sql`${tiles.raceNext} @> to_jsonb(${tId}::int)`));
    // Close the gap: every tile after the removed one shifts down a position.
    await tx
      .update(tiles)
      .set({ position: sql`${tiles.position} - 1` })
      .where(and(eq(tiles.eventId, eId), gt(tiles.position, tile.position)));
    // (Parts sit at their combo's position, so they shift with it.)
    // Keep boardSize == tile count for Leagues/race display helpers.
    if (!tile.mission) await tx.update(events).set({ boardSize: cells - 1 }).where(eq(events.id, eId));
  });

  logTileAudit({
    eventId: eId,
    action: 'deleted',
    tileId: tId,
    tileLabel: tile.label,
    oldValue: snapshotTile(tile),
    actorUserId: editor.userId,
  });

  return NextResponse.json({ ok: true, boardSize: tile.mission ? event.boardSize : cells - 1 });
}
