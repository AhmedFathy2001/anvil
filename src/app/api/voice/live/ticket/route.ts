import { NextResponse } from 'next/server';

import { requireSecret } from '@/lib/env';
import { signVoiceTicket, voiceTicketKey } from '@/lib/push/voiceTicket';
import { pushEnabled } from '@/lib/serverInfo';
import { bad, noStore, voiceDroppedGate, voiceGate, voiceSocketUrl } from '@/lib/voice/voiceGate';
import { ownLiveStream, voicePrefs } from '@/lib/voice/voiceStore';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const KEY = voiceTicketKey(requireSecret('PLAYER_SESSION_SECRET', 'dev-player-secret'));

/**
 * GET /api/voice/live/ticket — the voice page's pass to send your voice into your running stream
 * (push/server.ts, lib/push/voice): 200 {url, ticket, streamKey, delayMs}. 204 when this deployment runs
 * no push server, 404 when you aren't live, 403 when staff turned your live voice off.
 */
export async function GET(request: Request) {
  // Voice is dropped (lib/voice/voiceDropped): not there.
  const dropped = voiceDroppedGate();
  if (dropped) return dropped;
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!pushEnabled()) return new NextResponse(null, { status: 204 });
  const g = await voiceGate(request, 'voice-ticket', 20);
  if (g instanceof NextResponse) return g;
  const [live, prefs] = await Promise.all([ownLiveStream(g.userId), voicePrefs(g.userId)]);
  if (prefs.blocked) return bad('Your live voice has been turned off by Anvil staff.', 403);
  if (!live) return bad('You are not live right now.', 404);
  const ticket = signVoiceTicket({ streamId: live.id, role: 'send', delayMs: live.delayMs, pc: true }, KEY, Date.now());
  return NextResponse.json({ url: voiceSocketUrl(request), ticket, streamKey: live.key, delayMs: live.delayMs }, { headers: noStore });
}
