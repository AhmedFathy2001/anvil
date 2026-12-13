import { NextResponse } from 'next/server';

import { requireSecret } from '@/lib/env';
import { recordingApiGate } from '@/lib/recordingSwitch';
import { signStreamTicket, streamTicketKey } from '@/lib/push/streamTicket';
import { readLiveVisibility } from '@/lib/liveStreamRules';
import { pushEnabled } from '@/lib/serverInfo';
import { voiceSocketUrl } from '@/lib/voice/voiceGate';

import { noStore, streamGate } from '../gate';

export const dynamic = 'force-dynamic';

const KEY = streamTicketKey(requireSecret('PLAYER_SESSION_SECRET', 'dev-player-secret'));

/**
 * GET /api/live/:key/push — a watch page's pass onto the stream's room on the push socket (push/server.ts,
 * lib/push/liveRoom), so it hears each batch as it passes the delay instead of asking the feed every half
 * second. Exactly the feed's checks (the recording switch, then the stream's own gate: who may watch it);
 * the socket lives a few minutes at most, then the page asks here again. 204 when this deployment runs no
 * push server: the page keeps asking the feed.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!pushEnabled()) return new NextResponse(null, { status: 204, headers: noStore });
  const g = await streamGate(request, 'live-push', 20, params);
  if (g instanceof NextResponse) return g;
  const ticket = signStreamTicket(
    { streamId: g.stream.id, owner: g.userId === g.stream.userId, delayMs: g.stream.delayMs, visibility: readLiveVisibility(g.stream.visibility), clanId: g.stream.clanId },
    KEY,
    Date.now(),
  );
  return NextResponse.json({ url: voiceSocketUrl(request), ticket }, { headers: noStore });
}
