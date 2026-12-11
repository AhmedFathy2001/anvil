import { NextResponse } from 'next/server';
import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { gearHash } from '@/lib/rankGear';
import { ladderReqs } from '@/lib/rankLadders';
import { loadLadders, setMark } from '@/lib/rankLaddersDb';

// POST /api/ranks/gear { seatId, reqId, allow }
//
// The member's own consent to ONE gear check: the next bank the plugin sends for this character,
// read after now, is checked against this list (the one they were shown) and only the outcome kept.
// Allowing again later is a new consent; changing the list needs one too. allow:false withdraws it.
export async function POST(request: Request) {
  const session = await verifyUser();
  if (!session?.userId || session.playerId == null) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const clan = await requireClanFromRequest(request).catch(() => null);
  const b = await request.json().catch(() => null);
  if (!clan || !Number.isInteger(b?.seatId) || typeof b?.reqId !== 'string') return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  // Their own character in this clan only.
  const [seat] = await db
    .select({ id: clanRoster.id })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clan.id), eq(clanRoster.id, b.seatId), eq(clanRoster.playerId, session.playerId), isNull(clanRoster.leftAt)))
    .limit(1);
  if (!seat) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const req = (await loadLadders(clan.id)).flatMap(ladderReqs).find((r) => r.id === b.reqId && r.type === 'gear');
  if (!req?.gear) return NextResponse.json({ error: 'That check is gone.' }, { status: 404 });
  const key = `gearok:${req.id}`;
  if (b.allow === true) await setMark(clan.id, seat.id, key, JSON.stringify({ at: new Date().toISOString(), h: gearHash(req.gear) }), session.userId);
  else await setMark(clan.id, seat.id, key, null, session.userId);
  return NextResponse.json({ ok: true });
}
