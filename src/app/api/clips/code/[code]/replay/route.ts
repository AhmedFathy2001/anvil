import { NextResponse } from 'next/server';

import { parseReplay, replayOf } from '@/lib/clipReplay';
import { filterChatKinds } from '@/lib/chatShowRules';
import { recChatOf, replaySoundModeOf } from '@/lib/notifyPrefsStore';

import { codeGate, noStore, notFound } from '../gate';

export const dynamic = 'force-dynamic';

/** GET /api/clips/code/:code/replay — a stream clip's scene replay, the shape /api/replays/:id answers, to whoever may watch it. */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  const g = await codeGate(request, 'replay', params);
  if (g instanceof NextResponse) return g;
  const replay = await replayOf(g.clip.id);
  const parsed = replay ? parseReplay(replay.data) : null;
  if (!parsed) return notFound();
  // Only the chat its owner shows in recordings (lib/chatShowRules).
  const [sound, show] = await Promise.all([replaySoundModeOf(g.clip.ownerId), recChatOf(g.clip.ownerId)]);
  filterChatKinds(parsed.frames as unknown[], show);
  return NextResponse.json({ ...parsed, sound }, { headers: noStore });
}
