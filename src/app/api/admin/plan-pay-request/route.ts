import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { clanGrant } from '@/lib/clanGrants';
import { askToPay, dismissPayRequest } from '@/lib/planPayRequests';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';

/**
 * POST {} — an admin, treasurer or moderator who can't pay asks the owner to let them (lib/planPayRequests).
 * POST { dismiss: userId } — the OWNER dismisses that ask. Letting them pay goes through /api/admin/plan-payers.
 */
export async function POST(request: Request) {
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const limit = await rateLimit(request, `plan-pay-request:${session.userId}`, { limit: 10, windowMs: 60 * 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(limit) });
  const clan = await requireClanFromRequest(request);
  const grant = await clanGrant(clan.id, session.userId);
  if (!grant) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { dismiss?: unknown } | null;

  if (body?.dismiss !== undefined) {
    if (!grant.isOwner) return NextResponse.json({ error: 'Only the owner decides who pays for the plan.' }, { status: 403 });
    const userId = typeof body.dismiss === 'number' && Number.isInteger(body.dismiss) ? body.dismiss : null;
    if (userId == null) return NextResponse.json({ error: 'dismiss must be a user id' }, { status: 400 });
    await dismissPayRequest(clan.id, session.userId, userId);
    return NextResponse.json({ ok: true });
  }

  if (grant.isOwner) return NextResponse.json({ error: 'The owner can always pay.' }, { status: 400 });
  const res = await askToPay(clan.id, session.userId);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json({ ok: true, askedAt: res.askedAt });
}
