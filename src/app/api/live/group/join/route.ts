import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { joinWith } from '@/lib/liveGroup';
import { rateLimitByKey } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/**
 * POST /api/live/group/join {userId} — "Join group with X": only while your tape and theirs share a party or
 * instance (lib/liveGroup joinWith). Accepts their ask, or asks them into your group; they still say yes.
 */
export async function POST(request: Request) {
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const session = await verifyUser().catch(() => null);
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimitByKey('live-group-write', String(session.userId), { limit: 20, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const body = (await request.json().catch(() => null)) as { userId?: unknown } | null;
  const other = body?.userId;
  if (typeof other !== 'number' || !Number.isSafeInteger(other) || other <= 0) return NextResponse.json({ error: 'Say who.' }, { status: 400, headers: noStore });
  const r = await joinWith(session.userId, other, viewerIsClanInsider);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
  return NextResponse.json({ key: r.key }, { headers: noStore });
}
