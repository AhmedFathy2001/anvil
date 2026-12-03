import { tilesFrozenByStart } from '@/lib/practiceRules';
import { withLabFlag } from '@/lib/lab';
import { STAFF_HIDE_ERROR, staffHideBlocksEventId } from '@/lib/raceHideAheadDb';
import { NextResponse } from 'next/server';
import { eventForRequest } from '@/lib/eventScope';
import { db } from '@/db';
import { tiles, events } from '@/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import { verifyTileEditorForEvent } from '@/lib/auth';
import { logTileAudit } from '@/lib/tile-audit';
import { assertEventEditable } from '@/lib/eventLock';

// Rewrites the whole board order in one shot: `order` is a permutation of ALL the event's
// tile ids, and the tile at order[i] gets position i. Pre-start only — positions define the
// board (bingo lines, race order), so reordering a live event would change what teams have
// already been playing against.
//
// Body: { order: number[] }
export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const eId = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, eId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const editor = await verifyTileEditorForEvent(eId, 'edit');
  if (!editor) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (await staffHideBlocksEventId(eId)) return NextResponse.json({ error: STAFF_HIDE_ERROR }, { status: 403 });

  // Finished events are read-only unless explicitly unlocked (lib/eventLock).
  const lockedResponse = await assertEventEditable(eId);
  if (lockedResponse) return lockedResponse;

  const event = await db.query.events.findFirst({ where: eq(events.id, eId) });
  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }
  if (tilesFrozenByStart(await withLabFlag(event))) {
    return NextResponse.json({ error: 'Tile order is locked once the event starts.' }, { status: 400 });
  }

  let body: { order?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const order = body.order;
  if (!Array.isArray(order) || order.length === 0 || !order.every((n) => Number.isInteger(n))) {
    return NextResponse.json({ error: 'order must be a non-empty array of tile ids' }, { status: 400 });
  }

  // Board tiles only — a combo's parts (lib/combo) aren't cells; they follow their combo below.
  const eventTiles = await db.select({ id: tiles.id }).from(tiles).where(and(eq(tiles.eventId, eId), isNull(tiles.parentTileId)));
  const ids = new Set(eventTiles.map((t) => t.id));
  const unique = new Set(order as number[]);
  if (order.length !== ids.size || unique.size !== order.length || !(order as number[]).every((id) => ids.has(id))) {
    return NextResponse.json(
      { error: 'order must contain every tile id of this event exactly once' },
      { status: 400 },
    );
  }

  await db.transaction(async (tx) => {
    for (let i = 0; i < order.length; i++) {
      await tx.update(tiles).set({ position: i }).where(eq(tiles.id, (order as number[])[i]));
      await tx.update(tiles).set({ position: i }).where(eq(tiles.parentTileId, (order as number[])[i]));
    }
  });

  logTileAudit({
    eventId: eId,
    action: 'reordered',
    newValue: { total: order.length },
    actorUserId: editor.userId,
  });

  return NextResponse.json({ ok: true, total: order.length });
}
