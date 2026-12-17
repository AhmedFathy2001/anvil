import { NextResponse } from 'next/server';

import { requireClan } from '@/lib/clanContext';
import { verifyAdmin, verifyUser } from '@/lib/auth';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';
import { endGuestSpot, eventOnlyGuests } from '@/lib/guestRulesDb';

// "Guests who only came for events" on the Guests tab (lib/guestRulesDb). GET lists them; POST
// { seatId } ends one guest spot, POST { all: true } ends every one listed. Each becomes an event
// player of their latest event, so they stay in Past viewers / Event players with Make guest.
//
// ADMIN, like the rest of the Guests tab: it decides who stays with the clan.

export async function GET() {
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const clan = await requireClan();
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ guests: await eventOnlyGuests(clan.id) });
}

export async function POST(request: Request) {
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const clan = await requireClan();
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const actor = await verifyUser();
  const body = (await request.json().catch(() => null)) as { seatId?: unknown; all?: unknown } | null;
  if (body?.all === true) {
    const guests = await eventOnlyGuests(clan.id);
    let ended = 0;
    for (const g of guests) {
      const r = await endGuestSpot(clan.id, g.seatId, actor?.userId ?? null);
      if (r.ok) ended++;
    }
    return NextResponse.json({ ok: true, ended });
  }
  const seatId = Number(body?.seatId);
  if (!Number.isInteger(seatId) || seatId <= 0) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const r = await endGuestSpot(clan.id, seatId, actor?.userId ?? null);
  return r.ok ? NextResponse.json({ ok: true, ended: 1 }) : NextResponse.json({ error: r.error }, { status: 400 });
}
