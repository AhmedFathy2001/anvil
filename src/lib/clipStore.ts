import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clips, userWebhooks, type Clip } from '@/db/schema';
import {
  clipDestination,
  clipLabel,
  clipLimitsFor,
  newClipStatus,
  CLIP_TOKEN_TTL_MS,
  CLIP_WINDOW_MS,
  planClips,
  replayWindow,
  CLIP_WAIT_MS,
  type ClipDestination,
  type ClipMoment,
  type ClipPrefs,
  type ClipSkip,
} from '@/lib/clipRules';
import { supporterForUser } from '@/lib/supporter';
import type { SupporterTierId } from '@/lib/supporterTiers';
import { getSettingMap } from '@/lib/settings';
import { FEEDS_OFF_KEY, parseFeedsOff } from '@/lib/discordFeeds';
import { isHiddenHost } from '@/lib/friendEventsSql';
import { parseWebhookUrls, pickWebhookUrl } from '@/lib/discord';
import { parseKinds } from '@/lib/emissionRouting';
import { webhookIdOf } from '@/lib/webhookPool';
import { issueReplayToken } from '@/lib/clipReplay';
import { lateObsKeeps } from '@/lib/clipRenderRules';
import { recordingOn } from '@/lib/recordingSwitch';
import { clipsBucket } from '@/lib/storage';

/**
 * The clips table (lib/clipRules decides, this keeps). A clip is handed to the plugin as a token;
 * only the token's hash is stored, a Discord reference once it posts, and the video in the site's own
 * storage (lib/clipStorage). A clip with nowhere to post is kept there only ('kept'), on its owner's profile.
 */

/** The clan setting a shared clip posts through. Its own channel only: never the base catch-all. */
export const CLAN_CLIPS_KEY = 'webhook_clips';

export const hashClipToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** The clan's clips channel webhooks, or none (unset, switched off, or a host that never posts). */
export async function clanClipUrls(clanId: number | null): Promise<string[]> {
  if (clanId == null || (await isHiddenHost(clanId))) return [];
  const map = await getSettingMap(clanId, [CLAN_CLIPS_KEY, FEEDS_OFF_KEY]);
  if (parseFeedsOff(map.get(FEEDS_OFF_KEY)).has('clips')) return [];
  return parseWebhookUrls(map.get(CLAN_CLIPS_KEY));
}

/** The member's own webhooks that take clips, oldest first. */
export async function personalClipHooks(userId: number): Promise<{ id: number; url: string }[]> {
  const rows = await db
    .select({ id: userWebhooks.id, url: userWebhooks.url, kinds: userWebhooks.kinds })
    .from(userWebhooks)
    .where(eq(userWebhooks.userId, userId))
    .orderBy(userWebhooks.id);
  return rows.filter((r) => parseKinds(r.kinds).includes('clips')).map(({ id, url }) => ({ id, url }));
}

/** Where this member's clip would post right now. */
export async function resolveClipDestination(userId: number, clanId: number | null, prefs: ClipPrefs): Promise<ClipDestination> {
  const [clanUrls, hooks] = await Promise.all([prefs.share ? clanClipUrls(clanId) : Promise.resolve([]), personalClipHooks(userId)]);
  return clipDestination({ share: prefs.share, clanId, clanHasChannel: clanUrls.length > 0, personalHookIds: hooks.map((h) => h.id) });
}

/** The webhook a clip posts through right now, and the reference stored for it once posted. */
export type ClipTarget = { destKind: 'clan'; destRef: string; clanId: number; url: string } | { destKind: 'personal'; destRef: string; clanId: null; url: string };

/** Resolved at upload time: settings may have changed since the clip was ordered. */
export async function resolveClipTarget(userId: number, clanId: number | null, prefs: ClipPrefs): Promise<ClipTarget | null> {
  const [clanUrls, hooks] = await Promise.all([prefs.share ? clanClipUrls(clanId) : Promise.resolve([]), personalClipHooks(userId)]);
  const dest = clipDestination({ share: prefs.share, clanId, clanHasChannel: clanUrls.length > 0, personalHookIds: hooks.map((h) => h.id) });
  if (!dest) return null;
  if (dest.kind === 'clan') {
    const url = pickWebhookUrl(clanUrls.join('\n'), `plugin:clips:${dest.clanId}`);
    return url ? { destKind: 'clan', destRef: CLAN_CLIPS_KEY, clanId: dest.clanId, url } : null;
  }
  // One personal webhook takes the clip: the oldest one ticked for clips.
  const hook = hooks.find((h) => h.id === dest.hookIds[0]);
  return hook ? { destKind: 'personal', destRef: String(hook.id), clanId: null, url: hook.url } : null;
}

/** One entry of the moments reply: the plugin saves its buffer at `saveAt` and uploads with `token`. */
export interface ClipOrder {
  key: string;
  saveAt: number;
  /** When the moment happened (ms): Reel ignores an order whose moment is older than its expiry (lib docs/PLUGIN_WIRE). */
  at: number;
  token: string | null;
  /** The anchor moment's caption text without the player's name ("killed Zezima"), for the plugin's "Anvil: clipping: <label>". */
  label: string;
  /** The scene replay's upload token (lib/clipReplay): the plugin sends its tick record up to saveAt. */
  replay: string;
  /** How far back the scene replay reaches from saveAt, in ms (the member's before + after). */
  back: number;
}

/** A replay-only clip (OBS off): no `token` at all, so the plugin knows there is no video to save. */
export type ReplayOrder = Omit<ClipOrder, 'token'>;

/** The person's own Supporter tier for their clip allowance; free when it can't be read. */
export async function clipTierFor(userId: number): Promise<SupporterTierId | null> {
  return supporterForUser(userId)
    .then((s) => s?.tier.id ?? null)
    .catch(() => null);
}

/** What a push's clip step answers: the clips to save, and why the other wanted moments made none. */
export interface ClipReply {
  /** OBS clips (the member records video): old plugins read only these. */
  clips: ClipOrder[];
  /** Scene-replay-only clips (OBS off), apart so plugins from before replays never see one. */
  replays: ReplayOrder[];
  clipSkips: ClipSkip[];
}

/**
 * Turn a push's clip-worthy moments into clip orders for the plugin. Moments close to a clip already
 * held fold into it and order nothing new; the rest start clips while the person's allowance
 * (lib/clipRules clipAllowance, by their own Supporter tier) has room. A moment already on one of
 * their clips (a retried push) orders nothing again. With OBS on the clip gets an upload token even with
 * no destination: the site keeps that video on their profile ('kept', the upload route). Only with no
 * clip storage on this site as well is it 'local' (token null): the plugin saves it and uploads nothing.
 * With OBS off it is 'replay': only its scene replay, ordered in `replays`.
 */
export async function clipsForPush(opts: {
  userId: number;
  accountId: number;
  clanId: number | null;
  prefs: ClipPrefs;
  candidates: ClipMoment[];
  now: number;
}): Promise<ClipReply> {
  const { userId, accountId, clanId, prefs, candidates, now } = opts;
  if (!prefs.on || candidates.length === 0) return { clips: [], replays: [], clipSkips: [] };
  // Recording off for this person (lib/recordingSwitch): no replay-only clips. OBS clips still go, for an
  // Anvil plugin from before Reel that saves them (their replay upload is refused, lib/recordingPlugin).
  if (!prefs.obs && !(await recordingOn(userId))) return { clips: [], replays: [], clipSkips: [] };
  // Per PERSON, not per character: two clients on one PC share one OBS, which tells every client
  // about every save. A second character's moment near a held clip folds into it, so only one client
  // is ever asked to save. Locked per person so two clients' pushes landing together can't both start one.
  const [dest, tier] = await Promise.all([prefs.obs ? resolveClipDestination(userId, clanId, prefs) : null, clipTierFor(userId)]);
  const since = new Date(now - CLIP_WINDOW_MS);
  const keys = [...new Set(candidates.map((c) => c.key))];
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('clips'), ${userId})`);
    const held = await tx
      .select({ id: clips.id, saveAt: clips.saveAt, createdAt: clips.createdAt, status: clips.status, removedAt: clips.removedAt, kind: sql<string | null>`${clips.moments}->0->>'kind'` })
      .from(clips)
      // Same clan only: one character's moments never ride into another clan's channel.
      .where(and(eq(clips.userId, userId), sameClan(clanId), gte(clips.createdAt, since), inArray(clips.status, ['pending', 'posting', 'posted', 'kept', 'local', 'replay'])));
    // A retried push resends the same keys: any of this person's clips, in any clan, already holding
    // one is that moment's clip.
    const taken = await tx.execute<{ key: string }>(sql`
      select distinct m->>'key' as key
      from ${clips}, jsonb_array_elements(${clips.moments}) m
      where ${clips.userId} = ${userId} and ${clips.createdAt} >= ${since}
        and m->>'key' in (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})`);
    const plan = planClips(
      candidates,
      held.map((c) => ({ id: c.id, saveAt: c.saveAt.getTime(), createdAt: c.createdAt.getTime(), status: c.status, kind: c.kind ?? undefined, removed: c.removedAt != null })),
      prefs,
      now,
      { limits: clipLimitsFor(tier), taken: new Set(taken.rows.map((r) => r.key)) },
    );

    for (const fold of plan.folds) {
      await tx
        .update(clips)
        .set({ moments: sql`${clips.moments} || ${JSON.stringify(fold.moments)}::jsonb` })
        .where(and(eq(clips.id, fold.clipId), eq(clips.userId, userId), sameClan(clanId)));
    }

    const orders: ClipOrder[] = [];
    const replays: ReplayOrder[] = [];
    const status = newClipStatus(prefs, dest != null, clipsBucket() != null);
    for (const c of plan.fresh) {
      const token = status === 'pending' ? randomBytes(24).toString('base64url') : null;
      const [row] = await tx
        .insert(clips)
        .values({
          userId,
          accountId,
          clanId,
          tokenHash: token ? hashClipToken(token) : null,
          moments: c.moments,
          saveAt: new Date(c.saveAt),
          status,
        })
        .returning({ id: clips.id });
      // Every clip also gets a scene replay (lib/clipReplay): kept here, so it needs no destination.
      const replay = await issueReplayToken(tx, row.id);
      const order = { key: c.key, saveAt: c.saveAt, at: c.moments[0]?.at ?? c.saveAt - CLIP_WAIT_MS, label: clipLabel(c.moments), replay };
      // The replay's window from the member's before/after; an OBS clip keeps its buffer's save time.
      const win = replayWindow(prefs, c.saveAt - CLIP_WAIT_MS, status !== 'replay');
      if (status === 'replay') replays.push({ ...order, saveAt: win.saveAt, back: win.back });
      else orders.push({ ...order, token, back: win.back });
    }
    return { clips: orders, replays, clipSkips: plan.skips };
  });
}

/** The longest a missed order may be asked for again (GET /api/plugin/clips/missed). */
export const MISSED_MAX_MS = 30_000;

/**
 * Orders Anvil Reel missed while its push socket was down: this character's clips still waiting for a
 * file, made in the last `windowMs` (at most MISSED_MAX_MS). Only the token's hash is kept, so each gets
 * a new token (the old one stops working: one upload per clip still).
 */
export async function missedClipOrders(userId: number, accountId: number, windowMs: number, now = Date.now()): Promise<ClipOrder[]> {
  const ms = Math.max(0, Math.min(MISSED_MAX_MS, windowMs));
  const rows = await db
    .select({ id: clips.id, saveAt: clips.saveAt, moments: clips.moments })
    .from(clips)
    .where(and(eq(clips.userId, userId), eq(clips.accountId, accountId), eq(clips.status, 'pending'), gte(clips.saveAt, new Date(now - ms - CLIP_WAIT_MS))));
  const out: ClipOrder[] = [];
  for (const r of rows) {
    const token = randomBytes(24).toString('base64url');
    const [kept] = await db.update(clips).set({ tokenHash: hashClipToken(token) }).where(and(eq(clips.id, r.id), eq(clips.status, 'pending'))).returning({ id: clips.id });
    if (!kept) continue;
    const moments = (Array.isArray(r.moments) ? r.moments : []) as ClipMoment[];
    const saveAt = r.saveAt.getTime();
    // The scene replay went up (or didn't) with the first order: only the video is asked for again.
    out.push({ key: moments[0]?.key ?? `clip-${r.id}`, saveAt, at: moments[0]?.at ?? saveAt - CLIP_WAIT_MS, token, label: clipLabel(moments), replay: '', back: 0 });
  }
  return out;
}

/** Clips of the same clan (or both clanless): the only ones moments may fold between. */
const sameClan = (clanId: number | null) => (clanId == null ? isNull(clips.clanId) : eq(clips.clanId, clanId));

/** How long the same file from one person counts as a repeat. */
const SAME_FILE_MS = 10 * 60_000;

/**
 * The same video uploaded again by this person (OBS told two clients about one save): the clip it
 * repeats, after folding this clip's moments into it and marking this one 'duplicate'. Null when
 * the file is new, after recording its hash on this clip. Locked per person and file, so of two
 * uploads of one file arriving together exactly one posts.
 */
export async function claimClipFile(clip: Clip, fileHash: string): Promise<number | null> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'clipfile:' + fileHash}), ${clip.userId})`);
    const [prior] = await tx
      .select({ id: clips.id })
      .from(clips)
      .where(
        and(
          eq(clips.userId, clip.userId),
          eq(clips.fileHash, fileHash),
          sameClan(clip.clanId),
          inArray(clips.status, ['posting', 'posted', 'kept']),
          isNull(clips.removedAt),
          gte(clips.createdAt, new Date(Date.now() - SAME_FILE_MS)),
          sql`${clips.id} <> ${clip.id}`,
        ),
      )
      .limit(1);
    if (prior) {
      await tx.update(clips).set({ moments: sql`${clips.moments} || ${JSON.stringify(clip.moments ?? [])}::jsonb` }).where(eq(clips.id, prior.id));
      await tx.update(clips).set({ status: 'duplicate', fileHash }).where(eq(clips.id, clip.id));
      return prior.id;
    }
    await tx.update(clips).set({ fileHash }).where(eq(clips.id, clip.id));
    return null;
  });
}

export type TokenClip = { ok: true; clip: Clip } | { ok: false; reason: 'unknown' | 'expired' | 'used' };

/** The pending clip a token names, for this user and character only. */
export async function clipByToken(token: string, userId: number, accountId: number | null, now: number): Promise<TokenClip> {
  if (accountId == null) return { ok: false, reason: 'unknown' };
  const clip = await db.query.clips.findFirst({ where: eq(clips.tokenHash, hashClipToken(token)) });
  if (!clip || clip.userId !== userId || clip.accountId !== accountId) return { ok: false, reason: 'unknown' };
  if (clip.status !== 'pending') return { ok: false, reason: 'used' };
  if (now - clip.createdAt.getTime() > CLIP_TOKEN_TTL_MS) return { ok: false, reason: 'expired' };
  return { ok: true, clip };
}

/**
 * An OBS clip arriving after its moment already went to Discord with the replay video instead (lib/clipRenders,
 * the grace ran out): the clip it belongs to, claimed for keeping on the site only (lib/clipRenderRules
 * lateObsKeeps), so one file is kept once. Null when the token names no such clip of this user and character.
 */
export async function lateObsClip(token: string, userId: number, accountId: number | null, fileHash: string, now: number): Promise<Clip | null> {
  if (accountId == null) return null;
  const clip = await db.query.clips.findFirst({ where: eq(clips.tokenHash, hashClipToken(token)) });
  if (!clip || clip.userId !== userId || clip.accountId !== accountId) return null;
  if (now - clip.createdAt.getTime() > CLIP_TOKEN_TTL_MS || !lateObsKeeps(clip)) return null;
  const [claimed] = await db
    .update(clips)
    .set({ fileHash })
    .where(and(eq(clips.id, clip.id), eq(clips.status, 'posted'), eq(clips.postVia, 'render'), isNull(clips.videoKey), isNull(clips.fileHash)))
    .returning();
  return claimed ?? null;
}

/**
 * Claim a pending clip for its upload, so two uploads with one token can't both post. False when
 * another request got there first.
 */
export async function claimClip(id: number): Promise<boolean> {
  const rows = await db
    .update(clips)
    .set({ status: 'posting' })
    .where(and(eq(clips.id, id), eq(clips.status, 'pending')))
    .returning({ id: clips.id });
  return rows.length > 0;
}

export async function settleClip(
  id: number,
  result:
    | { status: 'posted'; destKind: 'clan' | 'personal'; destRef: string; webhookUrl: string; channelId: string | null; messageId: string | null; filename: string }
    | { status: 'kept' | 'local' | 'failed' | 'pending' },
): Promise<void> {
  if (result.status === 'posted') {
    await db
      .update(clips)
      .set({
        status: 'posted',
        destKind: result.destKind,
        destRef: result.destRef,
        webhookId: webhookIdOf(result.webhookUrl),
        channelId: result.channelId,
        messageId: result.messageId,
        filename: result.filename,
        postedAt: new Date(),
      })
      .where(eq(clips.id, id));
    return;
  }
  await db.update(clips).set({ status: result.status }).where(eq(clips.id, id));
}

/** A member's own clips, newest first, for their locker: posted ones and those kept on the site only. */
export async function postedClipsFor(userId: number, limit = 6): Promise<Clip[]> {
  return db
    .select()
    .from(clips)
    .where(and(eq(clips.userId, userId), inArray(clips.status, ['posted', 'kept']), isNull(clips.removedAt)))
    .orderBy(desc(clips.saveAt))
    .limit(limit);
}

/**
 * The webhook that owns a posted clip's message, found again from the stored reference: the clan
 * setting or the personal webhook it posted through, narrowed to the webhook id Discord named.
 * Null when that webhook has since been removed (the clip can't be shown any more).
 */
export async function clipWebhookUrl(clip: Clip): Promise<string | null> {
  let urls: string[] = [];
  if (clip.destKind === 'clan' && clip.clanId != null && clip.destRef === CLAN_CLIPS_KEY) {
    const map = await getSettingMap(clip.clanId, [CLAN_CLIPS_KEY]);
    urls = parseWebhookUrls(map.get(CLAN_CLIPS_KEY));
  } else if (clip.destKind === 'personal' && clip.destRef) {
    const hook = await db.query.userWebhooks.findFirst({ where: and(eq(userWebhooks.id, Number(clip.destRef)), eq(userWebhooks.userId, clip.userId)) });
    urls = hook ? [hook.url] : [];
  }
  return urls.find((u) => webhookIdOf(u) === clip.webhookId) ?? null;
}
