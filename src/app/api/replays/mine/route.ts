import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { myReplays } from '@/lib/replayStudio';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/** GET /api/replays/mine — your own clips that have a scene replay (what the studio stitches from). */
export async function GET(request: Request) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimit(request, `replays-mine:${session.userId}`, { limit: 30, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  return NextResponse.json({ replays: await myReplays(session.userId) }, { headers: noStore });
}
