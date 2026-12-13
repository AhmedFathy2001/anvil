import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { publicClipFor } from '@/lib/clipFeed';
import { replayOf } from '@/lib/clipReplay';
import { rateLimit } from '@/lib/rate-limit';
import { idParam, noStore, notFound, voiceDroppedGate } from '@/lib/voice/voiceGate';
import { clipVoice } from '@/lib/voice/voiceStore';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/:id/voice — a clip's voice tracks (cut from a recorded session with its audio):
 * its owner always, anyone else when they may see the clip, without PC audio when its owner keeps
 * that off public replays.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!(await rateLimit(request, 'replays-voice', { limit: 60, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const id = idParam((await params).id);
  if (!id) return notFound();
  const [viewer, replay] = await Promise.all([verifyUser().catch(() => null), replayOf(id)]);
  if (!replay) return notFound();
  const owner = viewer?.userId === replay.userId;
  if (!owner && !(await publicClipFor(id, viewer ? { playerId: viewer.playerId, userId: viewer.userId } : null))) return notFound();
  return NextResponse.json({ tracks: await clipVoice(id, replay.userId, owner), owner }, { headers: noStore });
}
