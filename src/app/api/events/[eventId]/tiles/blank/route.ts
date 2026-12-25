import { NextResponse } from 'next/server';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';

import { db } from '@/db';
import { tiles } from '@/db/schema';
import { verifyTileEditorForEvent } from '@/lib/auth';
import { blankTileColumns } from '@/lib/blankTile';
import { KEPT_OFF_ERROR, tileWorkKeptOff } from '@/lib/boardOwner';
import { parsePlacePrize, tileDeleteNeedsTreasurer } from '@/lib/challengePrizes';
import { tileCofferMoney } from '@/lib/coffer';
import { assertEventEditable } from '@/lib/eventLock';
import { eventForRequest } from '@/lib/eventScope';
import { withLabFlag } from '@/lib/lab';
import { MAX_BOARD_TILES } from '@/lib/gridDims';
import { tilesFrozenByStart } from '@/lib/practiceRules';
import { STAFF_HIDE_ERROR, staffHideBlocksEventId } from '@/lib/raceHideAheadDb';
import { logTileAudit, snapshotTile } from '@/lib/tile-audit';

// Undo for an add that filled blank squares: puts them back to blank "Tile N"s. A square keeps its place,
// region, reveal time and the points it had. Before the start only.
//
// Body: { tiles: Array<{ id, label, points }> }. `label` is what the add wrote: a tile renamed since then
// is somebody's work and is left alone, and so is one with prize money on it: coffer money moves only by
// a treasurer's hand, through the tile's own delete. `points` is what the blank was worth.
export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const eventId = parseInt((await params).eventId, 10);
  const event = await eventForRequest(request, eventId);
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const editor = await verifyTileEditorForEvent(eventId, 'delete');
  if (!editor) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (await tileWorkKeptOff(eventId)) return NextResponse.json({ error: KEPT_OFF_ERROR }, { status: 403 });
  if (await staffHideBlocksEventId(eventId)) return NextResponse.json({ error: STAFF_HIDE_ERROR }, { status: 403 });
  const locked = await assertEventEditable(eventId);
  if (locked) return locked;
  if (tilesFrozenByStart(await withLabFlag(event))) {
    return NextResponse.json({ error: 'Tiles cannot be removed after the event has started.' }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as { tiles?: unknown } | null;
  const asked = new Map<number, { label: string; points: number }>();
  if (Array.isArray(body?.tiles)) {
    for (const t of body.tiles as { id?: unknown; label?: unknown; points?: unknown }[]) {
      if (Number.isInteger(t?.id) && typeof t.label === 'string') asked.set(t.id as number, { label: t.label, points: Number.isInteger(t.points) && (t.points as number) >= 0 ? (t.points as number) : 1 });
    }
  }
  if (!asked.size || asked.size > MAX_BOARD_TILES) return NextResponse.json({ error: 'Say which tiles to blank.' }, { status: 400 });

  const withMoney = new Set<number>();
  // clan-scope: ok, the event was proved above; these are only this event's tiles.
  const own = await db
    .select({ id: tiles.id, parentTileId: tiles.parentTileId, places: tiles.places })
    .from(tiles)
    .where(and(eq(tiles.eventId, eventId), or(inArray(tiles.id, [...asked.keys()]), inArray(tiles.parentTileId, [...asked.keys()]))));
  // A combo's parts go with it, so money on a part holds the whole tile.
  for (const t of own) if (parsePlacePrize(t.places) || tileDeleteNeedsTreasurer(await tileCofferMoney(t.id))) withMoney.add(t.parentTileId ?? t.id);

  const blanked = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(tiles)
      .where(and(eq(tiles.eventId, eventId), inArray(tiles.id, [...asked.keys()]), isNull(tiles.parentTileId), eq(tiles.mission, 0)))
      .for('update');
    const ours: typeof rows = [];
    for (const t of rows) {
      if (t.label !== asked.get(t.id)!.label || parsePlacePrize(t.places)) continue;
      if (withMoney.has(t.id)) continue;
      ours.push(t);
    }
    if (ours.length) await tx.delete(tiles).where(inArray(tiles.parentTileId, ours.map((t) => t.id)));
    for (const t of ours) {
      await tx
        .update(tiles)
        .set({ ...blankTileColumns(), label: `Tile ${t.position + 1}`, points: asked.get(t.id)!.points, updatedAt: new Date().toISOString() })
        .where(eq(tiles.id, t.id));
    }
    return ours;
  });
  for (const t of blanked) logTileAudit({ eventId, action: 'deleted', tileId: t.id, tileLabel: t.label, oldValue: snapshotTile(t), actorUserId: editor.userId });

  return NextResponse.json({ blanked: blanked.length, kept: asked.size - blanked.length });
}
