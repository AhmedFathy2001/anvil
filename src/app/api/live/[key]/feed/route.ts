import { NextResponse } from 'next/server';

import { streamFeed } from '@/lib/liveStream';
import { readCursor } from '@/lib/liveStreamRules';
import { replaySoundModeOf } from '@/lib/notifyPrefsStore';

import { noStore, streamGate } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/live/:key/feed?seq=&after=&v= — the live feed a watch page polls about every 1.2 s.
 * Without a cursor (`seq`, `after`: the batch and tick it reached) it joins: the few seconds just
 * behind the delayed edge as one replay. With one, only the ticks since, from the batches after it.
 * Never a tick newer than the streamer's delay allows: the cut is made here. `v` (sent now and then)
 * counts the viewer.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-feed', 150, params);
  if (g instanceof NextResponse) return g;
  const q = new URL(request.url).searchParams;
  const v = q.get('v');
  const viewer = v && /^[A-Za-z0-9_-]{8,40}$/.test(v) ? v : null;
  const cursor = readCursor(q.get('seq'), q.get('after'));
  const feed = await streamFeed(g.stream, { cursor, viewer });
  const sound = feed.join ? await replaySoundModeOf(g.stream.userId) : undefined;
  return NextResponse.json(feed.join ? { ...feed, join: { ...feed.join, sound } } : feed, { headers: noStore });
}
