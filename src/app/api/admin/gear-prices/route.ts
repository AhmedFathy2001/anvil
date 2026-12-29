import { NextResponse } from 'next/server';

import { db } from '@/db';
import { clanAuditLog } from '@/db/schema';
import { verifyAdmin, verifyUser } from '@/lib/auth';
import { searchGear } from '@/lib/bannedGear';
import { requireClan } from '@/lib/clanContext';
import { eventForRequest } from '@/lib/eventScope';
import { type GearPrice, parseGearPriceInput } from '@/lib/gearPrices';
import { currentGearPrices, saveGearPrices } from '@/lib/gearPricesDb';
import { resolveGearPrice, suggestedGearPrices } from '@/lib/gearPricesResolve';

// The clan's own gear prices (lib/gearPrices), or one event's with ?eventId=. `q` searches gear by
// name and `pick` is one item with every form its price covers. A save is a new version: tiles
// already open keep the prices they opened on.

/** The event asked for, null for the clan's list, or false when it isn't this clan's. */
async function eventOf(request: Request): Promise<number | null | false> {
  const raw = new URL(request.url).searchParams.get('eventId');
  if (raw == null) return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) return false;
  return (await eventForRequest(request, id)) ? id : false;
}

export async function GET(request: Request) {
  const clan = await requireClan();
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const q = params.get('q')?.trim() ?? '';
  if (q.length >= 2) return NextResponse.json({ items: searchGear(q.slice(0, 60), 10) });
  if (params.has('pick')) {
    const item = resolveGearPrice({ id: Number(params.get('pick')), gp: 0 });
    return item ? NextResponse.json({ item }) : NextResponse.json({ error: 'Only gear can have a price.' }, { status: 400 });
  }
  const eventId = await eventOf(request);
  if (eventId === false) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({
    prices: await currentGearPrices(clan.id, eventId),
    // An event starts from the clan's list; the clan's starts from Anvil's suggestions.
    ...(eventId != null ? { clan: await currentGearPrices(clan.id, null) } : { suggested: suggestedGearPrices() }),
  });
}

export async function PUT(request: Request) {
  const clan = await requireClan();
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const eventId = await eventOf(request);
  if (eventId === false) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { prices?: unknown } | null;
  const parsed = parseGearPriceInput(body?.prices);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const prices: GearPrice[] = [];
  for (const p of parsed.prices) {
    const r = resolveGearPrice(p);
    if (!r) return NextResponse.json({ error: 'Only gear can have a price: one of the items isn’t gear.' }, { status: 400 });
    prices.push(r);
  }
  const before = await currentGearPrices(clan.id, eventId);
  const short = (l: GearPrice[]) => JSON.stringify(l.map((p) => ({ id: p.id, name: p.name, gp: p.gp })));
  if (short(before) !== short(prices)) {
    await saveGearPrices(clan.id, eventId, prices);
    const actor = await verifyUser();
    await db.insert(clanAuditLog).values({
      clanId: clan.id,
      eventType: 'gear_prices_changed',
      oldValue: short(before),
      newValue: short(prices),
      actorUserId: actor?.userId ?? null,
      notes: eventId != null ? `Gear prices saved for event ${eventId}` : 'Gear prices saved',
    });
  }
  return NextResponse.json({ prices });
}
