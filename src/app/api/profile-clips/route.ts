import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { profileClipPage } from '@/lib/clipFeed';
import { parseProfileClipQuery, PROFILE_CLIPS_COUNT_CAP } from '@/lib/clipFeedRules';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const PER_IP = { limit: 60, windowMs: 60_000 };

/**
 * GET /api/profile-clips?account=&clan=&q=&kind=&before= — one page of a profile's Clips tab
 * (lib/clipFeed profileClipPage). Who may see what is decided per clip for the signed-in viewer, the
 * same as the profile and the play route; `clan` only narrows (a clan's view of its member).
 */
export async function GET(request: Request) {
  if (!(await rateLimit(request, 'profile-clips', PER_IP)).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const sp = new URL(request.url).searchParams;
  const accountId = Number(sp.get('account'));
  if (!Number.isInteger(accountId) || accountId <= 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const clanRaw = sp.get('clan');
  const clanId = clanRaw ? Number(clanRaw) : undefined;
  if (clanId !== undefined && (!Number.isInteger(clanId) || clanId <= 0)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const session = await verifyUser();
  const query = parseProfileClipQuery(sp);
  const page = await profileClipPage(
    accountId,
    session ? { playerId: session.playerId, userId: session.userId } : null,
    query,
    // Popular reads the whole (capped) list once and ranks it; Latest pages.
    { clanId, ...(query.sort === 'popular' ? { limit: PROFILE_CLIPS_COUNT_CAP } : {}) },
  );
  return NextResponse.json(page, { headers: { 'Cache-Control': 'private, no-store' } });
}
