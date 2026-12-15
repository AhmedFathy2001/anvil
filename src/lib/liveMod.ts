import { and, desc, eq, gt, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { db } from '@/db';
import { replayLiveSuspensions, replayStreamChat, replayStreamChatBans, replayStreamChatSettings, replayStreamModLog, replayStreamMods, replayStreams, replayStreamViewers, users } from '@/db/schema';
import { KEEP_END_GRACE_MS } from '@/lib/liveKeepRules';
import { log } from '@/lib/logger';
import { viewerHostRole } from '@/lib/liveHost';
import type { HostRole } from '@/lib/liveHostRules';
import {
  MOD_ACT_REFUSED,
  MOD_LOG_PAGE,
  STREAM_MODS_MAX,
  chatModeChoices,
  cleanBlockedWords,
  mayModAct,
  modLogLine,
  readChatMode,
  readChatSettings,
  readSlow,
  suspended,
  suspendedMessage,
  type ChatMode,
  type ChatSettings,
  type ModAction,
  type ModLogKind,
} from '@/lib/liveModRules';
import type { StreamRow } from '@/lib/liveStream';
import { LIVE_IDLE_MS, LIVE_VIEWER_TTL_MS, streamLive } from '@/lib/liveStreamRules';
import { reelEndNotice } from '@/lib/push/reelWire';

/**
 * Running a live stream, the database half (lib/liveModRules has the rules): the streamer's chat
 * settings, their own stream mods, the moderation log, the Moderation tab's state, and ending a
 * stream (the streamer from the host bar, staff from /staff/live) with word to the streamer's Reel.
 * Who the actor is and what the stream is are read here, never taken from the browser.
 */

export type Act = { ok: true } | { ok: false; status: number; error: string };

export async function chatSettingsOf(streamerId: number): Promise<ChatSettings> {
  const [row] = await db
    .select({ slowS: replayStreamChatSettings.slowS, mode: replayStreamChatSettings.mode, words: replayStreamChatSettings.words })
    .from(replayStreamChatSettings)
    .where(eq(replayStreamChatSettings.streamerId, streamerId))
    .limit(1);
  return readChatSettings(row ?? null);
}

/** One row in the stream's moderation log. Never fails the act it records. */
export async function logMod(s: Pick<StreamRow, 'id' | 'userId'>, actorId: number | null, kind: ModLogKind, targetId: number | null = null, detail: string | null = null): Promise<void> {
  await db
    .insert(replayStreamModLog)
    .values({ streamId: s.id, streamerId: s.userId, actorId, kind, targetId, detail: detail?.slice(0, 200) ?? null })
    .catch((err: unknown) => log.warn('live-mod.log-failed', { streamId: s.id, kind }, err));
}

export interface BanRow {
  userId: number;
  name: string;
  kind: 'timeout' | 'ban';
  /** Epoch ms a timeout ends; null for a ban. */
  until: number | null;
  by: string | null;
}

export interface ModRow {
  userId: number;
  name: string;
  /** 'stream': named here, removable. 'space': staff of the streamer's creator space (managed there). */
  source: 'stream' | 'space';
}

export interface ModPanel {
  role: HostRole;
  settings: ChatSettings;
  modeChoices: ReturnType<typeof chatModeChoices>;
  bans: BanRow[];
  log: { id: number; text: string; at: string }[];
  /** The streamer only: their mods, and who chatted on this stream to pick a new one from. */
  mods: ModRow[] | null;
  chatters: { userId: number; name: string }[] | null;
  modsMax: number;
  now: number;
}

/** The Moderation tab, for the streamer or one of their mods; null for anyone else. */
export async function modPanel(s: StreamRow, viewerId: number | null, now = Date.now()): Promise<ModPanel | null> {
  const role = await viewerHostRole(s, viewerId);
  if (!role) return null;
  const settings = await chatSettingsOf(s.userId);
  const by = alias(users, 'by_user');
  const banRows = await db
    .select({ userId: replayStreamChatBans.userId, name: users.displayName, kind: replayStreamChatBans.kind, until: replayStreamChatBans.until, by: by.displayName })
    .from(replayStreamChatBans)
    .innerJoin(users, eq(users.id, replayStreamChatBans.userId))
    .leftJoin(by, eq(by.id, replayStreamChatBans.byUserId))
    .where(and(eq(replayStreamChatBans.streamerId, s.userId), or(eq(replayStreamChatBans.kind, 'ban'), gt(replayStreamChatBans.until, new Date(now)))))
    .orderBy(desc(replayStreamChatBans.createdAt))
    .limit(200);
  const actor = alias(users, 'actor_user');
  const target = alias(users, 'target_user');
  const logRows = await db
    .select({ id: replayStreamModLog.id, kind: replayStreamModLog.kind, actor: actor.displayName, target: target.displayName, detail: replayStreamModLog.detail, at: replayStreamModLog.createdAt })
    .from(replayStreamModLog)
    .leftJoin(actor, eq(actor.id, replayStreamModLog.actorId))
    .leftJoin(target, eq(target.id, replayStreamModLog.targetId))
    .where(eq(replayStreamModLog.streamId, s.id))
    .orderBy(desc(replayStreamModLog.id))
    .limit(MOD_LOG_PAGE);
  let mods: ModRow[] | null = null;
  let chatters: { userId: number; name: string }[] | null = null;
  if (role === 'owner') {
    mods = await modsOf(s.userId);
    const taken = new Set([s.userId, ...mods.map((m) => m.userId), ...banRows.map((b) => b.userId)]);
    const recent = await db
      .select({ userId: replayStreamChat.userId, name: users.displayName, last: sql<number>`max(${replayStreamChat.id})` })
      .from(replayStreamChat)
      .innerJoin(users, eq(users.id, replayStreamChat.userId))
      .where(eq(replayStreamChat.streamId, s.id))
      .groupBy(replayStreamChat.userId, users.displayName)
      .orderBy(desc(sql`max(${replayStreamChat.id})`))
      .limit(60);
    chatters = recent.filter((r) => !taken.has(r.userId)).map((r) => ({ userId: r.userId, name: r.name ?? 'Someone' }));
  }
  return {
    role,
    settings,
    modeChoices: chatModeChoices(settings.mode, s.clanId != null),
    bans: banRows.map((b) => ({ userId: b.userId, name: b.name ?? 'Someone', kind: b.kind === 'timeout' ? 'timeout' : 'ban', until: b.kind === 'timeout' && b.until ? b.until.getTime() : null, by: b.by })),
    log: logRows.map((r) => ({ id: r.id, text: modLogLine(r.kind, r.actor ?? 'Someone', r.target, r.detail), at: r.at.toISOString() })),
    mods,
    chatters,
    modsMax: STREAM_MODS_MAX,
    now,
  };
}

/** The streamer's mods: those named on a stream (removable), then their creator space's staff. */
export async function modsOf(streamerId: number): Promise<ModRow[]> {
  const named = await db
    .select({ userId: replayStreamMods.userId, name: users.displayName })
    .from(replayStreamMods)
    .innerJoin(users, eq(users.id, replayStreamMods.userId))
    .where(eq(replayStreamMods.streamerId, streamerId))
    .orderBy(replayStreamMods.createdAt);
  const space = await db.execute<{ user_id: number; name: string | null }>(sql`
    select distinct s.user_id, u.display_name as name
    from clan_staff s
    join clans c on c.id = s.clan_id and c.kind = 'creator'
    join users u on u.id = s.user_id
    where s.user_id <> ${streamerId}
      and s.role in ('moderator', 'treasurer', 'admin', 'owner')
      and exists (select 1 from clan_staff o where o.clan_id = c.id and o.user_id = ${streamerId} and o.role = 'owner')
  `);
  const seen = new Set(named.map((n) => n.userId));
  return [
    ...named.map((n) => ({ userId: n.userId, name: n.name ?? 'Someone', source: 'stream' as const })),
    ...space.rows.filter((r) => !seen.has(r.user_id)).map((r) => ({ userId: r.user_id, name: r.name ?? 'Someone', source: 'space' as const })),
  ];
}

const idOf = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 2_147_483_647 ? v : null);

/**
 * A change from the Moderation tab (POST /api/live/:key/mod): slow mode, who may chat, blocked words
 * (the streamer), lifting a ban or timeout, adding or removing a mod (the streamer). `lift` goes
 * through lib/streamChat's checks via `liftFn` so a mod still can't lift what they couldn't impose.
 */
export async function modAct(s: StreamRow, actorId: number, body: unknown, liftFn: (s: StreamRow, actorId: number, targetId: number) => Promise<Act>): Promise<Act> {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const action = typeof b.action === 'string' ? (b.action as ModAction) : null;
  if (!action || !['slow', 'mode', 'words', 'lift', 'addMod', 'removeMod'].includes(action)) return { ok: false, status: 400, error: 'Unknown action' };
  const role = await viewerHostRole(s, actorId);
  if (!mayModAct(role, action)) return { ok: false, status: 403, error: role ? MOD_ACT_REFUSED.owner : MOD_ACT_REFUSED.none };
  const now = new Date();
  const upsert = async (set: Partial<{ slowS: number; mode: ChatMode; words: string[] }>) => {
    const cur = await chatSettingsOf(s.userId);
    await db
      .insert(replayStreamChatSettings)
      .values({ streamerId: s.userId, slowS: set.slowS ?? cur.slowS, mode: set.mode ?? cur.mode, words: set.words ?? cur.words, updatedAt: now })
      .onConflictDoUpdate({ target: replayStreamChatSettings.streamerId, set: { ...set, updatedAt: now } });
  };
  switch (action) {
    case 'slow': {
      const v = readSlow(b.slowS);
      if (v == null) return { ok: false, status: 400, error: 'Pick off, 3, 10 or 30 seconds.' };
      await upsert({ slowS: v });
      await logMod(s, actorId, 'slow', null, String(v));
      return { ok: true };
    }
    case 'mode': {
      const m = readChatMode(b.mode);
      if (!m) return { ok: false, status: 400, error: 'Pick who may chat.' };
      const cur = await chatSettingsOf(s.userId);
      const choice = chatModeChoices(cur.mode, s.clanId != null).find((c) => c.value === m)!;
      if (choice.disabled) return { ok: false, status: 409, error: choice.why! };
      await upsert({ mode: m });
      await logMod(s, actorId, 'mode', null, m);
      return { ok: true };
    }
    case 'words': {
      const c = cleanBlockedWords(b.words);
      if (!c.ok) return { ok: false, status: 400, error: c.error };
      const before = (await chatSettingsOf(s.userId)).words;
      await upsert({ words: c.words });
      const added = c.words.filter((w) => !before.includes(w)).length;
      const removed = before.filter((w) => !c.words.includes(w)).length;
      // The words themselves stay out of the log: a mod reading it needn't see the list.
      await logMod(s, actorId, 'words', null, [added ? `${added} added` : '', removed ? `${removed} removed` : ''].filter(Boolean).join(', ') || null);
      return { ok: true };
    }
    case 'lift': {
      const target = idOf(b.userId);
      if (!target) return { ok: false, status: 400, error: 'Pick who.' };
      return liftFn(s, actorId, target);
    }
    case 'addMod': {
      const target = idOf(b.userId);
      if (!target || target === s.userId) return { ok: false, status: 400, error: 'Pick someone from the chat.' };
      // Only someone who chatted on this stream: the streamer picks from what they see, not by id.
      const [chatted] = await db.select({ id: replayStreamChat.id }).from(replayStreamChat).where(and(eq(replayStreamChat.streamId, s.id), eq(replayStreamChat.userId, target))).limit(1);
      if (!chatted) return { ok: false, status: 400, error: 'Pick someone who chatted on this stream.' };
      const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(replayStreamMods).where(eq(replayStreamMods.streamerId, s.userId));
      if (n >= STREAM_MODS_MAX) return { ok: false, status: 409, error: `You can have ${STREAM_MODS_MAX} mods. Remove one first.` };
      const added = await db.insert(replayStreamMods).values({ streamerId: s.userId, userId: target, addedBy: actorId }).onConflictDoNothing().returning({ userId: replayStreamMods.userId });
      // A new mod isn't held by an old timeout.
      if (added.length) {
        await db.delete(replayStreamChatBans).where(and(eq(replayStreamChatBans.streamerId, s.userId), eq(replayStreamChatBans.userId, target)));
        await logMod(s, actorId, 'mod_add', target);
      }
      return { ok: true };
    }
    case 'removeMod': {
      const target = idOf(b.userId);
      if (!target) return { ok: false, status: 400, error: 'Pick who.' };
      const gone = await db
        .delete(replayStreamMods)
        .where(and(eq(replayStreamMods.streamerId, s.userId), eq(replayStreamMods.userId, target)))
        .returning({ userId: replayStreamMods.userId });
      if (!gone.length) return { ok: false, status: 404, error: 'They aren’t a mod here. Space staff are managed in your space’s settings.' };
      await logMod(s, actorId, 'mod_remove', target);
      return { ok: true };
    }
  }
  return { ok: false, status: 400, error: 'Unknown action' };
}

/**
 * Ends a running stream now: the row is marked ended (viewers see it end; Reel's next batches are
 * refused past the grace) and the streamer's Reel is told to stop (lib/push/reelWire endLive).
 * `by` the streamer (from the host bar) or staff (from /staff/live). False when it had already ended.
 */
export async function endStream(s: Pick<StreamRow, 'id' | 'userId' | 'accountId'>, actorId: number, by: 'streamer' | 'staff', now = Date.now()): Promise<boolean> {
  const done = await db
    .update(replayStreams)
    .set({ endedAt: new Date(now), endedBy: by })
    .where(and(eq(replayStreams.id, s.id), isNull(replayStreams.endedAt)))
    .returning({ id: replayStreams.id, delayMs: replayStreams.delayMs });
  if (!done.length) return false;
  const notice = reelEndNotice(s.accountId, by);
  if (notice) await db.execute(sql`select pg_notify('anvil_push', ${notice})`).catch((err: unknown) => log.warn('reel.end-notify-failed', { streamId: s.id }, err));
  await logMod(s, actorId, 'end', null, by);
  // A kept replay (lib/liveKeep) is closed once Reel's last batches have landed; the page and the cleanup close it otherwise.
  setTimeout(() => void import('@/lib/liveKeep').then((m) => m.finishKeep(s.id)).catch((err: unknown) => log.warn('live-keep.finish-failed', { streamId: s.id }, err)), Math.max(KEEP_END_GRACE_MS, done[0].delayMs) + 1_000).unref?.();
  return true;
}

/** The streamer ends their own stream from the host bar (POST /api/live/:key/end). Mods can't. */
export async function hostEnd(s: StreamRow, actorId: number, now = Date.now()): Promise<Act> {
  if ((await viewerHostRole(s, actorId)) !== 'owner') return { ok: false, status: 403, error: 'Only the streamer can end the stream.' };
  if (!streamLive(s.endedAt?.getTime() ?? null, s.lastSeenAt.getTime(), now)) return { ok: false, status: 409, error: 'The stream has already ended.' };
  await endStream(s, actorId, 'streamer', now);
  return { ok: true };
}

// ── Suspensions ─────────────────────────────────────────────────────────────────────────────────

/** Why this person may not go live now (staff suspended them), or null. Read when a stream opens. */
export async function liveSuspensionOf(userId: number, now = Date.now()): Promise<string | null> {
  const [row] = await db.select({ until: replayLiveSuspensions.until }).from(replayLiveSuspensions).where(eq(replayLiveSuspensions.userId, userId)).limit(1);
  return suspended(row, now) ? suspendedMessage(row!.until) : null;
}

/** How many watch each of these streams now. */
export async function viewersOf(streamIds: number[], now = Date.now()): Promise<Map<number, number>> {
  if (!streamIds.length) return new Map();
  const rows = await db
    .select({ id: replayStreamViewers.streamId, n: sql<number>`count(*)::int` })
    .from(replayStreamViewers)
    .where(and(inArray(replayStreamViewers.streamId, streamIds), gte(replayStreamViewers.seenAt, new Date(now - LIVE_VIEWER_TTL_MS))))
    .groupBy(replayStreamViewers.streamId);
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** Streams still running (not ended, heard from within the idle window), newest first. */
export function runningWhere(now: number) {
  return and(isNull(replayStreams.endedAt), gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS)));
}

