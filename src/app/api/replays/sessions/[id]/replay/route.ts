import { NextResponse } from 'next/server';

import { replaySoundModeOf } from '@/lib/notifyPrefsStore';
import { sessionWindow } from '@/lib/replaySession';

import { noStore, notFound, sessionGate } from '../../gate';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/sessions/:id/replay?from=&to= — a stretch of your session (ms from its start, at
 * most 5 minutes; longer asks are cut to that) as one replay, the shape /api/replays/:id answers.
 * Only the chunks that reach the stretch are read, so a 4-hour session loads as fast as a clip.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await sessionGate(request, 'sessions-read', 60, params);
  if (g instanceof NextResponse) return g;
  const q = new URL(request.url).searchParams;
  const [w, sound] = await Promise.all([sessionWindow(g.userId, g.id, Number(q.get('from') ?? 0), Number(q.get('to') ?? 0)), replaySoundModeOf(g.userId)]);
  if (w === 'too-big') return NextResponse.json({ error: 'That stretch is too busy. Try a shorter one.' }, { status: 413, headers: noStore });
  return w ? NextResponse.json({ ...w.replay, sound }, { headers: noStore }) : notFound();
}
