import { NextResponse } from 'next/server';

import { filterChatKinds } from '@/lib/chatShowRules';
import { recChatOf } from '@/lib/notifyPrefsStore';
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
  const [w, show] = await Promise.all([sessionWindow(g.ownerId, g.id, Number(q.get('from') ?? 0), Number(q.get('to') ?? 0), g.access.range, true), recChatOf(g.ownerId)]);
  if (w === 'too-big') return NextResponse.json({ error: 'That stretch is too busy. Try a shorter one.' }, { status: 413, headers: noStore });
  // Only the chat its owner shows in recordings, as their switches stand now (lib/chatShowRules).
  if (w) filterChatKinds(w.replay.frames as unknown[], show);
  // The ticks before it (the plugins' memory, never drawn) shown to the same rules.
  if (w?.replay.lead) filterChatKinds(w.replay.lead as unknown[], show);
  return w ? NextResponse.json(w.replay, { headers: noStore }) : notFound();
}
