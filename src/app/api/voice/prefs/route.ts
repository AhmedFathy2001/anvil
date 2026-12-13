import { NextResponse } from 'next/server';

import { noStore, voiceDroppedGate, voiceGate } from '@/lib/voice/voiceGate';
import { setVoicePrefs } from '@/lib/voice/voiceStore';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/voice/prefs {pcAck?, pcOn?, mutePcPublic?} — your voice choices, kept on your account so
 * they follow you to any device: the PC audio warning accepted (once), the PC audio switch as you
 * left it, and whether PC audio stays off public streams and replays others watch.
 */
export async function PATCH(request: Request) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await voiceGate(request, 'voice-prefs', 30);
  if (g instanceof NextResponse) return g;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Bad request' }, { status: 400, headers: noStore });
  const pick = (k: string) => (typeof body[k] === 'boolean' ? (body[k] as boolean) : undefined);
  const prefs = await setVoicePrefs(g.userId, { pcAck: pick('pcAck'), pcOn: pick('pcOn'), mutePcPublic: pick('mutePcPublic') });
  return NextResponse.json({ prefs }, { headers: noStore });
}
