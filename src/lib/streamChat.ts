import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { replayStreamChat, replayStreamChatBans, users } from '@/db/schema';
import { BURST_MAX, BURST_WINDOW_MS, PERSON_GAP_MS, checkBody, cleanName, timeoutMinutes, waitFor } from '@/lib/eventChatRules';
import { modRoleFor } from '@/lib/liveClips';
import { chatSettingsOf, logMod } from '@/lib/liveMod';
import { chatRuleCheck, mayReadChat, modeLock, type ChatMode } from '@/lib/liveModRules';
import { offerChatToReel } from '@/lib/reelPush';
import { notifyLiveRevoke, type StreamRow } from '@/lib/liveStream';
import { chatLooks, type LineLook } from '@/lib/liveChatLooks';
import { chatLook } from '@/lib/liveChatLook';
import { streamLive } from '@/lib/liveStreamRules';
import { STREAM_CHAT_PAGE, isModRole, mayModerateStream, mayModerateUser } from '@/lib/liveViewerRules';

/**
 * A live stream's chat (drizzle/0365): beside the picture, per stream. The event chat's rules do the
 * house-keeping (lib/eventChatRules: what a line may say, a person's pace, the flood guard); the
 * streamer and their mods (lib/liveViewerRules mayModerateStream) remove lines and time out or ban
 * a viewer from all of the streamer's chats. Who may read is who may watch (the route's streamGate),
 * less signed-out viewers when the streamer set chat to signed in only. The streamer's settings
 * (lib/liveMod: slow mode, who may chat, blocked words) hold viewers back here, on the server.
 */

/** Is the viewer in the stream's clan (the route's lib/clanInsider, read from their session)? */
export type Insider = (clanId: number) => Promise<boolean>;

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
  /** The name's colour, rank icon and supporter mark (lib/liveChatLooks). */
  look: LineLook;
}

export interface ChatState {
  lines: ChatLine[];
  signedIn: boolean;
  /** The streamer or one of their mods: line menus show. */
  moderator: boolean;
  /** Why they can't post now (signed out, timed out, banned, the stream ended); null: they can. */
  lock: string | null;
  /** The streamer, one of their mods, or neither: the rail's Moderation tab shows for the first two. */
  role: 'owner' | 'mod' | null;
  /** The streamer's chat settings, for the line above the box ("Slow mode, 10 s"). */
  slowS: number;
  mode: ChatMode;
  /** Signed-out viewers under signed-in-only chat: no lines are sent. */
  hidden: boolean;
}

/** When this person was last heard, and their recent sends (the flood guard), per stream. In memory, like the event chat's. */
const lastSent = new Map<string, number>();
const bursts = new Map<string, number[]>();

/** Why this person may not post in the streamer's chats now (a ban, a timeout still running), or null. Polls hold to it too (lib/livePolls). */
export async function blockOf(streamerId: number, userId: number, now: number): Promise<string | null> {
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
export async function chatState(s: StreamRow, viewerId: number | null, afterId: number | null, now = Date.now(), insider?: Insider): Promise<ChatState> {
  const owner = viewerId != null && viewerId === s.userId;
  const moderator = mayModerateStream(viewerId, s.userId, viewerId != null && !owner ? await modRoleFor(s.userId, viewerId) : null);
  const role = owner ? 'owner' : moderator ? 'mod' : null;
  const set = await chatSettingsOf(s.userId);
  if (!mayReadChat(set.mode, { signedIn: viewerId != null, host: moderator })) {
    return { lines: [], signedIn: false, moderator: false, lock: 'Sign in to read and join the chat.', role: null, slowS: set.slowS, mode: set.mode, hidden: true };
  }
  const rows = await db
    .select({ id: replayStreamChat.id, userId: replayStreamChat.userId, name: replayStreamChat.name, body: replayStreamChat.body, mod: replayStreamChat.fromMod, at: replayStreamChat.createdAt })
    .from(replayStreamChat)
    .where(and(eq(replayStreamChat.streamId, s.id), isNull(replayStreamChat.deletedAt), afterId ? gt(replayStreamChat.id, afterId) : undefined))
    .orderBy(desc(replayStreamChat.id))
    .limit(STREAM_CHAT_PAGE);
  let lock: string | null = null;
  if (viewerId == null) lock = 'Sign in to chat.';
  else if (!streamLive(s.endedAt?.getTime() ?? null, s.lastSeenAt.getTime(), now)) lock = s.endedBy === 'staff' ? 'Anvil staff ended this stream.' : 'The stream has ended.';
  else if (!moderator) {
    lock = await blockOf(s.userId, viewerId, now);
    if (!lock && (set.mode === 'off' || set.mode === 'clan')) {
      const inClan = set.mode === 'clan' && s.clanId != null && insider ? await insider(s.clanId).catch(() => false) : false;
      lock = modeLock(set.mode, { signedIn: true, host: false, insider: inClan }, s.clanId != null);
    }
  }
  const looks = await chatLooks(rows.map((r) => r.userId), s.clanId);
  return {
    lines: rows.reverse().map((r) => ({
      id: r.id,
      name: r.name,
      body: r.body,
      mod: r.mod,
      host: r.userId === s.userId,
      mine: r.userId === viewerId,
      userId: moderator ? r.userId : null,
      at: r.at.toISOString(),
      look: (r.userId != null ? looks.get(r.userId) : null) ?? { ...chatLook(null, null, null), style: null },
    })),
    signedIn: viewerId != null,
    moderator,
    lock,
    role,
    slowS: set.slowS,
    mode: set.mode,
    hidden: false,
  };
}

export type ChatAct = { ok: true } | { ok: false; status: number; error: string };

/** When this person last spoke on this stream (epoch ms), from the table: slow mode holds across the site's processes. */
async function lastLineAt(streamId: number, userId: number): Promise<number | null> {
  const [r] = await db
    .select({ at: sql<Date | null>`max(${replayStreamChat.createdAt})` })
    .from(replayStreamChat)
    .where(and(eq(replayStreamChat.streamId, streamId), eq(replayStreamChat.userId, userId)));
  return r?.at ? new Date(r.at).getTime() : null;
}

export async function sendLine(s: StreamRow, userId: number, raw: unknown, now = Date.now(), insider?: Insider): Promise<ChatAct> {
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
  if (!mod) {
    // The streamer's settings: who may chat, slow mode, blocked words (lib/liveModRules chatRuleCheck).
    const set = await chatSettingsOf(s.userId);
    const inClan = set.mode === 'clan' && s.clanId != null && insider ? await insider(s.clanId).catch(() => false) : false;
    const last = set.slowS ? await lastLineAt(s.id, userId) : null;
    const rule = chatRuleCheck(set, { signedIn: true, host: false, insider: inClan }, s.clanId != null, checked.body, last, now);
    if (!rule.ok) return rule;
  }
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
  await db.insert(replayStreamChat).values({ streamId: s.id, userId, name, body: checked.body, fromMod: mod, createdAt: new Date(now) });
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
  if (line.userId !== actorId) await logMod(s, actorId, 'delete', line.userId);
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
  await logMod(s, actorId, kind, targetId, kind === 'timeout' ? minutesLabel(until!.getTime() - now) : null);
  // Pages on the push socket ask again (the feed's gate decides who still watches).
  await notifyLiveRevoke([s.id]);
  return { ok: true };
}

export async function lift(s: StreamRow, actorId: number, targetId: number): Promise<ChatAct> {
  const ok = await modCheck(s, actorId, targetId);
  if (!ok.ok) return ok;
  const gone = await db
    .delete(replayStreamChatBans)
    .where(and(eq(replayStreamChatBans.streamerId, s.userId), inArray(replayStreamChatBans.userId, [targetId])))
    .returning({ userId: replayStreamChatBans.userId });
  if (gone.length) await logMod(s, actorId, 'lift', targetId);
  return { ok: true };
}

/** "5 min", "1 h", "2 d" for the log. */
function minutesLabel(ms: number): string {
  const m = Math.round(ms / 60_000);
  return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
}
