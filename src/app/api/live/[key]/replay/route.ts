import { NextResponse } from 'next/server';

import { streamWindow } from '@/lib/liveStream';
import { replaySoundModeOf } from '@/lib/notifyPrefsStore';

import { noStore, notFound, streamGate } from '../gate';

export const dynamic = 'force-dynamic';

/**
 * GET /api/live/:key/replay?from=&to= — a stretch of a live stream (epoch ms, at most 90 s) as one
 * replay, the shape /api/replays/:id answers. Never a tick newer than the streamer's delay allows,
 * whatever is asked: the cut is made here.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const g = await streamGate(request, 'live-replay', 30, params);
  if (g instanceof NextResponse) return g;
  const q = new URL(request.url).searchParams;
  const [w, sound] = await Promise.all([streamWindow(g.stream, Number(q.get('from') ?? 0), Number(q.get('to') ?? 0)), replaySoundModeOf(g.stream.userId)]);
  return w ? NextResponse.json({ ...w, sound }, { headers: noStore }) : notFound();
}
