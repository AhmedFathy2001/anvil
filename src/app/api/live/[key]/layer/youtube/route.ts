import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { db } from '@/db';
import { replayStreams } from '@/db/schema';
import { youTubeVideoIdFrom } from '@/lib/liveLayer/channels';
import { rateLimitByKey } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

import { noStore, streamGate } from '../../gate';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/:key/layer/youtube { link } — the streamer names the YouTube live video of this stream
 * (a watch, youtu.be or /live/ link, or the bare id), so the stream page can embed it beside the Anvil
 * layer; { link: null } takes it away. YouTube's own API needs app verification, so this is how the page
 * knows which video is live. The streamer only (403 for their mods and everyone else). 200 { videoId }.
 */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-youtube', 20, params);
  if (g instanceof NextResponse) return g;
  if (g.userId == null) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (g.userId !== g.stream.userId) return NextResponse.json({ error: 'Only the streamer can change this.' }, { status: 403, headers: noStore });
  if (!(await rateLimitByKey('live-youtube-user', String(g.userId), { limit: 20, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const body = (await request.json().catch(() => null)) as { link?: unknown } | null;
  if (!body || !('link' in body)) return NextResponse.json({ error: 'Paste your YouTube live link.' }, { status: 400, headers: noStore });
  const videoId = body.link == null || body.link === '' ? null : youTubeVideoIdFrom(body.link);
  if (body.link != null && body.link !== '' && !videoId) return NextResponse.json({ error: 'That isn’t a YouTube video link.' }, { status: 400, headers: noStore });
  await db.update(replayStreams).set({ youtubeVideoId: videoId }).where(eq(replayStreams.id, g.stream.id));
  return NextResponse.json({ videoId }, { headers: noStore });
}
