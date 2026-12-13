import { NextResponse } from 'next/server';

import { replaySoundModeOf } from '@/lib/notifyPrefsStore';
import { sessionWindow } from '@/lib/replaySession';

import { noStore, notFound, recordingGate } from '../../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/sessions/:id/replay?from=&to= — a stretch of a recording you may watch (lib/recordingRules) (ms from its start, at
 * most 5 minutes; longer asks are cut to that) as one replay, the shape /api/replays/:id answers.
 * Only the chunks that reach the stretch are read, so a 4-hour session loads as fast as a clip.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-read', 60, params, 'watch');
  if (g instanceof NextResponse) return g;
  const q = new URL(request.url).searchParams;
  const [w, sound] = await Promise.all([sessionWindow(g.ownerId, g.id, Number(q.get('from') ?? 0), Number(q.get('to') ?? 0)), replaySoundModeOf(g.ownerId)]);
  if (w === 'too-big') return NextResponse.json({ error: 'That stretch is too busy. Try a shorter one.' }, { status: 413, headers: noStore });
  return w ? NextResponse.json({ ...w.replay, sound }, { headers: noStore }) : notFound();
}
