import { NextResponse } from 'next/server';

import { idParam, noStore, notFound, voiceDroppedGate, voiceGate } from '@/lib/voice/voiceGate';
import { deleteTrack } from '@/lib/voice/voiceStore';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/** DELETE /api/voice/tracks/:id — deletes one of your audio tracks now (the replay stays). */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await voiceGate(request, 'voice-write', 30);
  if (g instanceof NextResponse) return g;
  const id = idParam((await params).id);
  if (!id) return notFound();
  return (await deleteTrack(g.userId, id)) ? NextResponse.json({ ok: true }, { headers: noStore }) : notFound();
}
