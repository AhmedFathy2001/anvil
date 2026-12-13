import { NextResponse } from 'next/server';

import { pushEnabled } from '@/lib/serverInfo';
import { clipsBucket } from '@/lib/storage';
import { noStore, voiceDroppedGate, voiceGate } from '@/lib/voice/voiceGate';
import { voicePrefs, voiceTarget } from '@/lib/voice/voiceStore';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/voice/state — what the voice page (/live/voice) works with, asked every few seconds: your
 * stream running now (voice goes live with it) and the session recording now (voice is kept with it),
 * your voice choices, and whether this deployment can carry live voice and keep recordings.
 */
export async function GET(request: Request) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await voiceGate(request, 'voice-state', 40);
  if (g instanceof NextResponse) return g;
  const [target, prefs] = await Promise.all([voiceTarget(g.userId), voicePrefs(g.userId)]);
  return NextResponse.json({ ...target, prefs, push: pushEnabled(), storage: !!clipsBucket(), now: Date.now() }, { headers: noStore });
}
