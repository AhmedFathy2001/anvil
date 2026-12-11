import { NextResponse } from 'next/server';
import { and, eq, isNull, ne } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { MAX_SPLIT_PEOPLE } from '@/lib/clanPoints';
import { ledger, loadPointsConfig, seatPointTotals } from '@/lib/clanPointsDb';
import { confirmShare, openDropsFor, sharesToConfirm, skipOpenDrop, splitOpenDrop, splitsWaitingForStaff, splitTotals } from '@/lib/clanSplitsDb';
import { rateLimitByKey } from '@/lib/rate-limit';

/**
 * The signed-in member's own clan points and splits (lib/clanPoints), in this clan.
 *   GET   their points (inside the window and lifetime), latest awards, splits given and received,
 *         drops waiting on "who shared it?", shares waiting on their "Got my split", and their
 *         splits waiting for a moderator (no screenshot, lib/splitDropCheck)
 *   POST  { action: 'split', splitId, with: seatIds } | { action: 'skip', splitId } | { action: 'confirm', splitId }
 */
async function mySeats(clanId: number, playerId: number) {
  return db
    .select({ id: clanRoster.id, rsn: clanRoster.rsn, isPrimary: clanRoster.isPrimary })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.playerId, playerId), isNull(clanRoster.leftAt), ne(clanRoster.kind, 'event')));
}

export async function GET(request: Request) {
  const session = await verifyUser();
  const clan = await requireClanFromRequest(request).catch(() => null);
  if (!session?.playerId || !clan) return NextResponse.json({ on: false });
  const config = await loadPointsConfig(clan.id);
  if (!config.on) return NextResponse.json({ on: false });
  const seats = await mySeats(clan.id, session.playerId);
  if (!seats.length) return NextResponse.json({ on: false });
  const ids = seats.map((s) => s.id);
  const [totals, recent, splits, open, confirm, waiting] = await Promise.all([
    seatPointTotals(clan.id, ids, config.windowDays),
    ledger(clan.id, { seatIds: ids, limit: 15 }),
    splitTotals(clan.id, ids, 0),
    config.splits.on ? openDropsFor(clan.id, ids) : Promise.resolve([]),
    config.splits.on ? sharesToConfirm(clan.id, ids) : Promise.resolve([]),
    config.splits.on ? splitsWaitingForStaff(clan.id, ids) : Promise.resolve([]),
  ]);
  // Who they could have split with: the roster, only when there's a drop to split.
  const roster = open.length
    ? await db
        .select({ id: clanRoster.id, rsn: clanRoster.rsn })
        .from(clanRoster)
        .where(and(eq(clanRoster.clanId, clan.id), isNull(clanRoster.leftAt), ne(clanRoster.kind, 'event')))
        .orderBy(clanRoster.rsn)
    : [];
  const mine = new Set(ids);
  return NextResponse.json({
    on: true,
    windowDays: config.windowDays,
    thanks: config.thanks.on ? { perWeek: config.thanks.perWeek } : null,
    splitsOn: config.splits.on,
    seats: [...seats]
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
      .map((s) => ({ seatId: s.id, rsn: s.rsn, ...(totals.get(s.id) ?? { recent: 0, lifetime: 0 }), ...(splits.get(s.id) ?? { given: 0, givenGp: 0, got: 0 }) })),
    ledger: recent,
    open,
    confirm,
    waiting,
    roster: roster.filter((r) => !mine.has(r.id)),
    maxPeople: MAX_SPLIT_PEOPLE,
  });
}

export async function POST(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return NextResponse.json({ error: 'Not allowed from another site.' }, { status: 403 });
  const session = await verifyUser();
  if (!session?.userId || session.playerId == null) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const clan = await requireClanFromRequest(request).catch(() => null);
  if (!clan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const limit = await rateLimitByKey('clan-points', String(session.userId), { limit: 60, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many, slow down.' }, { status: 429 });
  const b = await request.json().catch(() => null);
  if (!Number.isInteger(b?.splitId)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const ids = (await mySeats(clan.id, session.playerId)).map((s) => s.id);
  if (!ids.length) return NextResponse.json({ error: 'You aren’t in this clan.' }, { status: 403 });
  if (b.action === 'confirm') return NextResponse.json({ ok: await confirmShare(clan.id, b.splitId, ids) });
  if (b.action === 'skip') return NextResponse.json({ ok: await skipOpenDrop(clan.id, b.splitId, ids) });
  if (b.action === 'split') {
    const withIds = Array.isArray(b.with) ? b.with.filter((n: unknown): n is number => Number.isInteger(n)) : [];
    const r = await splitOpenDrop(clan.id, b.splitId, ids, withIds);
    if (!r.ok) {
      const why = { gone: 'That drop is gone.', nobody: 'Pick who you split with.', too_many: `At most ${MAX_SPLIT_PEOPLE} people.`, self: 'Not your own other characters.', not_here: 'Everyone has to be in the clan.', too_small: 'Under the clan’s split value.', too_big: 'Too big for one drop.' }[r.why];
      return NextResponse.json({ error: why }, { status: 400 });
    }
    return NextResponse.json({ ok: true, share: r.share });
  }
  return NextResponse.json({ error: 'Bad request' }, { status: 400 });
}
