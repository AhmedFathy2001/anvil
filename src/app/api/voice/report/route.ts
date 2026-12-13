import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { publicClipFor } from '@/lib/clipFeed';
import { mayWatch, streamByKey } from '@/lib/liveStream';
import { rateLimit, rateLimitByKey } from '@/lib/rate-limit';
import { bad, noStore, voiceDroppedGate } from '@/lib/voice/voiceGate';
import { readVoiceReport } from '@/lib/voice/voiceRules';
import { recordVoiceReport, trackOwner } from '@/lib/voice/voiceStore';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const HOUR = 3_600_000;

/**
 * POST /api/voice/report {trackId | streamKey, kind, atMs?, reason, note?} — "Report this audio" on a
 * replay's voice track or a live stream's voice. Signed in; only audio this viewer could hear; a few
 * an hour. Staff see it at /staff/voice-reports and can mute or delete the track or turn the
 * streamer's live voice off.
 */
export async function POST(request: Request) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const session = await verifyUser();
  if (!session?.userId) return bad('Sign in to report this.', 401);
  const limited = bad('Thanks, you have sent a few already. Try again later.', 429);
  if (!(await rateLimit(request, 'voice-report-ip', { limit: 20, windowMs: HOUR })).ok) return limited;
  if (!(await rateLimitByKey('voice-report-hour', String(session.userId), { limit: 6, windowMs: HOUR })).ok) return limited;
  const parsed = readVoiceReport(await request.json().catch(() => null));
  if ('error' in parsed) return bad(parsed.error);
  let ownerId: number | null = null;
  let streamId: number | null = null;
  if (parsed.trackId) {
    const t = await trackOwner(parsed.trackId);
    if (!t) return bad('Not found', 404);
    const mine = t.userId === session.userId;
    const visible = mine || (t.clipId != null && (await publicClipFor(t.clipId, { playerId: session.playerId, userId: session.userId })));
    if (!visible) return bad('Not found', 404);
    ownerId = t.userId;
  } else if (parsed.streamKey) {
    const s = await streamByKey(parsed.streamKey);
    if (!s || !(await mayWatch(s, session.userId, viewerIsClanInsider))) return bad('Not found', 404);
    ownerId = s.userId;
    streamId = s.id;
  }
  if (ownerId == null) return bad('Not found', 404);
  await recordVoiceReport(session.userId, { trackId: parsed.trackId, streamId, ownerId, kind: parsed.kind, atMs: parsed.atMs, reason: parsed.reason, note: parsed.note });
  return NextResponse.json({ ok: true }, { headers: noStore });
}
