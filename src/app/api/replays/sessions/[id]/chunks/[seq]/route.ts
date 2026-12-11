import { NextResponse } from 'next/server';

import { replaySoundModeOf } from '@/lib/notifyPrefsStore';
import { sessionChunk } from '@/lib/replaySession';
import { SESSION_MAX_CHUNKS } from '@/lib/replaySessionRules';

import { notFound, sessionGate } from '../../../gate';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/sessions/:id/chunks/:seq — one stored chunk of your session, as stored: gzipped
 * replay JSON sent as plain bytes (not as a Content-Encoding, which the proxies in front rewrite),
 * the owner's sound choice in X-Replay-Sound. The session player (lib/studio/sessionBuffer) fetches
 * the chunks around its playhead and decodes them off the page's thread. A chunk never changes once
 * stored, so the browser may keep it a while. More per minute than the window read: a few seeks fetch
 * a few chunks each.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; seq: string }> }) {
  const g = await sessionGate(request, 'sessions-chunk', 240, params);
  if (g instanceof NextResponse) return g;
  const raw = (await params).seq;
  const seq = /^\d{1,4}$/.test(raw) ? Number(raw) : -1;
  if (seq < 0 || seq >= SESSION_MAX_CHUNKS) return notFound();
  const [data, sound] = await Promise.all([sessionChunk(g.userId, g.id, seq), replaySoundModeOf(g.userId)]);
  if (!data) return notFound();
  return new NextResponse(new Uint8Array(data), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Cache-Control': 'private, max-age=3600',
      'X-Replay-Sound': sound,
    },
  });
}
