import { livePath } from '@/lib/liveViewerRules';
import { NextResponse } from 'next/server';
import { acceptPluginClients, BOTH } from '@/lib/pluginClient';

import { resolvePluginMember, verifyPluginTokenUser } from '@/lib/auth';
import { REPLAY_MAX_BYTES, storeReplay } from '@/lib/clipReplay';
import { afterReplayStored } from '@/lib/clipRenders';
import { resolvePluginCharacter } from '@/lib/pluginAccount';
import { refuseForeignCharacter } from '@/lib/pluginForeign';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { recordingOn } from '@/lib/recordingSwitch';
import { recordingPluginRefusal } from '@/lib/recordingPlugin';
import { CLAN_KIND_HEADER, CLAN_SLUG_HEADER } from '@/lib/requestHeaderProof';
import { storeLiveBatch } from '@/lib/liveStream';
import { liveLowLatencyOn } from '@/lib/clipRules';
import { LIVE_BATCH_MAX_BYTES, LIVE_BATCHES_PER_MIN, LIVE_BATCHES_PER_MIN_LOW, isLiveToken, parseLiveToken } from '@/lib/liveStreamRules';
import { getNotifyPrefs } from '@/lib/notifyPrefsStore';
import { readRegion } from '@/lib/reelBrowseRules';
import type { AssetNeed } from '@/lib/replayAssets';
import { storeSessionChunk } from '@/lib/replaySession';
import { SESSION_CHUNK_MAX_BYTES, isSessionToken, parseSessionToken } from '@/lib/replaySessionRules';

/**
 * POST /api/plugin/replay: a clip's scene replay (lib/clipReplay), the body its gzipped JSON and the
 * one-use token from the moments reply in X-Replay-Token. 200 { id } stored, 410 token unknown,
 * used or expired, 413 too large, 400 not a replay. A stored one queues the clip's replay video
 * (lib/clipRenders), and posts it to Discord at once when no OBS clip is coming.
 *
 * A session chunk comes the same way (the plugin's "Record session" or "Record raids", every 45 s), a v2
 * tape (lib/reelTape): its token is "s<start ms>.<seq>.<end>.<raid>" instead (lib/replaySessionRules),
 * never one the site issued; the plugin user and character it comes from own it. 200 { session, dup,
 * need? } kept (a repeat answers dup; `need` the images and settings to upload, /api/plugin/replay/asset),
 * 409 the session is closed or full, 410 another character's. X-Replay-Backlog: 1 marks a chunk recorded
 * earlier on the player's PC: one that doesn't fit is refused 507 { error: 'storage full', room } and nothing
 * of theirs is deleted to make room (a live recording's chunk deletes their oldest sessions instead).
 *
 * A live stream's batch too (the plugin's "Go live", every 2 ticks), a v2 tape as well: token
 * "l<start ms>.<seq>.<end>.<key>" (lib/liveStreamRules). 200 { live: <watch key>, dup, need? }, 409 ended or Clips off, 410 another character's.
 *
 * RECORDING OFF for this person (lib/recordingSwitch), nothing is stored and the plugin is told so it backs
 * off without losing anything (lib/recordingPlugin): a backlog chunk 429 (Reel keeps the file and tries
 * again in an hour), anything else 409 { error: 'recording_off' } (not retried; Reel's next config read
 * stops it recording).
 */
export async function POST(request: Request) {
  // Uploaded by Anvil Reel, which holds OBS and the recorder, or an Anvil plugin from before it (lib/pluginClient).
  acceptPluginClients(request, BOTH);
  const auth = await verifyPluginTokenUser(request);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const foreign = await refuseForeignCharacter(request);
  if (foreign) return foreign;
  if (!(await recordingOn(auth.userId))) return recordingPluginRefusal(request);
  const token = request.headers.get('x-replay-token');
  if (token && isSessionToken(token)) return sessionChunk(request, auth.userId, token);
  if (token && isLiveToken(token)) return liveBatch(request, auth.userId, token);
  const limit = await rateLimit(request, `plugin-replay:${auth.userId}`, { limit: 10, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many replays' }, { status: 429, headers: rateLimitHeaders(limit) });
  if (!token) return NextResponse.json({ error: 'No replay token' }, { status: 400 });
  if (Number(request.headers.get('content-length') || 0) > REPLAY_MAX_BYTES) return NextResponse.json({ error: 'Replay too large' }, { status: 413 });
  // Counted as it arrives: a body with no (or a false) length stops at the cap, never read whole.
  const body = await readCapped(request, REPLAY_MAX_BYTES);
  if (!body) return NextResponse.json({ error: 'Replay too large' }, { status: 413 });
  const character = await resolvePluginCharacter(request);
  const r = await storeReplay(token, auth.userId, character?.accountId ?? null, body);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  // Its replay video (lib/clipRenders), and with OBS off its Discord post: in the background.
  afterReplayStored(r.clipId);
  return NextResponse.json({ id: r.clipId, ticks: r.ticks });
}

/** A session chunk: up to 6 a minute per person (one client sends one per 45 s). */
async function sessionChunk(request: Request, userId: number, token: string) {
  const limit = await rateLimit(request, `plugin-session:${userId}`, { limit: 6, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many chunks' }, { status: 429, headers: rateLimitHeaders(limit) });
  const t = parseSessionToken(token, Date.now());
  if (!t) return NextResponse.json({ error: 'Bad session token' }, { status: 400 });
  if (Number(request.headers.get('content-length') || 0) > SESSION_CHUNK_MAX_BYTES) return NextResponse.json({ error: 'Chunk too large' }, { status: 413 });
  const body = await readCapped(request, SESSION_CHUNK_MAX_BYTES);
  if (!body) return NextResponse.json({ error: 'Chunk too large' }, { status: 413 });
  // A session is always of one character: one the plugin user plays.
  const character = await resolvePluginCharacter(request);
  if (!character || character.userId !== userId) return NextResponse.json({ error: 'No character' }, { status: 409 });
  // Recorded earlier on the player's PC (Anvil Reel): never deletes their older sessions to fit (lib/replaySession).
  const backlog = request.headers.get('x-replay-backlog') === '1';
  const r = await storeSessionChunk(t, userId, character.accountId, body, Date.now(), { backlog });
  return r.ok
    ? NextResponse.json({ session: r.sessionId, dup: r.dup, ...needOf(r.need) })
    : NextResponse.json({ error: r.error, ...(r.room != null ? { room: r.room } : {}) }, { status: r.status });
}

/**
 * Who a live batch is from: the plugin user's own character (and the clan it is played in), checked
 * once a minute per login and character here rather than on every batch (one comes every 1.2 s).
 */
const liveWho = new Map<string, { at: number; who: { accountId: number; clanId: number | null } | null }>();

async function liveCharacter(request: Request, userId: number) {
  const id = `${userId}|${request.headers.get('X-RSN') ?? ''}|${request.headers.get('X-Account-Hash') ?? ''}|${request.headers.get('host') ?? ''}|${request.headers.get(CLAN_SLUG_HEADER) ?? ''}|${request.headers.get(CLAN_KIND_HEADER) ?? ''}`;
  const hit = liveWho.get(id);
  if (hit && Date.now() - hit.at < 60_000) return hit.who;
  const member = await resolvePluginMember(request).catch(() => null);
  const character = member ?? (await resolvePluginCharacter(request));
  const who = character && character.userId === userId ? { accountId: character.accountId, clanId: member?.clanId ?? null } : null;
  if (liveWho.size > 5_000) liveWho.clear();
  liveWho.set(id, { at: Date.now(), who });
  return who;
}

/** Whether a person streams at Low latency, read at most every 30 s (every batch asks). */
const lowWho = new Map<number, { at: number; low: boolean }>();
async function lowLatency(userId: number): Promise<boolean> {
  const hit = lowWho.get(userId);
  if (hit && Date.now() - hit.at < 30_000) return hit.low;
  const low = liveLowLatencyOn((await getNotifyPrefs(userId)).clips);
  if (lowWho.size > 5_000) lowWho.clear();
  lowWho.set(userId, { at: Date.now(), low });
  return low;
}

/** A live batch: about 50 a minute from one client (100 at Low latency), capped per person; the same size caps as a session chunk. */
async function liveBatch(request: Request, userId: number, token: string) {
  const perMin = (await lowLatency(userId).catch(() => false)) ? LIVE_BATCHES_PER_MIN_LOW : LIVE_BATCHES_PER_MIN;
  const limit = await rateLimit(request, `plugin-live:${userId}`, { limit: perMin, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many batches' }, { status: 429, headers: rateLimitHeaders(limit) });
  const t = parseLiveToken(token, Date.now());
  if (!t) return NextResponse.json({ error: 'Bad live token' }, { status: 400 });
  if (Number(request.headers.get('content-length') || 0) > LIVE_BATCH_MAX_BYTES) return NextResponse.json({ error: 'Batch too large' }, { status: 413 });
  const body = await readCapped(request, LIVE_BATCH_MAX_BYTES);
  if (!body) return NextResponse.json({ error: 'Batch too large' }, { status: 413 });
  // A stream is always of one character: one the plugin user plays.
  const who = await liveCharacter(request, userId);
  if (!who) return NextResponse.json({ error: 'No character' }, { status: 409 });
  // Anvil Reel says where the streamer is (a map region id) for its Live tab; anything else is ignored.
  const region = readRegion(request.headers.get('x-reel-region'));
  const r = await storeLiveBatch(t, userId, who.accountId, who.clanId, body, Date.now(), region);
  // `keep`: the stream is being saved as their recording (lib/liveKeep), so Reel skips uploading its own chunks meanwhile.
  // `path`: where the stream is watched, as the site links it (a public stream at the streamer's name, else its key).
  return r.ok ? NextResponse.json({ live: r.key, path: livePath({ key: r.key, visibility: r.visibility, rsn: request.headers.get('X-RSN') ?? '' }), dup: r.dup, ...needOf(r.need), ...(r.keep ? { keep: true } : {}) }) : NextResponse.json({ error: r.error }, { status: r.status });
}

/** What the recorder is asked to upload (POST /api/plugin/replay/asset), only when there is anything. */
function needOf(need: AssetNeed): { need?: AssetNeed } {
  return need.img.length || need.rl.length ? { need } : {};
}

/** The body, or null once it passes `max` bytes (reading stops there). */
async function readCapped(request: Request, max: number): Promise<Buffer | null> {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts);
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
}
