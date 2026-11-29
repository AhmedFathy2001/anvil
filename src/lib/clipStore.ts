import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clips, userWebhooks, type Clip } from '@/db/schema';
import {
  clipDestination,
  CLIP_TOKEN_TTL_MS,
  CLIP_RATE,
  planClips,
  type ClipDestination,
  type ClipMoment,
  type ClipPrefs,
} from '@/lib/clipRules';
import { getSettingMap } from '@/lib/settings';
import { FEEDS_OFF_KEY, parseFeedsOff } from '@/lib/discordFeeds';
import { isHiddenHost } from '@/lib/friendEventsSql';
import { parseWebhookUrls, pickWebhookUrl } from '@/lib/discord';
import { parseKinds } from '@/lib/emissionRouting';
import { webhookIdOf } from '@/lib/webhookPool';

/**
 * The clips table (lib/clipRules decides, this keeps). A clip is handed to the plugin as a token;
 * only the token's hash is stored, and only a Discord reference once it posts. No video, ever.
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
  token: string | null;
}

/**
 * Turn a push's clip-worthy moments into clip orders for the plugin. Moments close to a clip already
 * held fold into it and order nothing new; the rest start clips, up to the rate cap. With no
 * destination the clip is kept as 'local' (token null): the plugin saves it and uploads nothing.
 */
export async function clipsForPush(opts: {
  userId: number;
  accountId: number;
  clanId: number | null;
  prefs: ClipPrefs;
  candidates: ClipMoment[];
  now: number;
}): Promise<ClipOrder[]> {
  const { userId, accountId, clanId, prefs, candidates, now } = opts;
  if (!prefs.on || candidates.length === 0) return [];
  const held = await db
    .select({ id: clips.id, saveAt: clips.saveAt, createdAt: clips.createdAt })
    .from(clips)
    .where(and(eq(clips.accountId, accountId), gte(clips.createdAt, new Date(now - CLIP_RATE.windowMs)), inArray(clips.status, ['pending', 'posted', 'local'])));
  const plan = planClips(
    candidates,
    held.map((c) => ({ id: c.id, saveAt: c.saveAt.getTime(), createdAt: c.createdAt.getTime() })),
    prefs,
    now,
  );

  for (const fold of plan.folds) {
    await db
      .update(clips)
      .set({ moments: sql`${clips.moments} || ${JSON.stringify(fold.moments)}::jsonb` })
      .where(and(eq(clips.id, fold.clipId), eq(clips.accountId, accountId)));
  }
  if (plan.fresh.length === 0) return [];

  const dest = await resolveClipDestination(userId, clanId, prefs);
  const orders: ClipOrder[] = [];
  for (const c of plan.fresh) {
    const token = dest ? randomBytes(24).toString('base64url') : null;
    await db.insert(clips).values({
      userId,
      accountId,
      clanId,
      tokenHash: token ? hashClipToken(token) : null,
      moments: c.moments,
      saveAt: new Date(c.saveAt),
      status: token ? 'pending' : 'local',
    });
    orders.push({ key: c.key, saveAt: c.saveAt, token });
  }
  return orders;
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
    | { status: 'local' | 'failed' | 'pending' },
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

/** A member's posted clips, newest first, for their locker. */
export async function postedClipsFor(userId: number, limit = 6): Promise<Clip[]> {
  return db
    .select()
    .from(clips)
    .where(and(eq(clips.userId, userId), eq(clips.status, 'posted')))
    .orderBy(desc(clips.postedAt))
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
