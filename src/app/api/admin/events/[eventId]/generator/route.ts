import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { events } from '@/db/schema';
import { verifyTileEditorForEvent } from '@/lib/auth';
import { KEPT_OFF_ERROR, tileWorkKeptOff } from '@/lib/boardOwner';
import { generatorData } from '@/lib/boardGen/data';
import { requireClan } from '@/lib/clanContext';
import { eventForRequest } from '@/lib/eventScope';
import { STAFF_HIDE_ERROR, staffHideBlocksEventId } from '@/lib/raceHideAheadDb';

// GET /api/admin/events/<id>/generator → what the tile generator deals from (lib/boardGen): the task pool
// with this clan's rates, and the board as it stands. The browser does the dealing, and what the host
// keeps goes in through the ordinary tile import, so this route never writes.
export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const clan = await requireClan();
  const eId = parseInt((await params).eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, eId))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!(await verifyTileEditorForEvent(eId))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  // The squares would show this person tiles the board hides from them.
  if (await tileWorkKeptOff(eId)) return NextResponse.json({ error: KEPT_OFF_ERROR }, { status: 403 });
  if (await staffHideBlocksEventId(eId)) return NextResponse.json({ error: STAFF_HIDE_ERROR }, { status: 403 });

  const event = await db.query.events.findFirst({ where: eq(events.id, eId) });
  if (!event) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  return NextResponse.json(await generatorData(event, clan.id));
}
