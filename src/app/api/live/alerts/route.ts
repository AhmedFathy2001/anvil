import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { setLiveAlerts } from '@/lib/liveFollow';
import { rateLimitByKey } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/** POST /api/live/alerts {on: boolean} — Settings, Notifications: go-live alerts for everyone this person follows. */
export async function POST(request: Request) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const session = await verifyUser().catch(() => null);
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  if (!(await rateLimitByKey('live-alerts', String(session.userId), { limit: 20, windowMs: 60_000 })).ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  const body = (await request.json().catch(() => null)) as { on?: unknown } | null;
  if (typeof body?.on !== 'boolean') return NextResponse.json({ error: 'Say on or off.' }, { status: 400 });
  await setLiveAlerts(session.userId, body.on);
  return NextResponse.json({ on: body.on });
}
