import { NextResponse } from 'next/server';

import { deleteSessionVoice, sessionVoice, voiceBytes } from '@/lib/voice/voiceStore';

import { noStore, sessionGate } from '../../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';
import { voiceDroppedGate } from '@/lib/voice/voiceGate';

export const dynamic = 'force-dynamic';

/** GET /api/replays/sessions/:id/voice — your session's voice tracks and their segments (tape ms), and the bytes they hold. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await sessionGate(request, 'sessions-read', 60, params);
  if (g instanceof NextResponse) return g;
  const [tracks, bytes] = await Promise.all([sessionVoice(g.userId, g.id), voiceBytes({ userId: g.userId, sessionId: g.id })]);
  return NextResponse.json({ tracks, bytes }, { headers: noStore });
}

/** DELETE /api/replays/sessions/:id/voice — deletes the session's audio now; the replay stays. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await sessionGate(request, 'sessions-write', 20, params);
  if (g instanceof NextResponse) return g;
  return NextResponse.json({ ok: true, tracks: await deleteSessionVoice(g.userId, g.id) }, { headers: noStore });
}
