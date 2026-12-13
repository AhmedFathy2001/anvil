import { NextResponse } from 'next/server';

import { clipFromStream } from '@/lib/liveClips';
import { readClipLength } from '@/lib/liveViewerRules';
import { rateLimitByKey } from '@/lib/rate-limit';

import { noStore, streamGate } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/:key/clip {at, length} — "Clip this": keeps `length` seconds (30, 45 or 60) of the
 * stream ending at `at` (epoch ms, where the viewer's picture was) as the streamer's clip, credited
 * to the viewer. Only a viewer who may watch the stream (its visibility); never a tick newer than the
 * delay, never older than the watch page holds (lib/liveViewerRules clipStretch); rate-limited per
 * person and per stream. 200 { clip: {id, code, path, lengthS, at}, path }: a public stream's clip has
 * a short readable path under the streamer's name, any other a long unguessable code.
 */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-clip', 20, params);
  if (g instanceof NextResponse) return g;
  if (g.userId == null) return NextResponse.json({ error: 'Sign in to clip.' }, { status: 401, headers: noStore });
  if (!(await rateLimitByKey('live-clip-user', String(g.userId), { limit: 10, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const body = (await request.json().catch(() => null)) as { at?: unknown; length?: unknown } | null;
  const length = readClipLength(body?.length ?? 30);
  const at = typeof body?.at === 'number' ? body.at : NaN;
  if (!length || !Number.isFinite(at)) return NextResponse.json({ error: 'Pick 30, 45 or 60 seconds.' }, { status: 400, headers: noStore });
  const r = await clipFromStream(g.stream, g.userId, at, length);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
  return NextResponse.json({ clip: r.clip, path: r.clip.path }, { headers: noStore });
}
