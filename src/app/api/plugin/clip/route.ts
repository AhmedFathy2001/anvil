import { NextResponse } from 'next/server';
import { acceptPluginClients, BOTH } from '@/lib/pluginClient';
import { activePracticeBoard } from '@/lib/practice';
import { requirePluginClan } from '@/lib/auth';
import { verifyPluginTokenUser } from '@/lib/auth';
import { getNotificationWebhooks } from '@/lib/pluginConfig';
import { forwardPluginNotification, pickWebhookUrl } from '@/lib/discord';
import { clipEmbed } from '@/lib/discordEmbeds';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { db } from '@/db';
import { clanRoster } from '@/db/schema';
import { findRosterSeat, personOf, seatsOwnedBy } from '@/lib/roster';
import { and, eq, isNull } from 'drizzle-orm';
import { labDivert, labEvent } from '@/lib/lab';
import { resolvePluginCharacter } from '@/lib/pluginAccount';
import { refuseForeignCharacter } from '@/lib/pluginForeign';
import { apexOrigin } from '@/lib/seo';
import { supporterForUsers, withSupporterAuthor } from '@/lib/supporter';
import { boostedClanIdsForAccount, withBoosterAuthor } from '@/lib/clanBoosts';
import { postClipMessage } from '@/lib/discord';
import { ClipBusyError, fitClip, type FittedClip } from '@/lib/clipFit';
import { archiveClipSoon } from '@/lib/clipArchive';
import { CLIP_FIT_BYTES, CLIP_SEND_AS_IS_BYTES, nextSmallerTarget } from '@/lib/clipArchiveRules';
import { getNotifyPrefs } from '@/lib/notifyPrefsStore';
import { claimClip, claimClipFile, clipByToken, lateObsClip, resolveClipTarget, settleClip } from '@/lib/clipStore';
import { renderNotNeededForDiscord, replayLink } from '@/lib/clipRenders';
import { clipBacklogFits, clipStorageGate, saveClipVideo } from '@/lib/clipStorage';
import { clipsBucket } from '@/lib/storage';
import { createHash } from 'node:crypto';
import { clipCaption, parseClipMoments } from '@/lib/clipRules';
import { clipReplays, clips, events, practiceBoards, type Clip } from '@/db/schema';

/**
 * Clip relay — the clan's clips channel, without every member pasting a webhook.
 *
 * Clips used to be the one thing the plugin posted to Discord itself, uploading to a webhook URL
 * each user pasted into their own plugin config. That was a deliberate choice (a multi-MB video
 * through /api/plugin/notify would blow its request-body limit, and the hub forbids the plugin
 * calling a URL a server response handed it) but it meant the `webhook_clips` setting an admin can
 * already configure had no consumer at all, and clips only worked for members who had done manual
 * setup.
 *
 * This is the middle path: the plugin uploads to the site it's already authenticated against — its
 * own configured Site URL, not a URL we hand it — and the server resolves the clips webhook and
 * posts. Size is the reason this is a separate route from /notify rather than another channel on
 * it: the cap here is video-sized and its own concern.
 *
 * The plugin keeps both fallbacks: a user-pasted webhook when a site doesn't advertise
 * 'clip-relay', and local-only when there's neither.
 *
 * TOKEN MODE ('clips' capability, lib/clipRules): `payload_json` is `{ token }`, a token the moments
 * reply handed out for a clip the SITE picked. The clip's caption comes from the moments stored on
 * it, and its destination is resolved now (the member's settings may have changed): the clan's clips
 * channel when they share, else their own webhooks that take clips. It posts with `?wait=true` and
 * keeps the message reference. The site also keeps the video itself (lib/clipStorage, R2), and its own
 * clip pages play that copy.
 * With nowhere to post, the site keeps the video on the player's profile (Your clips) and posts it nowhere:
 * status 'kept', answered 200 { ok, posted: false, kept: true }.
 * 200 posted (or kept), 410 token unknown/expired/used, 204 nowhere to post and no clip storage on this
 * site (the plugin keeps the file), 507 clip storage full (pinned clips fill it, or over it past the grace; the plugin keeps the file).
 * A backlog clip (X-Reel-Backlog: 1, recorded earlier on the player's PC) that doesn't fit is refused
 * 507 { error: 'storage full', room } before its token is spent, never by expiring their older clips.
 */

// Discord's own webhook upload ceiling for a non-boosted guild is 10MB (boosts raise it, but a
// clan can't rely on that). Anything bigger cannot be posted no matter what we do, so reject it
// here rather than spending the upload — the plugin then tells the player it stayed local.
// TODO: a clip's destination guild may allow more (boost tiers); read its limit and raise this per post.
const MAX_CLIP_BYTES = 10 * 1024 * 1024;
// A token clip may arrive bigger: the box cuts it to the moment and shrinks it under 19 MB (lib/clipArchiveRules CLIP_FIT_BYTES)
// (lib/clipFit). Past this it isn't worth the upload: 20 s of replay at any sane OBS bitrate is well
// under it, and the plugin keeps (and doesn't send) anything bigger. Matches next.config
// proxyClientMaxBodySize.
const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;

// Box-wide budget for clip bodies being read and posted at once. Each upload holds its bytes in
// memory (a copy or two) until Discord answers, so a crowd of members clipping together could stack
// up GBs. Past this a new upload is turned away BEFORE the route reads its body, with a 503 the
// plugin retries a minute later; nothing is spent (the token stays good) and the file stays on disk.
const IN_FLIGHT_BUDGET_BYTES = 200 * 1024 * 1024;
let inFlightBytes = 0;

/** Reserve `bytes` of the upload budget, or false when the box is full. The caller frees it. */
function reserveUpload(bytes: number): boolean {
  // One upload always fits an empty box, so a single big clip can't be refused forever.
  if (inFlightBytes > 0 && inFlightBytes + bytes > IN_FLIGHT_BUDGET_BYTES) return false;
  inFlightBytes += bytes;
  return true;
}
function releaseUpload(bytes: number): void {
  inFlightBytes = Math.max(0, inFlightBytes - bytes);
}

const busy = () => NextResponse.json({ error: 'Busy, try later', retryIn: 60 }, { status: 503, headers: { 'Retry-After': '60' } });

const ALLOWED_TYPES = new Set(['video/mp4', 'video/x-matroska', 'video/quicktime', 'video/webm']);

/** Display RSN for the post's author line. Mirrors /api/plugin/notify — read-only, proves nothing. */
async function posterRsn(request: Request, userId: number): Promise<string | null> {
  const accountHash = request.headers.get('X-Account-Hash')?.trim() || null;
  if (accountHash) {
    // The name shown is the one THIS clan knows them by. Their seat in another clan may carry a
    // different RSN, and is none of this clan's business either way.
    const clan = await requirePluginClan(request);
    const owned = await findRosterSeat(and(
        eq(clanRoster.accountHash, accountHash),
        await seatsOwnedBy(clan.id, userId),
        isNull(clanRoster.leftAt),
      ));
    if (owned?.rsn) return owned.rsn;
  }
  const headerRsn = request.headers.get('X-RSN')?.trim();
  return headerRsn ? headerRsn.slice(0, 12) : null;
}

export async function POST(request: Request) {
  // Uploaded by Anvil Reel, which holds OBS and the recorder, or an Anvil plugin from before it (lib/pluginClient).
  acceptPluginClients(request, BOTH);
  // Who's asking, before any budget is spent: a stranger can't hold the box's upload budget.
  const clan = await requirePluginClan(request);
  const auth = await verifyPluginTokenUser(request);
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized. Provide Authorization: Bearer <pluginToken>' }, { status: 401 });
  }
  // A clip is posted as the character being played: never one this login doesn't own (lib/pluginForeign).
  const foreign = await refuseForeignCharacter(request);
  if (foreign) return foreign;

  // Far tighter than /notify's 30/min: a clip is a deliberate act (a hotkey press or an OBS
  // trigger), each one is megabytes, and nobody legitimately saves six a minute.
  const limit = await rateLimit(request, `plugin-clip:${auth.userId}`, { limit: 6, windowMs: 60_000 });
  if (!limit.ok) {
    return NextResponse.json({ error: 'Too many clips' }, { status: 429, headers: rateLimitHeaders(limit) });
  }

  const contentType = request.headers.get('content-type') || '';
  if (!contentType.includes('multipart/form-data')) {
    return NextResponse.json({ error: 'Send the clip as multipart/form-data' }, { status: 400 });
  }

  // Declared size, reserved before the body is read (an absent length counts as the cap). One upload
  // at a time per person, so nobody holds more than one share of the budget.
  const declared = Number(request.headers.get('content-length') || 0) || MAX_UPLOAD_BYTES;
  if (declared > MAX_UPLOAD_BYTES + 64 * 1024) {
    return NextResponse.json({ error: 'Clip too large', maxBytes: MAX_UPLOAD_BYTES }, { status: 413 });
  }
  if (uploading.has(auth.userId) || !reserveUpload(declared)) return busy();
  uploading.add(auth.userId);
  // The reservation lasts until the body has really stopped arriving, not just until this answers:
  // a read cut off by the deadline below may still be pulling bytes in.
  const body = request.formData();
  body.catch(() => undefined);
  const work = receiveClip(request, clan, auth.userId, body);
  void Promise.allSettled([work, body]).then(() => {
    uploading.delete(auth.userId);
    releaseUpload(declared);
  });
  return work;
}

/** People with an upload in progress right now. */
const uploading = new Set<number>();

/** A body still arriving after this is refused. Its budget stays held until it stops (see POST), and
 * that's one share per person at most. */
const BODY_DEADLINE_MS = 90_000;

async function receiveClip(
  request: Request,
  clan: Awaited<ReturnType<typeof requirePluginClan>>,
  userId: number,
  body: Promise<FormData>,
): Promise<Response> {
  const auth = { userId };
  let file: File | null = null;
  let moment: string | null = null;
  let eventName: string | null = null;
  let seconds: number | null = null;
  // Where the clipper stands, as the plugin already computed it for its own sidebar — cheaper and
  // more consistent than re-deriving the board here on the upload path.
  let standing: { rank: number; points: number; monthly: boolean } | null = null;
  let token: string | null = null;
  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const form = await Promise.race([
      body,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('body deadline')), BODY_DEADLINE_MS); }),
    ]).finally(() => clearTimeout(timer));
    const raw = form.get('payload_json');
    if (typeof raw === 'string') {
      const parsed = JSON.parse(raw) as {
        moment?: unknown;
        eventName?: unknown;
        seconds?: unknown;
        rank?: unknown;
        points?: unknown;
        token?: unknown;
      };
      if (typeof parsed.token === 'string' && parsed.token.length > 0 && parsed.token.length <= 128) token = parsed.token;
      if (typeof parsed.rank === 'number' && parsed.rank > 0 && typeof parsed.points === 'number') {
        standing = {
          rank: Math.min(100000, Math.round(parsed.rank)),
          points: Math.max(0, Math.round(parsed.points)),
          monthly: true,
        };
      }
      // Plugin-supplied strings reach Discord, so clamp them here as well as in the embed builder.
      if (typeof parsed.moment === 'string') moment = parsed.moment.slice(0, 500);
      if (typeof parsed.eventName === 'string') eventName = parsed.eventName.slice(0, 200);
      if (typeof parsed.seconds === 'number' && Number.isFinite(parsed.seconds)) {
        seconds = Math.max(0, Math.min(600, Math.round(parsed.seconds)));
      }
    }
    const f = form.get('file');
    if (f instanceof File) file = f;
  } catch {
    return NextResponse.json({ error: 'Malformed body' }, { status: 400 });
  }

  // A tile-lab session logs the clip's details (lib/lab). A replayed scenario's stops there and posts
  // nowhere; real play posts as usual.
  const lab = await labDivert(
    request,
    async () => (await resolvePluginCharacter(request))?.accountId,
    'clip',
    { moment, eventName, seconds, standing, file: file?.name ?? null, bytes: file?.size ?? null },
  );
  if (lab.response) return lab.response;
  // During a session the plugin's active board is the lab board, so the board a clip names is the lab
  // one. That name is a test bench's, and never goes to a real clan's channel.
  if (lab.sessionEventId != null && eventName && eventName.trim() === (await labEvent(lab.sessionEventId))?.name.trim()) {
    eventName = null;
  }
  // A practice board (lib/practice) is the active board only when nothing real runs; its name and the
  // team's standing on it never go to the clan's clips channel.
  if (eventName) {
    const practice = await activePracticeBoard(clan.id).catch(() => null);
    if (practice && eventName.trim() === practice.name.trim()) {
      eventName = null;
      standing = null;
    }
  }

  if (!file) {
    return NextResponse.json({ error: 'No clip file in the request' }, { status: 400 });
  }
  if (file.size > (token ? MAX_UPLOAD_BYTES : MAX_CLIP_BYTES)) {
    return NextResponse.json({ error: 'Clip too large', maxBytes: token ? MAX_UPLOAD_BYTES : MAX_CLIP_BYTES }, { status: 413 });
  }
  if (file.type && !ALLOWED_TYPES.has(file.type)) {
    return NextResponse.json({ error: 'Unsupported clip format' }, { status: 415 });
  }

  if (token) return postTokenClip(request, auth.userId, token, file);

  const webhooks = await getNotificationWebhooks(clan.id);
  const url = pickWebhookUrl(webhooks.clips, 'plugin:clips');
  if (!url) {
    // No clips channel configured. A distinct code (not 204) so the plugin can say "your clan has
    // no clips channel" rather than silently claiming it posted.
    return NextResponse.json({ error: 'No clips channel is configured for this clan' }, { status: 501 });
  }

  const rawEmbed = clipEmbed({
    rsn: await posterRsn(request, auth.userId),
    moment,
    eventName,
    seconds,
    standing,
  }) as unknown as Record<string, unknown>;
  const character = await resolvePluginCharacter(request);
  const supporter = (await supporterForUsers([auth.userId]).catch(() => new Map())).get(auth.userId) ?? null;
  const embed = character && (await boostedClanIdsForAccount(character.accountId).catch(() => new Set<number>())).has(clan.id)
    ? withBoosterAuthor(rawEmbed, apexOrigin())
    : withSupporterAuthor(rawEmbed, supporter?.tier.id ?? null, apexOrigin(), supporter?.style ?? null, supporter?.tenure.id ?? null);
  const ok = await forwardPluginNotification(url, {
    clanId: clan.id,
    embed,
    attachment: { bytes: await file.arrayBuffer(), filename: file.name || 'clip.mp4' },
  });
  if (!ok) {
    return NextResponse.json({ error: 'Discord rejected the clip' }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}

/** The board name a clip's caption may carry: a real board's, never a practice board's. */
async function clipEventName(eventId: number | null): Promise<string | null> {
  if (eventId == null) return null;
  const practice = await db.query.practiceBoards.findFirst({ where: eq(practiceBoards.eventId, eventId), columns: { eventId: true } });
  if (practice) return null;
  // clan-scope: global -- the board the site itself stored on this member's own clip; only its name is read.
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId), columns: { name: true } });
  return event?.name ?? null;
}

/**
 * The OBS clip for a moment whose Discord post already went out with the replay video (its upload came
 * after the grace, lib/clipRenderRules OBS_GRACE_MS): never posted (one post per moment), kept on the
 * site beside the replay video. 200 kept, 507 storage full; null when it isn't such a clip.
 */
async function keepLateObsClip(userId: number, token: string, accountId: number | null, file: File): Promise<Response | null> {
  const bytes = await file.arrayBuffer();
  const fileHash = createHash('sha256').update(new Uint8Array(bytes)).digest('hex');
  const clip = await lateObsClip(token, userId, accountId, fileHash, Date.now());
  if (!clip) return null;
  const gate = await clipStorageGate(userId, file.size);
  if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: 507 });
  await saveClipVideo(clip, bytes);
  return NextResponse.json({ ok: true, posted: false, kept: true });
}

/** Token mode: a clip the site picked (lib/clipRules). See the header. */
async function postTokenClip(request: Request, userId: number, token: string, file: File): Promise<Response> {
  const character = await resolvePluginCharacter(request);
  const found = await clipByToken(token, userId, character?.accountId ?? null, Date.now());
  if (!found.ok) {
    // Too late for Discord: the replay video went there for this moment (lib/clipRenders). Kept on the site only.
    if (found.reason === 'used') {
      const kept = await keepLateObsClip(userId, token, character?.accountId ?? null, file);
      if (kept) return kept;
    }
    return NextResponse.json({ error: `Clip token ${found.reason}` }, { status: 410 });
  }
  const clip = found.clip;
  // Recorded earlier and kept on the player's PC (Anvil Reel, X-Reel-Backlog: 1): it fits as it is or
  // stays there (507 storage full, the bytes free), checked before the token is spent; nothing of theirs
  // is expired to make room for it.
  if (request.headers.get('x-reel-backlog') === '1') {
    const fits = await clipBacklogFits(userId, file.size);
    if (!fits.ok) return NextResponse.json({ error: 'storage full', room: fits.room }, { status: 507 });
  }
  // One upload per token, even when two arrive together.
  if (!(await claimClip(clip.id))) return NextResponse.json({ error: 'Clip token used' }, { status: 410 });
  try {
    return await postClaimedClip(request, userId, clip, file);
  } catch (err) {
    // Never left mid-upload: a clip that threw is failed, and the plugin keeps its file.
    await settleClip(clip.id, { status: 'failed' }).catch(() => undefined);
    throw err;
  }
}

async function postClaimedClip(request: Request, userId: number, clip: Clip, file: File): Promise<Response> {
  const prefs = (await getNotifyPrefs(userId)).clips;
  const target = prefs.on ? await resolveClipTarget(userId, clip.clanId, prefs) : null;
  // Nowhere to post and no clip storage on this site (a self-host without it): the plugin keeps the file.
  if (!target && !clipsBucket()) {
    await settleClip(clip.id, { status: 'local' });
    return new NextResponse(null, { status: 204 });
  }

  // The site keeps every clip's video (lib/clipStorage). Refused when it can't fit and nothing may be
  // expired to make room (pinned clips fill it, or the grace is over): they're told why (a notice, and
  // this answer for the plugin's chat line), and the plugin keeps its file.
  const gate = await clipStorageGate(userId, file.size);
  if (!gate.ok) {
    await settleClip(clip.id, { status: 'failed' });
    return NextResponse.json({ error: gate.error }, { status: 507 });
  }

  // The same file again (two clients on one PC, one OBS save): folded into the clip that posted it.
  // Read once: the same bytes are hashed, fitted and posted.
  const bytes = await file.arrayBuffer();
  const fileHash = createHash('sha256').update(new Uint8Array(bytes)).digest('hex');
  if ((await claimClipFile(clip, fileHash)) != null) return NextResponse.json({ ok: true, duplicate: true });

  // Nowhere to post: kept on the site only, on their profile (Your clips). Not kept after all (the store
  // failed): failed, and the plugin keeps its file to try again.
  if (!target) {
    if (!(await saveClipVideo(clip, bytes))) {
      await settleClip(clip.id, { status: 'failed' });
      return NextResponse.json({ error: 'Could not keep the clip' }, { status: 502 });
    }
    await settleClip(clip.id, { status: 'kept' });
    await renderNotNeededForDiscord(clip.id).catch(() => undefined);
    return NextResponse.json({ ok: true, posted: false, kept: true });
  }

  const moments = parseClipMoments(clip.moments);
  const rsn = await posterRsn(request, userId).catch(() => null);
  const rawEmbed = clipEmbed({
    rsn,
    moment: clipCaption(rsn, moments) || null,
    eventName: await clipEventName(moments[0]?.eventId ?? null).catch(() => null),
  }) as unknown as Record<string, unknown>;
  const supporter = (await supporterForUsers([userId]).catch(() => new Map())).get(userId) ?? null;
  const boosted = target.destKind === 'clan' && (await boostedClanIdsForAccount(clip.accountId).catch(() => new Set<number>())).has(target.clanId);
  const embed = boosted
    ? withBoosterAuthor(rawEmbed, apexOrigin())
    : withSupporterAuthor(rawEmbed, supporter?.tier.id ?? null, apexOrigin(), supporter?.style ?? null, supporter?.tenure.id ?? null);

  // Sent as it is up to 19.5 MB; past that cut to the moment and shrunk under 19 MB (lib/clipFit,
  // lib/clipArchiveRules). The bytes live only for this call and the archive copy after it: read,
  // posted, and let go of. Nothing is written to disk past the fitter's own temp folder.
  let fitted: FittedClip | null;
  try {
    fitted = await fitClip(bytes, file.name, CLIP_FIT_BYTES, CLIP_SEND_AS_IS_BYTES);
  } catch (err) {
    if (!(err instanceof ClipBusyError)) throw err;
    // Busy: handed back unspent, so the plugin's retry a minute later can still post it.
    await settleClip(clip.id, { status: 'pending' });
    return busy();
  }
  if (!fitted) {
    await settleClip(clip.id, { status: 'failed' });
    return NextResponse.json({ error: 'Clip too large', maxBytes: CLIP_FIT_BYTES }, { status: 413 });
  }
  let sent = fitted;
  // Its scene replay came in already: a "Watch replay" link under the video too (lib/clipPosterRules).
  const tape = await db.query.clipReplays.findFirst({ where: eq(clipReplays.clipId, clip.id), columns: { uploadedAt: true } }).catch(() => null);
  const components = replayLink(clip.id, !!tape?.uploadedAt);
  let posted = await postClipMessage(target.url, { embed, attachment: { bytes: sent.bytes, filename: sent.filename }, clanId: target.clanId, components });
  // The clan's server takes less than the usual limit: shrink to the next size down and try again.
  // The archive still gets the bigger file.
  for (let target2 = nextSmallerTarget(sent.bytes.byteLength); posted.status === 413 && target2 != null; target2 = nextSmallerTarget(sent.bytes.byteLength)) {
    let smaller: FittedClip | null = null;
    try {
      smaller = await fitClip(sent.bytes, sent.filename, target2, 0);
    } catch (err) {
      if (!(err instanceof ClipBusyError)) throw err;
    }
    if (!smaller || smaller.bytes.byteLength >= sent.bytes.byteLength) break;
    sent = smaller;
    posted = await postClipMessage(target.url, { embed, attachment: { bytes: sent.bytes, filename: sent.filename }, clanId: target.clanId, components });
  }
  const filename = sent.filename;
  if (!posted.ok || !posted.webhookUrl) {
    // Discord said no (too big for the guild, webhook gone): the plugin keeps its file.
    await settleClip(clip.id, { status: 'failed' });
    if (posted.status === 413) return NextResponse.json({ error: 'Clip too large for that channel' }, { status: 413 });
    return NextResponse.json({ error: 'Discord rejected the clip' }, { status: 502 });
  }
  await settleClip(clip.id, {
    status: 'posted',
    destKind: target.destKind,
    destRef: target.destRef,
    webhookUrl: posted.webhookUrl,
    channelId: posted.message?.channel_id ?? null,
    messageId: posted.message?.id ?? null,
    filename: posted.message?.attachments?.[0]?.filename ?? filename,
  });
  // The OBS clip carries this moment's post; its replay video (lib/clipRenders) is for the clip board only.
  await db.update(clips).set({ postVia: 'obs' }).where(eq(clips.id, clip.id));
  await renderNotNeededForDiscord(clip.id).catch(() => undefined);
  // The site's own copy (lib/clipStorage): the whole upload remuxed to MP4 with a poster, in object
  // storage, which the site's clip pages then play. Before answering, so the upload's memory budget
  // still covers these bytes. Never fails the post: a clip that can't be kept stays Discord-only.
  await saveClipVideo(clip, bytes);
  // The second copy, in Anvil's own archive server (lib/clipArchive): in the background, after the
  // clan post, never failing it. The biggest file that fit, not one shrunk for this clan's server.
  archiveClipSoon(clip.id, fitted, embed);
  return NextResponse.json({ ok: true });
}
