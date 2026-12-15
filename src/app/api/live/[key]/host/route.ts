import { NextResponse } from 'next/server';

import { changeHost } from '@/lib/liveHost';
import { followStreamVisibility, setPublicReplay } from '@/lib/liveReplay';
import { notifyLiveRevoke } from '@/lib/liveStream';
import { setStreamTitle } from '@/lib/replayTitle';
import { rateLimitByKey } from '@/lib/rate-limit';

import { noStore, streamGate } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/:key/host {delayS?, visibility?}, {publicReplay} or {title} — the streamer changes their running stream's delay
 * (0 to 300 s) or who may watch, from the watch page's host bar. Signed in, the streamer only: their
 * mods and everyone else get 403 (lib/liveHost reads who they are and the stream's facts here, never
 * from the browser). A stream they can't see is the gate's same 404. 200 {visibility, delayS, path, raised}.
 * {title}: the stream's title (string, or null/empty to clear; lib/replayTitleRules), also after it ended: 200 {title}.
 */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-host', 20, params);
  if (g instanceof NextResponse) return g;
  if (g.userId == null) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimitByKey('live-host-user', String(g.userId), { limit: 20, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const body = await request.json().catch(() => null);
  // "Keep a public replay" (lib/liveReplay): its own change, also after the stream has ended.
  if (body && typeof body === 'object' && typeof (body as { publicReplay?: unknown }).publicReplay === 'boolean') {
    const p = await setPublicReplay(g.stream, g.userId, (body as { publicReplay: boolean }).publicReplay);
    if (!p.ok) return NextResponse.json({ error: p.error }, { status: p.status, headers: noStore });
    return NextResponse.json({ publicReplay: p.publicReplay }, { headers: noStore });
  }
  // The stream's title (lib/replayTitle): its own change, also after the stream has ended.
  if (body && typeof body === 'object' && 'title' in body) {
    const t = await setStreamTitle(g.stream, g.userId, (body as { title?: unknown }).title);
    if (!t.ok) return NextResponse.json({ error: t.error }, { status: t.status, headers: noStore });
    return NextResponse.json({ title: t.title }, { headers: noStore });
  }
  const r = await changeHost(g.stream, g.userId, body);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
  // A kept replay follows the stream's audience on every change: shared again with whoever may watch now, or private.
  if (r.visibility !== g.stream.visibility) {
    await followStreamVisibility(g.stream, r.visibility);
    // Pages on the push socket ask again now, under the new audience (the feed's gate).
    await notifyLiveRevoke([g.stream.id]);
  }
  return NextResponse.json({ visibility: r.visibility, delayS: r.delayS, path: r.path, raised: r.raised }, { headers: noStore });
}
