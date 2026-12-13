import { NextResponse } from 'next/server';

import { setFollow, setFollowAlerts } from '@/lib/liveFollow';
import { FOLLOW_TOGGLES_PER_MIN } from '@/lib/liveFollowRules';
import { rateLimitByKey } from '@/lib/rate-limit';

const noStore = { 'Cache-Control': 'private, no-store' };

/** A follow change from a watch page or a streamer's offline page: {follow} or {alerts}, signed in, rate-limited per login. */
export async function followWrite(request: Request, userId: number | null, streamerId: number): Promise<NextResponse> {
  if (userId == null) return NextResponse.json({ error: 'Sign in to follow.' }, { status: 401, headers: noStore });
  if (!(await rateLimitByKey('live-follow-user', String(userId), { limit: FOLLOW_TOGGLES_PER_MIN, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const body = (await request.json().catch(() => null)) as { follow?: unknown; alerts?: unknown } | null;
  const r =
    typeof body?.follow === 'boolean'
      ? await setFollow(userId, streamerId, body.follow)
      : typeof body?.alerts === 'boolean'
        ? await setFollowAlerts(userId, streamerId, body.alerts)
        : ({ ok: false, status: 400, error: 'Say follow or alerts.' } as const);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
  return NextResponse.json(r.state, { headers: noStore });
}
