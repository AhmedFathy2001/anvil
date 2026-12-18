// The clip archive: a second copy of every posted clip in Anvil's own private Discord server, so a
// clip outlives a clan deleting its clips channel. Rules in lib/clipArchiveRules (pure).
//
// Set up on /staff/discord: the archive server's id and its two channel ids, then "Create webhooks"
// has the bot make (or reuse) up to 10 webhooks per channel. Their URLs are stored encrypted
// (lib/secretBox, under DISCORD_TOKEN_KEY) in one platform setting. Posts go round-robin across the
// two channels, each a webhook pool (lib/webhookPool). Best effort: an archive failure never touches
// the clan post; the lifecycle tick retries a few times by re-reading the clan copy's file.
//
// No video is kept on the box here either: the bytes live in memory for one post, then go.

import { and, eq, gt, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, clips, type Clip } from '@/db/schema';
import {
  ARCHIVE_HOOKS_PER_CHANNEL,
  ARCHIVE_MAX_TRIES,
  ARCHIVE_RETRY_WINDOW_MS,
  archiveChannelOrder,
  archiveRetryDue,
  archiveSetupError,
  isSnowflake,
  parseArchivePools,
  planArchiveHooks,
  type ArchivePools,
  type ChannelHook,
} from '@/lib/clipArchiveRules';
import { clipWebhookUrl } from '@/lib/clipStore';
import { deleteWebhookMessageState, deliverWebhook, readWebhookMessage, type PostedWebhookMessage } from '@/lib/discord';
import { discordRest, sharedBotToken } from '@/lib/discord-roles';
import { log } from '@/lib/logger';
import { getPlatformSetting, setPlatformSetting } from '@/lib/platformSettings';
import { decryptSecret, encryptSecret } from '@/lib/secretBox';
import { webhookIdOf } from '@/lib/webhookPool';

export const CLIP_ARCHIVE_GUILD_KEY = 'clip_archive_guild';
export const CLIP_ARCHIVE_CHANNELS_KEY = 'clip_archive_channels';
/** enc1:… of the ArchivePools JSON. Never sent to a browser. */
export const CLIP_ARCHIVE_HOOKS_KEY = 'clip_archive_hooks';

/** The key the webhook URLs are sealed with: the same one stored Discord grants use (lib/discordUserTokens). */
function sealKey(): string | null {
  const key = process.env.DISCORD_TOKEN_KEY?.trim();
  return key && key.length >= 32 ? key : null;
}

// ── Config ───────────────────────────────────────────────────────────────────────────────────────

export async function archiveConfig(): Promise<{ guildId: string | null; channelIds: string[] }> {
  const [guildId, channels] = await Promise.all([getPlatformSetting(CLIP_ARCHIVE_GUILD_KEY), getPlatformSetting(CLIP_ARCHIVE_CHANNELS_KEY)]);
  let channelIds: string[] = [];
  try {
    const v = channels ? (JSON.parse(channels) as unknown) : [];
    if (Array.isArray(v)) channelIds = v.filter((c): c is string => typeof c === 'string' && isSnowflake(c));
  } catch {
    /* unset or broken: none */
  }
  return { guildId, channelIds };
}

let poolsMemo: { at: number; pools: ArchivePools } | null = null;
const POOLS_TTL_MS = 60_000;

/** The archive's webhook pools, or none (not set up, or no key to open them). Memoised a minute. */
export async function archivePools(now = Date.now()): Promise<ArchivePools> {
  if (poolsMemo && now - poolsMemo.at < POOLS_TTL_MS) return poolsMemo.pools;
  let pools: ArchivePools = { channels: [] };
  const sealed = await getPlatformSetting(CLIP_ARCHIVE_HOOKS_KEY).catch(() => null);
  const key = sealKey();
  if (sealed && key) {
    try {
      pools = parseArchivePools(decryptSecret(sealed, key));
    } catch (err) {
      log.warn('clip-archive.unseal-failed', { err: String(err) });
    }
  }
  poolsMemo = { at: now, pools };
  return pools;
}

/** The archive webhook that owns a message, by the webhook id stored on the clip. */
export async function archiveHookUrl(webhookId: string | null): Promise<string | null> {
  if (!webhookId) return null;
  for (const ch of (await archivePools()).channels) {
    const url = ch.urls.find((u) => webhookIdOf(u) === webhookId);
    if (url) return url;
  }
  return null;
}

async function audit(actorUserId: number, eventType: string, value: Record<string, unknown>, notes: string): Promise<void> {
  // A platform action belongs to no clan: clan_id null, `platform_` prefix (read on /staff/audit).
  await db
    .insert(clanAuditLog)
    .values({ clanId: null, eventType, actorUserId, newValue: JSON.stringify(value), notes })
    .catch((err) => log.warn('clip-archive.audit-failed', { err: String(err) }));
}

export type ArchiveResult = { ok: true } | { ok: false; error: string };

/** Save the archive server and its two channels. Changing a channel drops that channel's webhooks. */
export async function saveArchiveConfig(actorUserId: number, input: { guildId: string; channelIds: string[] }): Promise<ArchiveResult> {
  const guildId = input.guildId.trim();
  const channelIds = input.channelIds.map((c) => c.trim()).filter(Boolean);
  if (guildId && !isSnowflake(guildId)) return { ok: false, error: 'A server id is a long number (Copy Server ID in Discord).' };
  if (channelIds.some((c) => !isSnowflake(c))) return { ok: false, error: 'A channel id is a long number (Copy Channel ID in Discord).' };
  if (new Set(channelIds).size !== channelIds.length) return { ok: false, error: 'Use two different channels.' };
  if (channelIds.length > 2) return { ok: false, error: 'Two channels at most.' };
  await setPlatformSetting(CLIP_ARCHIVE_GUILD_KEY, guildId || null);
  await setPlatformSetting(CLIP_ARCHIVE_CHANNELS_KEY, channelIds.length ? JSON.stringify(channelIds) : null);
  // Keep only the pools of channels still listed; the rest are stale.
  const pools = await archivePools(0);
  const kept = pools.channels.filter((c) => channelIds.includes(c.channelId));
  if (kept.length !== pools.channels.length) await storePools({ channels: kept });
  await audit(actorUserId, 'platform_clip_archive_set', { guildId: guildId || null, channelIds }, 'Clip archive server set');
  return { ok: true };
}

async function storePools(pools: ArchivePools): Promise<void> {
  const key = sealKey();
  if (!key) throw new Error('no DISCORD_TOKEN_KEY');
  await setPlatformSetting(CLIP_ARCHIVE_HOOKS_KEY, pools.channels.length ? encryptSecret(JSON.stringify(pools), key) : null);
  poolsMemo = null;
}

async function discordError(res: Response): Promise<number | null> {
  return (((await res.json().catch(() => ({}))) as { code?: number }).code ?? null) as number | null;
}

/**
 * Have the bot make (or reuse) the archive webhooks in both channels, and store their URLs sealed.
 * Idempotent: webhooks named "Anvil archive N" that are already there are kept, only the missing
 * ones are made. Needs Manage Webhooks in both channels.
 */
export async function createArchiveWebhooks(actorUserId: number): Promise<{ ok: true; counts: Record<string, number> } | { ok: false; error: string }> {
  const token = sharedBotToken();
  if (!token) return { ok: false, error: 'This deployment has no Discord bot token (DISCORD_BOT_TOKEN).' };
  if (!sealKey()) return { ok: false, error: 'Set DISCORD_TOKEN_KEY (32+ characters) so the webhooks can be stored encrypted.' };
  const { guildId, channelIds } = await archiveConfig();
  if (!guildId || channelIds.length === 0) return { ok: false, error: 'Save the server id and the two channel ids first.' };

  const channels: ArchivePools['channels'] = [];
  const counts: Record<string, number> = {};
  for (const channelId of channelIds) {
    // The channel has to be in the archive server: never make webhooks in some other server.
    const chRes = await discordRest(token, `/channels/${channelId}`);
    if (!chRes.ok) return { ok: false, error: archiveSetupError(chRes.status, await discordError(chRes), channelId) };
    const ch = (await chRes.json()) as { guild_id?: string };
    if (ch.guild_id !== guildId) return { ok: false, error: `Channel ${channelId} is not in the archive server.` };

    const listRes = await discordRest(token, `/channels/${channelId}/webhooks`);
    if (!listRes.ok) return { ok: false, error: archiveSetupError(listRes.status, await discordError(listRes), channelId) };
    const existing = (await listRes.json()) as ChannelHook[];
    const plan = planArchiveHooks(existing, ARCHIVE_HOOKS_PER_CHANNEL);
    const hooks = [...plan.keep];
    for (const name of plan.create) {
      const res = await discordRest(token, `/channels/${channelId}/webhooks`, { method: 'POST', body: JSON.stringify({ name }) });
      if (!res.ok) {
        const error = archiveSetupError(res.status, await discordError(res), channelId);
        // Keep what was made so far: a second press reuses it.
        if (hooks.length) channels.push({ channelId, urls: hooks.map(hookUrl) });
        if (channels.length) await storePools({ channels });
        return { ok: false, error };
      }
      hooks.push((await res.json()) as ChannelHook);
    }
    channels.push({ channelId, urls: hooks.filter((h) => h.token).map(hookUrl) });
    counts[channelId] = hooks.length;
  }
  await storePools({ channels });
  await audit(actorUserId, 'platform_clip_archive_webhooks', { guildId, counts }, 'Clip archive webhooks made');
  return { ok: true, counts };
}

const hookUrl = (h: ChannelHook) => `https://discord.com/api/webhooks/${h.id}/${h.token}`;

/** For the staff page: what is set up, with no URL or token in it. */
export async function archiveStatus(): Promise<{
  guildId: string | null;
  channelIds: string[];
  hooks: Record<string, number>;
  keySet: boolean;
  botSet: boolean;
  archived: number;
  waiting: number;
}> {
  const [{ guildId, channelIds }, pools] = await Promise.all([archiveConfig(), archivePools(0)]);
  const hooks: Record<string, number> = {};
  for (const c of pools.channels) hooks[c.channelId] = c.urls.length;
  // clan-scope: global -- counts only, across every clan, for the platform's own archive.
  const [row] = await db
    .select({
      archived: sql<number>`count(*) filter (where ${clips.archiveMessageId} is not null)::int`,
      waiting: sql<number>`count(*) filter (where ${clips.archiveMessageId} is null and ${clips.archiveTries} < ${ARCHIVE_MAX_TRIES} and ${clips.postedAt} > now() - make_interval(secs => ${ARCHIVE_RETRY_WINDOW_MS / 1000}))::int`,
    })
    .from(clips)
    .where(and(eq(clips.status, 'posted'), isNull(clips.removedAt)));
  return { guildId, channelIds, hooks, keySet: !!sealKey(), botSet: !!sharedBotToken(), archived: row?.archived ?? 0, waiting: row?.waiting ?? 0 };
}

// ── Posting the copy ─────────────────────────────────────────────────────────────────────────────

let turn = 0;

/** Post one file to the archive: the next channel in turn, the other if that one fails. */
async function postToArchive(
  clipId: number,
  file: { bytes: ArrayBuffer; filename: string },
  embeds: Record<string, unknown>[],
): Promise<{ webhookUrl: string; message: PostedWebhookMessage } | null> {
  const pools = await archivePools();
  const order = archiveChannelOrder(pools.channels.map((c) => c.urls.length), turn++);
  if (order.length === 0) return null;
  const payloadJson = JSON.stringify({ content: `Clip ${clipId}`, embeds: embeds.slice(0, 1), allowed_mentions: { parse: [] } });
  for (const i of order) {
    const ch = pools.channels[i];
    const result = await deliverWebhook(
      { urls: ch.urls, cursorKey: `clip-archive:${ch.channelId}` },
      () => {
        const form = new FormData();
        form.append('payload_json', payloadJson);
        form.append('files[0]', new Blob([file.bytes]), file.filename);
        return { method: 'POST', body: form };
      },
      { wait: true },
    );
    if (result.ok && result.response && result.webhookUrl) {
      const message = (await result.response.json().catch(() => ({}))) as PostedWebhookMessage;
      if (message.id) return { webhookUrl: result.webhookUrl, message };
    }
    log.warn('clip-archive.post-failed', { clipId, channelId: ch.channelId, status: result.status });
    // Too big for the archive server is too big for the other channel too.
    if (result.status === 413) return null;
  }
  return null;
}

/** Post the archive copy and keep its reference. False when it didn't post (counted as a try). */
async function archiveNow(clipId: number, file: { bytes: ArrayBuffer; filename: string }, embeds: Record<string, unknown>[]): Promise<boolean> {
  let posted: Awaited<ReturnType<typeof postToArchive>> = null;
  try {
    posted = await postToArchive(clipId, file, embeds);
  } catch (err) {
    log.warn('clip-archive.post-exception', { clipId, err: String(err) });
  }
  if (!posted) {
    await db
      .update(clips)
      .set({ archiveTries: sql`${clips.archiveTries} + 1`, archiveTriedAt: new Date() })
      .where(eq(clips.id, clipId))
      .catch(() => undefined);
    return false;
  }
  const attachment = posted.message.attachments?.[0];
  // Only onto a clip that is still there: one its owner deleted (or the clan took down) meanwhile gets its copy taken back.
  const kept = await db
    .update(clips)
    .set({
      archiveWebhookId: webhookIdOf(posted.webhookUrl),
      archiveChannelId: posted.message.channel_id ?? null,
      archiveMessageId: posted.message.id!,
      archiveAttachmentId: attachment?.id ?? null,
      archiveFilename: attachment?.filename ?? file.filename,
      archiveTriedAt: new Date(),
    })
    .where(and(eq(clips.id, clipId), isNull(clips.removedAt), isNull(clips.clanHiddenAt), isNull(clips.archiveMessageId)))
    .returning({ id: clips.id });
  if (kept.length === 0) await deleteWebhookMessageState(posted.webhookUrl, posted.message.id!).catch(() => undefined);
  return true;
}

/** Archive copies held in memory right now; past this one is left to the retry (which re-reads the file from Discord). */
let inFlight = 0;
const MAX_IN_FLIGHT = 2;

/**
 * After a clip posted: send the same file to the archive, in the background. Never awaited by the
 * upload route and never throws. Skipped (left to the retry) when the archive isn't set up or two
 * copies are already in flight.
 */
export function archiveClipSoon(clipId: number, file: { bytes: ArrayBuffer; filename: string }, embed: Record<string, unknown>): void {
  if (inFlight >= MAX_IN_FLIGHT) return;
  inFlight++;
  void (async () => {
    try {
      if ((await archivePools()).channels.length === 0) return;
      await archiveNow(clipId, file, [embed]);
    } catch (err) {
      log.warn('clip-archive.background-failed', { clipId, err: String(err) });
    } finally {
      inFlight--;
    }
  })();
}

// ── Retry ────────────────────────────────────────────────────────────────────────────────────────

/** The largest file the retry downloads back from Discord. */
const MAX_FETCH_BYTES = 26 * 1024 * 1024;
const CDN_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);

async function downloadAttachment(url: string): Promise<ArrayBuffer | null> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !CDN_HOSTS.has(u.hostname)) return null;
  const res = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!res?.ok) return null;
  if (Number(res.headers.get('content-length') || 0) > MAX_FETCH_BYTES) return null;
  const buf = await res.arrayBuffer().catch(() => null);
  return buf && buf.byteLength <= MAX_FETCH_BYTES ? buf : null;
}

let retrying = false;
let lastRetry = 0;
const RETRY_EVERY_MS = 10 * 60_000;
const RETRY_BATCH = 3;

/**
 * Clips that posted but have no archive copy yet (the archive was busy, down or not set up then):
 * re-read the clan copy for a fresh link, download it into memory, post it to the archive. A few per
 * run, every ten minutes, backing off per clip. Detached from the lifecycle tick.
 */
export async function runClipArchiveRetry(nowMs: number = Date.now()): Promise<{ tried: number; archived: number }> {
  if (retrying || nowMs - lastRetry < RETRY_EVERY_MS) return { tried: 0, archived: 0 };
  lastRetry = nowMs;
  if ((await archivePools()).channels.length === 0) return { tried: 0, archived: 0 };
  retrying = true;
  let tried = 0;
  let archived = 0;
  try {
    // clan-scope: global -- the platform's own archive upkeep across every clan's posted clips.
    const rows = await db
      .select()
      .from(clips)
      .where(
        and(
          eq(clips.status, 'posted'),
          isNull(clips.removedAt),
          isNull(clips.archiveMessageId),
          // Taken down by the clan's staff on the site: never copied into the archive.
          isNull(clips.clanHiddenAt),
          isNotNull(clips.messageId),
          // Posted without an OBS video (lib/clipRenders): its message holds only the poster still, never a clip to copy.
          or(isNull(clips.postVia), ne(clips.postVia, 'render'), and(isNotNull(clips.filename), ne(clips.filename, ''))),
          lt(clips.archiveTries, ARCHIVE_MAX_TRIES),
          gt(clips.postedAt, new Date(nowMs - ARCHIVE_RETRY_WINDOW_MS)),
          or(isNull(clips.archiveTriedAt), lt(clips.archiveTriedAt, new Date(nowMs - 15 * 60_000))),
        ),
      )
      .orderBy(clips.postedAt)
      .limit(RETRY_BATCH * 4);
    const due = rows
      .filter((c) => archiveRetryDue({ tries: c.archiveTries, triedAt: c.archiveTriedAt?.getTime() ?? null, postedAt: c.postedAt?.getTime() ?? null }, nowMs))
      .slice(0, RETRY_BATCH);
    for (const clip of due) {
      tried++;
      const hook = await clipWebhookUrl(clip);
      const read = hook && clip.messageId ? await readWebhookMessage(hook, clip.messageId) : null;
      const message = read?.state === 'ok' ? (read.message as PostedWebhookMessage & { embeds?: Record<string, unknown>[] }) : null;
      const attachment = message?.attachments?.find((a) => a.filename === clip.filename) ?? message?.attachments?.[0];
      const bytes = attachment?.url ? await downloadAttachment(attachment.url) : null;
      if (!bytes) {
        await db.update(clips).set({ archiveTries: sql`${clips.archiveTries} + 1`, archiveTriedAt: new Date() }).where(eq(clips.id, clip.id));
        continue;
      }
      if (await archiveNow(clip.id, { bytes, filename: attachment?.filename ?? clip.filename ?? 'clip.mp4' }, message?.embeds ?? [])) archived++;
    }
  } finally {
    retrying = false;
  }
  if (tried) log.info('clip-archive.retry', { tried, archived });
  return { tried, archived };
}

// ── Reading and deleting the copy ────────────────────────────────────────────────────────────────

/** The archive copy's message, read back for a fresh link. 'gone' when it, or its webhook, is no more. */
export async function readArchiveCopy(clip: Clip): Promise<{ state: 'ok'; message: PostedWebhookMessage } | { state: 'gone' | 'error' }> {
  if (!clip.archiveMessageId) return { state: 'gone' };
  const hook = await archiveHookUrl(clip.archiveWebhookId);
  if (!hook) return { state: 'gone' };
  return readWebhookMessage(hook, clip.archiveMessageId);
}

/** Delete the archive copy. 'none' when there is none (or its webhook is no longer known). */
export async function deleteArchiveCopy(clip: Clip): Promise<'deleted' | 'none' | 'error'> {
  if (!clip.archiveMessageId) return 'none';
  const hook = await archiveHookUrl(clip.archiveWebhookId);
  if (!hook) return 'none';
  return deleteWebhookMessageState(hook, clip.archiveMessageId);
}
