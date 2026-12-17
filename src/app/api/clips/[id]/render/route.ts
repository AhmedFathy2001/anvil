import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { clipReplays, clips } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { publicClipFor } from '@/lib/clipFeed';
import { queueClipRender, renderMedia } from '@/lib/clipRenders';
import { renderFileName } from '@/lib/clipRenderRules';
import { clipLabel, parseClipMoments } from '@/lib/clipRules';
import { clipStorageGate } from '@/lib/clipStorage';
import { rateLimit } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
const idOf = (raw: string) => (/^\d{1,10}$/.test(raw) && Number(raw) > 0 && Number(raw) <= 2_147_483_647 ? Number(raw) : 0);

/** A rough size for the storage check before asking: 15 s at the render's bitrate. */
const EXPECTED_BYTES = 8 * 1024 * 1024;

/**
 * GET /api/clips/:id/render — a clip's replay video (lib/clipRenders), as a redirect to a 10-minute
 * signed link to the private bucket; `?download=1` saves it under the moment's name. Who may watch it
 * is who may watch the clip (lib/clipFeed publicClipFor), and its owner always (their unposted clips
 * too). Not allowed, not there and not drawn yet answer alike.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!(await rateLimit(request, 'clips-play', { limit: 60, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const id = idOf((await params).id);
  if (!id) return notFound();
  const session = await verifyUser();
  const own = session?.userId ? await db.query.clips.findFirst({ where: eq(clips.id, id), columns: { userId: true, moments: true, title: true } }) : null;
  const clip = own && own.userId === session?.userId ? own : await publicClipFor(id, session ? { playerId: session.playerId, userId: session.userId } : null);
  if (!clip) return notFound();
  const download = new URL(request.url).searchParams.get('download') === '1';
  const media = await renderMedia(id, download ? { download: renderFileName(id, clip.title || clipLabel(parseClipMoments(clip.moments))) } : {});
  if (!media) return notFound();
  return NextResponse.redirect(media.url, { status: 302, headers: { 'Cache-Control': 'private, max-age=300' } });
}

/**
 * POST /api/clips/:id/render — its owner asks for the clip's replay video from the clip board: queued
 * for the render worker (lib/clipRenders queueClipRender). 202 queued (or already there), 404 not
 * theirs or no scene replay, 507 their clip storage has no room for it.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimit(request, `clip-render-ask:${session.userId}`, { limit: 10, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const id = idOf((await params).id);
  if (!id) return notFound();
  const clip = await db.query.clips.findFirst({ where: eq(clips.id, id), columns: { userId: true, removedAt: true } });
  if (!clip || clip.userId !== session.userId || clip.removedAt) return notFound();
  const tape = await db.query.clipReplays.findFirst({ where: eq(clipReplays.clipId, id), columns: { uploadedAt: true } });
  if (!tape?.uploadedAt) return notFound();
  const gate = await clipStorageGate(session.userId, EXPECTED_BYTES);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: 507, headers: noStore });
  const r = await queueClipRender(id, 'request');
  if (!r.ok) return r.why === 'no-store' || r.why === 'off' ? NextResponse.json({ error: 'Replay videos aren’t available here yet.' }, { status: 503, headers: noStore }) : notFound();
  return NextResponse.json({ ok: true, queued: r.fresh }, { status: 202, headers: noStore });
}
