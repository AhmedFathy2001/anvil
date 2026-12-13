import { NextResponse } from 'next/server';

import { streamState } from '@/lib/liveStream';

import { noStore, streamGate } from './gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/live/:key?v=<viewer> — a live stream's state for its watch page, asked every few
 * seconds: how far it may be watched now (the delay applied here), whether it still runs, how many
 * watch. `v` is a random id the viewer's browser keeps, only to count viewers.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-state', 60, params);
  if (g instanceof NextResponse) return g;
  const v = new URL(request.url).searchParams.get('v');
  const viewer = v && /^[A-Za-z0-9_-]{8,40}$/.test(v) ? v : null;
  const state = await streamState(g.stream, { viewer, own: g.userId === g.stream.userId });
  return NextResponse.json(state, { headers: noStore });
}
