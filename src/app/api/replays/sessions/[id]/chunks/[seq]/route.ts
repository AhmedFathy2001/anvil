import { NextResponse } from 'next/server';

import { recChatOf, replaySoundModeOf } from '@/lib/notifyPrefsStore';
import { sessionChunk, shownChunk } from '@/lib/replaySession';
import { SESSION_MAX_CHUNKS } from '@/lib/replaySessionRules';

import { noStore, notFound, recordingGate } from '../../../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/sessions/:id/chunks/:seq — one stored chunk of a recording you may watch (lib/recordingRules), as stored: gzipped
 * replay JSON sent as plain bytes (not as a Content-Encoding, which the proxies in front rewrite),
 * the owner's sound choice in X-Replay-Sound. The session player (lib/studio/sessionBuffer) fetches
 * the chunks around its playhead and decodes them off the page's thread, holding them itself. Not kept
 * by the browser (as the other session routes): a cached copy would answer without this rights check,
 * to whoever signs in next on that browser or after the session is deleted. More per minute than the
 * window read: a few seeks fetch a few chunks each.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; seq: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-chunk', 240, params, 'watch');
  if (g instanceof NextResponse) return g;
  const raw = (await params).seq;
  const seq = /^\d{1,4}$/.test(raw) ? Number(raw) : -1;
  if (seq < 0 || seq >= SESSION_MAX_CHUNKS) return notFound();
  const [stored, sound, show] = await Promise.all([sessionChunk(g.ownerId, g.id, seq, g.access.range), replaySoundModeOf(g.ownerId), g.access.rights.owner ? null : recChatOf(g.ownerId)]);
  if (!stored) return notFound();
  // Anyone but its owner: only the chat its owner shows in recordings as their switches stand now, as the window
  // read gives it (lib/chatShowRules); the stored copy was scrubbed by them as it came.
  const data = show ? shownChunk(stored, show) : stored;
  return new NextResponse(new Uint8Array(data), {
    headers: {
      'Content-Type': 'application/octet-stream',
      ...noStore,
      'X-Replay-Sound': sound,
    },
  });
}
