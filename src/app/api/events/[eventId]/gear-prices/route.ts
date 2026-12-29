import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { tiles } from '@/db/schema';
import { readableEventForRequest } from '@/lib/eventScope';
import { gearPricesShown } from '@/lib/gearPricesDb';
import { tileOpenTimes } from '@/lib/priceSnapshots';
import { isRaceHidden } from '@/lib/raceHideAhead';
import { tilesForViewer } from '@/lib/tilesForViewer';

/** The clan's own gear prices one tile is judged on (?tileId=), for anyone who may see the tile: name and gp, dearest first. */
export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const eId = parseInt((await params).eventId, 10);
  const event = await readableEventForRequest(request, eId);
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const tileId = Number(new URL(request.url).searchParams.get('tileId'));
  if (!Number.isInteger(tileId) || tileId <= 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const row = await db.query.tiles.findFirst({ where: and(eq(tiles.id, tileId), eq(tiles.eventId, eId)) });
  const [shown] = row ? await tilesForViewer(event, [row]) : [];
  if (!shown || isRaceHidden(shown)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const prices = await gearPricesShown(tileId, await tileOpenTimes([tileId]));
  return NextResponse.json({ prices: prices.map((p) => ({ id: p.id, name: p.name, gp: p.gp })) });
}
