import { NextResponse } from 'next/server';

import { parseReplay, replayOf } from '@/lib/clipReplay';
import { partyOnly } from '@/lib/replay3d/privacy';
import { replaySoundModeOf } from '@/lib/notifyPrefsStore';

import { codeGate, noStore, notFound } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/** GET /api/clips/code/:code/replay — a stream clip's scene replay, the shape /api/replays/:id answers, to whoever may watch it. */
export async function GET(request: Request, { params }: { params: Promise<{ code: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await codeGate(request, 'replay', params);
  if (g instanceof NextResponse) return g;
  const replay = await replayOf(g.clip.id);
  const parsed = replay ? parseReplay(replay.data) : null;
  if (!parsed) return notFound();
  // Party members (older tapes) go as the in-party flag only.
  partyOnly(parsed.frames as unknown[]);
  return NextResponse.json({ ...parsed, sound: await replaySoundModeOf(g.clip.ownerId) }, { headers: noStore });
}
