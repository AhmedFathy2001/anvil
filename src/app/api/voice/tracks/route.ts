import { NextResponse } from 'next/server';

import { isVoiceKind } from '@/lib/voice/voiceRules';
import { bad, noStore, voiceDroppedGate, voiceGate } from '@/lib/voice/voiceGate';
import { createTrack, voicePrefs } from '@/lib/voice/voiceStore';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/voice/tracks {sessionId, kind, label?} — a new audio track on one of your recorded
 * sessions, for this run of the voice page: 200 {id}. PC audio only once you have accepted its warning.
 */
export async function POST(request: Request) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await voiceGate(request, 'voice-tracks', 20);
  if (g instanceof NextResponse) return g;
  const body = (await request.json().catch(() => null)) as { sessionId?: unknown; kind?: unknown; label?: unknown } | null;
  const sessionId = Number.isInteger(body?.sessionId) ? (body!.sessionId as number) : 0;
  if (!sessionId || !isVoiceKind(body?.kind)) return bad('Bad request');
  if (body.kind === 'pc' && !(await voicePrefs(g.userId)).pcAck) return bad('Turn PC audio on from the voice page first.', 403);
  const r = await createTrack(g.userId, sessionId, body.kind, typeof body.label === 'string' ? body.label : null);
  return r.ok ? NextResponse.json({ id: r.id }, { headers: noStore }) : bad(r.error, r.status);
}
