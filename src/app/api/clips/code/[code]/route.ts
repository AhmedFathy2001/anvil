import { NextResponse } from 'next/server';

import { deleteLiveClip, liveClipName, recutLiveClip, renameLiveClip } from '@/lib/liveClips';
import { clipPath, readClipLength } from '@/lib/liveViewerRules';
import { rateLimitByKey } from '@/lib/rate-limit';

import { codeGate, noStore } from './gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET    /api/clips/code/:code — a stream clip's card and what this viewer may do with it.
 * PATCH  /api/clips/code/:code {length?: 30|45|60, title?} — length: the one who clipped it in the
 *        minutes after, or its editors; title: its editors (the streamer and their mods) only.
 * DELETE /api/clips/code/:code — the streamer only.
 * Every write checks the rights here, whatever the page showed.
 */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await codeGate(request, 'read', params);
  if (g instanceof NextResponse) return g;
  const c = g.clip;
  return NextResponse.json(
    {
      code: c.code,
      path: clipPath(c.code, c.rsn),
      title: liveClipName(c),
      rsn: c.rsn,
      clippedBy: c.clipperName,
      createdAt: c.createdAt.toISOString(),
      ticks: c.ticks,
      visibility: c.visibility,
      rights: g.rights,
    },
    { headers: noStore },
  );
}

async function writeGate(request: Request, params: Promise<{ code: string }>) {
  const g = await codeGate(request, 'write', params);
  if (g instanceof NextResponse) return g;
  if (g.userId == null) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimitByKey('clip-write', String(g.userId), { limit: 20, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  return g;
}

export async function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await writeGate(request, params);
  if (g instanceof NextResponse) return g;
  const body = (await request.json().catch(() => null)) as { length?: unknown; title?: unknown } | null;
  if (!body || (body.length === undefined && body.title === undefined)) return NextResponse.json({ error: 'Nothing to change.' }, { status: 400, headers: noStore });
  if (body.title !== undefined) {
    if (!g.rights.edit) return NextResponse.json({ error: 'Only the streamer and their mods can edit this clip.' }, { status: 403, headers: noStore });
    if (body.title !== null && typeof body.title !== 'string') return NextResponse.json({ error: 'A title is words.' }, { status: 400, headers: noStore });
    await renameLiveClip(g.clip.id, body.title as string | null);
  }
  if (body.length !== undefined) {
    const length = readClipLength(body.length);
    if (!length) return NextResponse.json({ error: 'Pick 30, 45 or 60 seconds.' }, { status: 400, headers: noStore });
    const r = await recutLiveClip(g.clip, g.rights, length);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
    return NextResponse.json({ clip: r.clip }, { headers: noStore });
  }
  return NextResponse.json({ ok: true }, { headers: noStore });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ code: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await writeGate(request, params);
  if (g instanceof NextResponse) return g;
  if (!g.rights.remove) return NextResponse.json({ error: 'Only the streamer can delete this clip.' }, { status: 403, headers: noStore });
  const gone = await deleteLiveClip(g.clip.id, g.userId!);
  return gone ? NextResponse.json({ ok: true }, { headers: noStore }) : NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
}
