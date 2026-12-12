import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { replayStreamChat, replayStreamChatBans, users } from '@/db/schema';
import { BURST_MAX, BURST_WINDOW_MS, PERSON_GAP_MS, checkBody, cleanName, timeoutMinutes, waitFor } from '@/lib/eventChatRules';
import { modRoleFor } from '@/lib/liveClips';
import { offerChatToReel } from '@/lib/reelPush';
import type { StreamRow } from '@/lib/liveStream';
import { streamLive } from '@/lib/liveStreamRules';
import { STREAM_CHAT_PAGE, isModRole, mayModerateStream, mayModerateUser } from '@/lib/liveViewerRules';

/**
 * A live stream's chat (drizzle/0365): beside the picture, per stream. The event chat's rules do the
 * house-keeping (lib/eventChatRules: what a line may say, a person's pace, the flood guard); the
 * streamer and their mods (lib/liveViewerRules mayModerateStream) remove lines and time out or ban
 * a viewer from all of the streamer's chats. Who may read is who may watch (the route's streamGate).
 */

export interface ChatLine {
  id: number;
  name: string;
  body: string;
  mod: boolean;
  /** Said by the streamer (the host tag). */
  host: boolean;
  mine: boolean;
  userId: number | null;
  at: string;
}

export interface ChatState {
  lines: ChatLine[];
  signedIn: boolean;
  /** The streamer or one of their mods: line menus show. */
  moderator: boolean;
  /** Why they can't post now (signed out, timed out, banned, the stream ended); null: they can. */
  lock: string | null;
}

/** When this person was last heard, and their recent sends (the flood guard), per stream. In memory, like the event chat's. */
const lastSent = new Map<string, number>();
const bursts = new Map<string, number[]>();

async function blockOf(streamerId: number, userId: number, now: number): Promise<string | null> {
  const [b] = await db
    .select({ kind: replayStreamChatBans.kind, until: replayStreamChatBans.until })
    .from(replayStreamChatBans)
    .where(and(eq(replayStreamChatBans.streamerId, streamerId), eq(replayStreamChatBans.userId, userId)))
    .limit(1);
  if (!b) return null;
  if (b.kind === 'ban') return 'The streamer has banned you from their chat.';
  if (b.until && b.until.getTime() > now) return `You are timed out for ${Math.ceil((b.until.getTime() - now) / 60_000)} more minutes.`;
  return null;
}

/** The newest lines (after `afterId` when given), oldest first, and what this viewer may do. */
export async function chatState(s: StreamRow, viewerId: number | null, afterId: number | null, now = Date.now()): Promise<ChatState> {
  const rows = await db
    .select({ id: replayStreamChat.id, userId: replayStreamChat.userId, name: replayStreamChat.name, body: replayStreamChat.body, mod: replayStreamChat.fromMod, at: replayStreamChat.createdAt })
    .from(replayStreamChat)
    .where(and(eq(replayStreamChat.streamId, s.id), isNull(replayStreamChat.deletedAt), afterId ? gt(replayStreamChat.id, afterId) : undefined))
    .orderBy(desc(replayStreamChat.id))
    .limit(STREAM_CHAT_PAGE);
  const moderator = mayModerateStream(viewerId, s.userId, viewerId != null && viewerId !== s.userId ? await modRoleFor(s.userId, viewerId) : null);
  let lock: string | null = null;
  if (viewerId == null) lock = 'Sign in to chat.';
  else if (!streamLive(s.endedAt?.getTime() ?? null, s.lastSeenAt.getTime(), now)) lock = 'The stream has ended.';
  else if (viewerId !== s.userId) lock = await blockOf(s.userId, viewerId, now);
  return {
    lines: rows.reverse().map((r) => ({ id: r.id, name: r.name, body: r.body, mod: r.mod, host: r.userId === s.userId, mine: r.userId === viewerId, userId: moderator ? r.userId : null, at: r.at.toISOString() })),
    signedIn: viewerId != null,
    moderator,
    lock,
  };
}

export type ChatAct = { ok: true } | { ok: false; status: number; error: string };

export async function sendLine(s: StreamRow, userId: number, raw: unknown, now = Date.now()): Promise<ChatAct> {
  if (!streamLive(s.endedAt?.getTime() ?? null, s.lastSeenAt.getTime(), now)) return { ok: false, status: 409, error: 'The stream has ended.' };
  const owner = userId === s.userId;
  const modRole = owner ? null : await modRoleFor(s.userId, userId);
  const mod = owner || isModRole(modRole);
  if (!owner) {
    const block = await blockOf(s.userId, userId, now);
    if (block) return { ok: false, status: 403, error: block };
  }
  const checked = checkBody(typeof raw === 'string' ? raw : '', { staff: mod });
  if (!checked.ok) return { ok: false, status: 400, error: checked.reason };
  const key = `${s.id}:${userId}`;
  const wait = waitFor(lastSent.get(key), now, false, mod, PERSON_GAP_MS);
  if (wait > 0) return { ok: false, status: 429, error: `Wait ${Math.ceil(wait / 1000)}s.` };
  if (!mod) {
    const recent = (bursts.get(key) ?? []).filter((t) => t > now - BURST_WINDOW_MS);
    if (recent.length >= BURST_MAX) return { ok: false, status: 429, error: 'Slow down a little.' };
    recent.push(now);
    bursts.set(key, recent);
  }
  if (lastSent.size > 20_000) lastSent.clear();
  if (bursts.size > 20_000) bursts.clear();
  lastSent.set(key, now);
  const [u] = await db.select({ name: users.displayName, banned: users.banned }).from(users).where(eq(users.id, userId)).limit(1);
  const name = cleanName(u?.name);
  await db.insert(replayStreamChat).values({ streamId: s.id, userId, name, body: checked.body, fromMod: mod });
  // Into the streamer's game chat (Anvil Reel): a viewer's line, never their own, never from a banned account.
  if (!owner && !u?.banned) await offerChatToReel(s.accountId, name, checked.body, now);
  return { ok: true };
}

/** Facts for a moderation act: the actor may moderate, the target is someone they may act on. */
async function modCheck(s: StreamRow, actorId: number, targetId: number): Promise<ChatAct> {
  const actorOwner = actorId === s.userId;
  if (!mayModerateStream(actorId, s.userId, actorOwner ? null : await modRoleFor(s.userId, actorId))) return { ok: false, status: 403, error: 'Only the streamer and their mods can do that.' };
  const targetOwner = targetId === s.userId;
  const targetMod = !targetOwner && isModRole(await modRoleFor(s.userId, targetId));
  if (!mayModerateUser({ userId: actorId, owner: actorOwner }, { userId: targetId, owner: targetOwner, mod: targetMod })) return { ok: false, status: 403, error: 'You can’t do that to them.' };
  return { ok: true };
}

/** Removes a line (kept for a report, no longer served). Your own line, or one you may moderate. */
export async function deleteLine(s: StreamRow, actorId: number, id: number): Promise<ChatAct> {
  const [line] = await db.select({ userId: replayStreamChat.userId }).from(replayStreamChat).where(and(eq(replayStreamChat.id, id), eq(replayStreamChat.streamId, s.id), isNull(replayStreamChat.deletedAt))).limit(1);
  if (!line) return { ok: false, status: 404, error: 'That line is gone.' };
  if (line.userId !== actorId) {
    const ok = await modCheck(s, actorId, line.userId);
    if (!ok.ok) return ok;
  }
  await db.update(replayStreamChat).set({ deletedAt: new Date(), deletedBy: actorId }).where(eq(replayStreamChat.id, id));
  return { ok: true };
}

/** A timeout (`minutes`, a preset or a number) or a ban, across all of the streamer's chats; their lines here go too. */
export async function sanction(s: StreamRow, actorId: number, targetId: number, kind: 'timeout' | 'ban', minutesRaw: unknown, now = Date.now()): Promise<ChatAct> {
  const ok = await modCheck(s, actorId, targetId);
  if (!ok.ok) return ok;
  let until: Date | null = null;
  if (kind === 'timeout') {
    const m = timeoutMinutes(minutesRaw ?? '5m');
    if (!m) return { ok: false, status: 400, error: 'Pick how long.' };
    until = new Date(now + m * 60_000);
  }
  await db
    .insert(replayStreamChatBans)
    .values({ streamerId: s.userId, userId: targetId, kind, until, byUserId: actorId })
    .onConflictDoUpdate({ target: [replayStreamChatBans.streamerId, replayStreamChatBans.userId], set: { kind, until, byUserId: actorId, createdAt: new Date(now) } });
  await db
    .update(replayStreamChat)
    .set({ deletedAt: new Date(now), deletedBy: actorId })
    .where(and(eq(replayStreamChat.streamId, s.id), eq(replayStreamChat.userId, targetId), isNull(replayStreamChat.deletedAt)));
  return { ok: true };
}

export async function lift(s: StreamRow, actorId: number, targetId: number): Promise<ChatAct> {
  const ok = await modCheck(s, actorId, targetId);
  if (!ok.ok) return ok;
  await db.delete(replayStreamChatBans).where(and(eq(replayStreamChatBans.streamerId, s.userId), inArray(replayStreamChatBans.userId, [targetId])));
  return { ok: true };
}
