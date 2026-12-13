import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { mayWatch, streamByKey, streamState } from '@/lib/liveStream';
import { isStreamKey } from '@/lib/liveStreamRules';
import { recordingApiGate } from '@/lib/recordingSwitch';

/**
 * GET /api/activity/live?key=<stream key>
 *
 * One live stream's state for the Activity's player (components/live/LivePlayer), on the same rule
 * as its watch page (app/live/[key]): only to someone who may watch it, and the same 404 otherwise.
 */
export async function GET(request: Request) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const key = new URL(request.url).searchParams.get('key') ?? '';
  if (!isStreamKey(key)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const stream = await streamByKey(key);
  const viewer = await verifyUser().catch(() => null);
  const userId = viewer?.userId ?? null;
  if (!stream || !(await mayWatch(stream, userId, viewerIsClanInsider))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(await streamState(stream, { viewer: null, own: userId === stream.userId }));
}
