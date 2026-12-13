import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { publicClipFor } from '@/lib/clipFeed';
import { replayOf } from '@/lib/clipReplay';
import { rateLimit } from '@/lib/rate-limit';
import { bad, idParam, noStore, notFound, readCappedBytes, voiceDroppedGate, voiceGate } from '@/lib/voice/voiceGate';
import { VOICE_SEGMENT_MAX_BYTES, VOICE_TRACK_MAX_SEGMENTS } from '@/lib/voice/voiceRules';
import { segmentBytes, storeSegment } from '@/lib/voice/voiceStore';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string; seq: string }> };

const seqParam = (raw: string) => (/^\d{1,4}$/.test(raw) && Number(raw) < VOICE_TRACK_MAX_SEGMENTS ? Number(raw) : -1);

/**
 * PUT /api/voice/tracks/:id/segments/:seq — one recorded segment of your track: the Opus/WebM bytes
 * as the body (at most 5 MB), its tape span in X-From-Ms / X-To-Ms and the page's clock samples in
 * X-Voice-Clock (JSON). Only the track's owner; the span must sit inside its session. A retry of a
 * segment already held answers ok.
 */
export async function PUT(request: Request, { params }: Params) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await voiceGate(request, 'voice-upload', 20);
  if (g instanceof NextResponse) return g;
  const p = await params;
  const id = idParam(p.id);
  const seq = seqParam(p.seq);
  if (!id || seq < 0) return notFound();
  const ct = request.headers.get('content-type') ?? '';
  if (!/^audio\/webm\b/.test(ct)) return bad('Send audio/webm');
  const fromMs = Number(request.headers.get('x-from-ms'));
  const toMs = Number(request.headers.get('x-to-ms'));
  let clock: unknown = [];
  try {
    clock = JSON.parse(request.headers.get('x-voice-clock') ?? '[]');
  } catch {
    clock = [];
  }
  const body = await readCappedBytes(request, VOICE_SEGMENT_MAX_BYTES);
  if (!body) return bad('Segment too large', 413);
  const r = await storeSegment(g.userId, id, seq, body, { fromMs, toMs }, clock);
  return r.ok ? NextResponse.json({ ok: true, dup: r.dup }, { headers: noStore }) : bad(r.error, r.status);
}

/**
 * GET /api/voice/tracks/:id/segments/:seq?session=<id> | ?clip=<id> — one segment's bytes, for its
 * session's owner, or for whoever may see the clip it was copied to (PC audio only to the owner when
 * they keep it off public replays). Never cached: a kept copy would skip this check.
 */
export async function GET(request: Request, { params }: Params) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!(await rateLimit(request, 'voice-segment', { limit: 240, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const p = await params;
  const id = idParam(p.id);
  const seq = seqParam(p.seq);
  if (!id || seq < 0) return notFound();
  const q = new URL(request.url).searchParams;
  const viewer = await verifyUser().catch(() => null);
  let data: Buffer | null = null;
  const sessionId = idParam(q.get('session') ?? '');
  const clipId = idParam(q.get('clip') ?? '');
  if (sessionId) {
    if (!viewer?.userId) return notFound();
    data = await segmentBytes(id, seq, { sessionId, userId: viewer.userId });
  } else if (clipId) {
    const replay = await replayOf(clipId);
    if (!replay) return notFound();
    const owner = viewer?.userId === replay.userId;
    if (!owner && !(await publicClipFor(clipId, viewer ? { playerId: viewer.playerId, userId: viewer.userId } : null))) return notFound();
    data = await segmentBytes(id, seq, { clipId, ownerId: replay.userId, owner });
  }
  if (!data) return notFound();
  return new NextResponse(new Uint8Array(data), { headers: { 'Content-Type': 'audio/webm', ...noStore } });
}
