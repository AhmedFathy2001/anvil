import { NextResponse } from 'next/server';

import { followWrite } from '../../followWrite';
import { streamGate } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/:key/follow {follow?: boolean, alerts?: boolean} — follow the streamer of a stream this
 * viewer may watch (or unfollow), or switch their go-live alert. Signed in. 200 {following, alerts, followers}.
 */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-follow', 30, params);
  if (g instanceof NextResponse) return g;
  return followWrite(request, g.userId, g.stream.userId);
}
