import { NextResponse } from 'next/server';
import { and, eq, isNull, ne } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster } from '@/db/schema';
import { verifyAdmin, verifyAdminOrModerator } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { cleanPointsConfig } from '@/lib/clanPoints';
import { award, ledger, loadPointsConfig, mutualThanksFlags, savePointsConfig, topHolders } from '@/lib/clanPointsDb';
import { decideSplit, recentSplits, removeSplit } from '@/lib/clanSplitsDb';

/**
 * Clan points and splits, for staff (lib/clanPoints).
 *   GET    the settings, the top holders, the latest awards, pairs who mostly thank each other, the
 *          latest splits, and the roster (to give points to)
 *   PUT    { config }                       admins: the settings
 *   POST   { seatId, points, reason }       staff give (or, negative, take back) points, reason required
 *   PATCH  { splitId, decision }            staff: approve or reject a split with no screenshot
 *                                           (lib/splitDropCheck), not one they're in
 *   DELETE { splitId }                      admins: remove a split that wasn't real
 */
export async function GET(request: Request) {
  const session = await verifyAdminOrModerator();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  const config = await loadPointsConfig(clan.id);
  const [top, recent, flags, splits, roster, isAdmin] = await Promise.all([
    topHolders(clan.id, config.windowDays),
    ledger(clan.id, { limit: 100 }),
    mutualThanksFlags(clan.id),
    recentSplits(clan.id),
    db
      .select({ id: clanRoster.id, rsn: clanRoster.rsn })
      .from(clanRoster)
      .where(and(eq(clanRoster.clanId, clan.id), isNull(clanRoster.leftAt), ne(clanRoster.kind, 'event')))
      .orderBy(clanRoster.rsn),
    verifyAdmin(),
  ]);
  return NextResponse.json({ config, top, ledger: recent, flags, splits, roster, isAdmin });
}

export async function PUT(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admins change the clan points settings.' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  const b = await request.json().catch(() => null);
  const config = cleanPointsConfig(b?.config);
  await savePointsConfig(clan.id, config);
  return NextResponse.json({ ok: true, config });
}

export async function POST(request: Request) {
  const session = await verifyAdminOrModerator();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  const b = await request.json().catch(() => null);
  const config = await loadPointsConfig(clan.id);
  const points = typeof b?.points === 'number' && Number.isFinite(b.points) ? Math.round(b.points) : 0;
  const reason = typeof b?.reason === 'string' ? b.reason.trim().slice(0, 300) : '';
  if (!Number.isInteger(b?.seatId)) return NextResponse.json({ error: 'Pick who.' }, { status: 400 });
  if (points === 0 || Math.abs(points) > config.staffMax) return NextResponse.json({ error: `Give between 1 and ${config.staffMax} points, or take that many back.` }, { status: 400 });
  if (!reason) return NextResponse.json({ error: 'Say why. It shows in the list.' }, { status: 400 });
  const [seat] = await db
    .select({ id: clanRoster.id, playerId: clanRoster.playerId })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clan.id), eq(clanRoster.id, b.seatId), isNull(clanRoster.leftAt), ne(clanRoster.kind, 'event')))
    .limit(1);
  if (!seat) return NextResponse.json({ error: 'They aren’t in the clan.' }, { status: 404 });
  // Not to yourself (any of your characters): another staff member gives you yours.
  if (seat.playerId != null && seat.playerId === session.playerId) return NextResponse.json({ error: 'Another staff member has to give you points.' }, { status: 403 });
  await award({ clanId: clan.id, seatId: seat.id, source: 'staff', ref: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, points, giverUserId: session.userId, reason });
  return NextResponse.json({ ok: true });
}

export async function PATCH(request: Request) {
  const session = await verifyAdminOrModerator();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  const b = await request.json().catch(() => null);
  const decision = b?.decision === 'approved' || b?.decision === 'rejected' ? b.decision : null;
  if (!Number.isInteger(b?.splitId) || !decision) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const r = await decideSplit(clan.id, b.splitId, decision, { userId: session.userId, playerId: session.playerId ?? null });
  if (!r.ok) {
    return r.why === 'own'
      ? NextResponse.json({ error: 'You’re in this split. Another moderator checks it.' }, { status: 403 })
      : NextResponse.json({ error: 'That split isn’t waiting for staff any more.' }, { status: 409 });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  if (!(await verifyAdmin())) return NextResponse.json({ error: 'Admins remove splits.' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  const b = await request.json().catch(() => null);
  if (!Number.isInteger(b?.splitId)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  return NextResponse.json({ ok: await removeSplit(clan.id, b.splitId) });
}
