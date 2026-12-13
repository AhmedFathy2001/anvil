import { NextResponse } from 'next/server';

import { requireSecret } from '@/lib/env';
import { readLiveVisibility } from '@/lib/liveStreamRules';
import { signVoiceTicket, voiceTicketKey } from '@/lib/push/voiceTicket';
import { pushEnabled } from '@/lib/serverInfo';
import { voiceDroppedGate, voiceSocketUrl } from '@/lib/voice/voiceGate';
import { voicePrefs } from '@/lib/voice/voiceStore';

import { noStore, streamGate } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const KEY = voiceTicketKey(requireSecret('PLAYER_SESSION_SECRET', 'dev-player-secret'));

/**
 * GET /api/live/:key/voice — a watch page's pass to hear the stream's voice (push/server.ts): whoever
 * may watch the stream (its own gate) may hear it, behind the same delay. PC audio is left out of a
 * public stream when its streamer keeps it off public ones (their own page still hears it). 204 when
 * this deployment runs no push server or staff turned this streamer's live voice off.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!pushEnabled()) return new NextResponse(null, { status: 204, headers: noStore });
  const g = await streamGate(request, 'live-voice', 20, params);
  if (g instanceof NextResponse) return g;
  const prefs = await voicePrefs(g.stream.userId);
  if (prefs.blocked) return new NextResponse(null, { status: 204, headers: noStore });
  const own = g.userId === g.stream.userId;
  const pc = own || !(prefs.mutePcPublic && readLiveVisibility(g.stream.visibility) === 'public');
  const ticket = signVoiceTicket({ streamId: g.stream.id, role: 'listen', delayMs: g.stream.delayMs, pc }, KEY, Date.now());
  return NextResponse.json({ url: voiceSocketUrl(request), ticket }, { headers: noStore });
}
