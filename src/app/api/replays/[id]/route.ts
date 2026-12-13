import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { publicClipFor } from '@/lib/clipFeed';
import { parseReplay, replayOf } from '@/lib/clipReplay';
import { partyOnly } from '@/lib/replay3d/privacy';
import { rightsFor, streamClipById } from '@/lib/liveClips';
import { mayEditSessionClip } from '@/lib/recordingAccess';
import { filterChatKinds } from '@/lib/chatShowRules';
import { recChatOf, replaySoundModeOf } from '@/lib/notifyPrefsStore';
import { rateLimit } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/:id — a clip's scene replay as JSON (stored gzipped, sent as is). Its owner may
 * always load it; anyone else only when they may see the clip itself (lib/clipFeed publicClipFor).
 * Not allowed and not there answer alike. `sound` carries the owner's choice of how it sounds
 * (lib/clipRules ReplaySoundMode), the default for whoever watches.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!(await rateLimit(request, 'replays-load', { limit: 60, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return notFound();
  const [session, replay] = await Promise.all([verifyUser(), replayOf(id)]);
  if (!replay) return notFound();
  const mine = session?.userId === replay.userId;
  if (!mine && !(await mayLoad(id, session ? { playerId: session.playerId, userId: session.userId } : null))) return notFound();
  // Unpacked here: a hand-set Content-Encoding doesn't survive the proxies in front of the site.
  const parsed = parseReplay(replay.data);
  if (!parsed) return notFound();
  // Party members (older tapes) go as the in-party flag only.
  partyOnly(parsed.frames as unknown[]);
  // Only the chat its owner shows in recordings, as their switches stand now (lib/chatShowRules).
  const [sound, show] = await Promise.all([replaySoundModeOf(replay.userId), recChatOf(replay.userId)]);
  filterChatKinds(parsed.frames as unknown[], show);
  return NextResponse.json({ ...parsed, sound }, { headers: { 'Cache-Control': 'private, no-store' } });
}

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
}

/**
 * Anyone else: a clip cut from a live stream by its own rights (lib/liveViewerRules clipRights: the
 * streamer's mods, the viewer who clipped it, its visibility; by id a link clip stays closed, only its
 * code opens it), a clip cut from a recording to the owner's mods (lib/recordingAccess mayEditSessionClip,
 * for the studio), any other clip only when it may be seen (lib/clipFeed publicClipFor).
 */
async function mayLoad(id: number, viewer: { playerId: number | null; userId: number } | null): Promise<boolean> {
  const live = await streamClipById(id);
  if (live) return (await rightsFor(live, viewer?.userId ?? null, null, viewerIsClanInsider)).watch;
  if (viewer && (await mayEditSessionClip(id, viewer.userId))) return true;
  return !!(await publicClipFor(id, viewer));
}
