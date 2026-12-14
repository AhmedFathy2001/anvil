import { randomBytes } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNotNull, isNull, ne, or } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, players, replayStreamGroupMembers, replayStreamGroups, replayStreams, replayStreamSignals, users } from '@/db/schema';
import { streamChannels } from '@/lib/liveLayer/channels';
import { pickChannel } from '@/lib/liveLayer/embed';
import { streamFeed, streamWindow, type FeedBatch, type StreamFeed, type StreamRow } from '@/lib/liveStream';
import {
  GROUP_MAX_MEMBERS,
  GROUP_MAX_OWNED,
  coStreamSuggestions,
  groupView,
  readGroupKind,
  signalMatch,
  type GroupKind,
  type GroupMemberIn,
  type GroupMemberView,
  type GroupVideo,
  type SignalKind,
  type SignalMatch,
  type StreamSignal,
  type SuggestIn,
} from '@/lib/liveGroupRules';
import { LIVE_IDLE_MS, liveGate, readLiveVisibility, streamLive, type FeedCursor } from '@/lib/liveStreamRules';
import { livePaused, trailAt } from '@/lib/reelBrowseRules';
import { alignTapes, keysByName, stripPlayer, tickNumbers, type GroupTape } from '@/lib/replay3d/groupMerge';
import type { LooseReplay } from '@/lib/replaySessionRules';

/**
 * Group view, the database half (lib/liveGroupRules has the rules, lib/replay3d/groupMerge the scene): groups
 * and who is in them, each member's running stream, and the group feed: every stream this viewer may watch,
 * held to the group's longest delay, with every member this viewer may NOT watch taken out of the others'
 * tapes before anything leaves the server.
 */

export type GroupRow = typeof replayStreamGroups.$inferSelect;

const newKey = () => randomBytes(16).toString('base64url');

export async function groupByKey(key: string): Promise<GroupRow | null> {
  const [g] = await db.select().from(replayStreamGroups).where(eq(replayStreamGroups.key, key)).limit(1);
  return g ?? null;
}

export type GroupResult = { ok: true; key: string } | { ok: false; status: number; error: string };

/** A new group, its owner its first member (accepted). */
export async function createGroup(ownerUserId: number, opts: { title: string; kind: GroupKind; eventId?: number | null }): Promise<GroupResult> {
  const open = await db
    .select({ id: replayStreamGroups.id })
    .from(replayStreamGroups)
    .where(and(eq(replayStreamGroups.ownerUserId, ownerUserId), isNull(replayStreamGroups.endedAt)));
  if (open.length >= GROUP_MAX_OWNED) return { ok: false, status: 429, error: 'You have the most open groups you can. End one first.' };
  const key = newKey();
  const [g] = await db.insert(replayStreamGroups).values({ key, ownerUserId, kind: opts.kind, title: opts.title, eventId: opts.eventId ?? null }).returning({ id: replayStreamGroups.id });
  await db.insert(replayStreamGroupMembers).values({ groupId: g.id, userId: ownerUserId, invitedBy: ownerUserId, acceptedAt: new Date() });
  return { ok: true, key };
}

/** The login holding a verified character of this name (the person's own login, never a clan's), or null. */
async function userByCharacter(name: string): Promise<number | null> {
  const rsnKey = name.replace(/-/g, ' ').trim().toLowerCase().replace(/[\s_]+/g, ' ');
  if (!rsnKey || rsnKey.length > 12) return null;
  const [row] = await db
    .select({ userId: users.id })
    .from(accounts)
    .innerJoin(users, eq(users.playerId, accounts.playerId))
    // clan-scope: global -- a character name names one person, whichever clan they are in.
    .where(and(eq(accounts.rsnNormalized, rsnKey), isNotNull(accounts.verifiedAt)))
    .orderBy(users.id)
    .limit(1);
  return row?.userId ?? null;
}

/** The owner asks a player in, by their character name. They are in once they accept. */
export async function inviteToGroup(ownerUserId: number, key: string, name: string, side: number): Promise<GroupResult> {
  const g = await groupByKey(key);
  if (!g || g.ownerUserId !== ownerUserId || g.endedAt) return { ok: false, status: 404, error: 'Not found' };
  const userId = await userByCharacter(name);
  if (userId == null) return { ok: false, status: 404, error: 'No verified character by that name on Anvil.' };
  return inviteUser(g, userId, side);
}

/** Asks one login into a group (the owner's ask, checked by the caller). */
async function inviteUser(g: GroupRow, userId: number, side: number): Promise<GroupResult> {
  const key = g.key;
  const ownerUserId = g.ownerUserId;
  const members = await db.select({ userId: replayStreamGroupMembers.userId }).from(replayStreamGroupMembers).where(eq(replayStreamGroupMembers.groupId, g.id));
  if (members.some((m) => m.userId === userId)) return { ok: true, key };
  if (members.length >= GROUP_MAX_MEMBERS) return { ok: false, status: 400, error: `A group holds ${GROUP_MAX_MEMBERS} players at most.` };
  await db
    .insert(replayStreamGroupMembers)
    .values({ groupId: g.id, userId, side: g.kind === 'cvc' && side === 1 ? 1 : 0, invitedBy: ownerUserId })
    .onConflictDoNothing();
  return { ok: true, key };
}

/** A member's answer: accept (in from now), or decline / leave (out; the owner leaving ends the group). */
export async function answerGroup(userId: number, key: string, accept: boolean): Promise<GroupResult> {
  const g = await groupByKey(key);
  if (!g) return { ok: false, status: 404, error: 'Not found' };
  const where = and(eq(replayStreamGroupMembers.groupId, g.id), eq(replayStreamGroupMembers.userId, userId));
  const [m] = await db.select().from(replayStreamGroupMembers).where(where).limit(1);
  if (!m) return { ok: false, status: 404, error: 'Not found' };
  if (accept) {
    if (g.endedAt) return { ok: false, status: 400, error: 'This group has ended.' };
    await db.update(replayStreamGroupMembers).set({ acceptedAt: m.acceptedAt ?? new Date() }).where(where);
    return { ok: true, key };
  }
  if (g.ownerUserId === userId) {
    await db.update(replayStreamGroups).set({ endedAt: new Date() }).where(eq(replayStreamGroups.id, g.id));
    return { ok: true, key };
  }
  await db.delete(replayStreamGroupMembers).where(where);
  return { ok: true, key };
}

/** The owner takes a member out. */
export async function removeFromGroup(ownerUserId: number, key: string, userId: number): Promise<GroupResult> {
  const g = await groupByKey(key);
  if (!g || g.ownerUserId !== ownerUserId || userId === ownerUserId) return { ok: false, status: 404, error: 'Not found' };
  await db.delete(replayStreamGroupMembers).where(and(eq(replayStreamGroupMembers.groupId, g.id), eq(replayStreamGroupMembers.userId, userId)));
  return { ok: true, key };
}

export interface MyGroup {
  key: string;
  title: string;
  kind: GroupKind;
  owner: boolean;
  ownerUserId: number;
  /** Asked, not yet accepted. */
  pending: boolean;
  members: { userId: number; name: string; accepted: boolean; side: number }[];
}

/** A login's open groups: owned, joined, and asked into. */
export async function myGroups(userId: number): Promise<MyGroup[]> {
  const mine = await db
    .select({ g: replayStreamGroups, acceptedAt: replayStreamGroupMembers.acceptedAt })
    .from(replayStreamGroupMembers)
    .innerJoin(replayStreamGroups, eq(replayStreamGroups.id, replayStreamGroupMembers.groupId))
    .where(and(eq(replayStreamGroupMembers.userId, userId), isNull(replayStreamGroups.endedAt)))
    .orderBy(desc(replayStreamGroups.createdAt))
    .limit(20);
  if (!mine.length) return [];
  const rows = await db
    .select({ groupId: replayStreamGroupMembers.groupId, userId: replayStreamGroupMembers.userId, acceptedAt: replayStreamGroupMembers.acceptedAt, side: replayStreamGroupMembers.side })
    .from(replayStreamGroupMembers)
    .where(inArray(replayStreamGroupMembers.groupId, mine.map((m) => m.g.id)));
  const names = await namesOf([...new Set(rows.map((r) => r.userId))]);
  return mine.map(({ g, acceptedAt }) => ({
    key: g.key,
    title: g.title,
    kind: readGroupKind(g.kind),
    owner: g.ownerUserId === userId,
    ownerUserId: g.ownerUserId,
    pending: acceptedAt == null,
    members: rows.filter((r) => r.groupId === g.id).map((r) => ({ userId: r.userId, name: names.get(r.userId) ?? 'Player', accepted: r.acceptedAt != null, side: r.side })),
  }));
}

/** Each login's character name: their newest stream's character, else their display name. */
async function namesOf(userIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!userIds.length) return out;
  const streams = await db
    .select({ userId: replayStreams.userId, rsn: accounts.rsn })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .where(inArray(replayStreams.userId, userIds))
    .orderBy(desc(replayStreams.startedAt));
  for (const s of streams) if (!out.has(s.userId)) out.set(s.userId, s.rsn);
  const rest = userIds.filter((u) => !out.has(u));
  if (rest.length) {
    // clan-scope: global -- a login's own display name.
    const us = await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, rest));
    for (const u of us) out.set(u.id, u.name ?? 'Player');
  }
  return out;
}

/** The newest running stream of each login, with the streamer's character and whether they are banned. */
async function runningStreams(userIds: number[], now: number): Promise<Map<number, StreamRow>> {
  const out = new Map<number, StreamRow>();
  if (!userIds.length) return out;
  const rows = await db
    .select({ s: replayStreams, rsn: accounts.rsn, pBanned: players.banned, uBanned: users.banned })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    .where(and(inArray(replayStreams.userId, userIds), isNull(replayStreams.endedAt), gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS))))
    .orderBy(desc(replayStreams.startedAt));
  for (const r of rows) {
    const s: StreamRow = { ...r.s, rsn: r.rsn, ownerHidden: r.pBanned || r.uBanned };
    if (!out.has(s.userId) && streamLive(null, s.lastSeenAt.getTime(), now)) out.set(s.userId, s);
  }
  return out;
}

/**
 * A player's own channel beside them (lib/liveLayer streamChannels: only links they show on their
 * profile). Live and playable first (pickChannel), with its embed id; else the first shown link, as a link.
 */
async function videoOf(userId: number, youtubeVideoId: string | null): Promise<GroupVideo | null> {
  try {
    const list = await streamChannels({ userId, youtubeVideoId });
    const live = pickChannel(list);
    if (live?.embedId && live.url) return { platform: live.platform, url: live.url, handle: live.handle, embedId: live.embedId };
    const l = list.find((c) => c.url);
    return l ? { platform: l.platform, url: l.url!, handle: l.handle, embedId: null } : null;
  } catch {
    return null;
  }
}

interface GroupMembers {
  members: (GroupMemberIn & { row: StreamRow | null })[];
}

async function groupMembers(g: GroupRow, now: number): Promise<GroupMembers> {
  const rows = await db
    .select({ userId: replayStreamGroupMembers.userId, side: replayStreamGroupMembers.side, pBanned: players.banned, uBanned: users.banned })
    .from(replayStreamGroupMembers)
    .innerJoin(users, eq(users.id, replayStreamGroupMembers.userId))
    .leftJoin(players, eq(players.id, users.playerId))
    .where(and(eq(replayStreamGroupMembers.groupId, g.id), isNotNull(replayStreamGroupMembers.acceptedAt)))
    .orderBy(replayStreamGroupMembers.createdAt);
  const ids = rows.map((r) => r.userId);
  const [streams, names] = await Promise.all([runningStreams(ids, now), namesOf(ids)]);
  const videos = await Promise.all(ids.map((id) => videoOf(id, streams.get(id)?.youtubeVideoId ?? null)));
  return {
    members: rows.map((r, i) => {
      const row = streams.get(r.userId) ?? null;
      return {
        userId: r.userId,
        name: row?.rsn ?? names.get(r.userId) ?? 'Player',
        side: r.side,
        ownerHidden: !!(r.pBanned || r.uBanned) || !!row?.ownerHidden,
        stream: row ? { key: row.key, delayMs: row.delayMs, visibility: readLiveVisibility(row.visibility), clanId: row.clanId, ownerUserId: row.userId, ownerHidden: row.ownerHidden, paused: livePaused({ trail: row.activityTrail, delayMs: row.delayMs }, now) } : null,
        video: videos[i],
        row,
      };
    }),
  };
}

/** Answers "inside this clan?" once per clan for a request. */
function insiderOnce(insider: (clanId: number) => Promise<boolean>) {
  const seen = new Map<number, boolean>();
  return {
    async prime(clanIds: number[]) {
      for (const c of new Set(clanIds)) if (!seen.has(c)) seen.set(c, await insider(c).catch(() => false));
    },
    get: (c: number) => seen.get(c) ?? false,
  };
}

export interface GroupState {
  key: string;
  title: string;
  kind: GroupKind;
  /** Every feed is held to this (ms): the longest delay of the group's running streams. */
  holdMs: number;
  members: GroupMemberView[];
  /** The viewer is the group's owner / an accepted member. */
  owner: boolean;
  member: boolean;
  ended: boolean;
  now: number;
}

/** What one viewer is told of a group: only the members they may see (lib/liveGroupRules groupView). */
export async function groupState(g: GroupRow, viewerUserId: number | null, insider: (clanId: number) => Promise<boolean>, now = Date.now()): Promise<GroupState> {
  const { members } = await groupMembers(g, now);
  const ins = insiderOnce(insider);
  await ins.prime(members.flatMap((m) => (m.stream?.visibility === 'clan' && m.stream.clanId != null ? [m.stream.clanId] : [])));
  const v = groupView(members, { userId: viewerUserId, insider: ins.get });
  return {
    key: g.key,
    title: g.title,
    kind: readGroupKind(g.kind),
    holdMs: v.holdMs,
    members: v.shown,
    owner: viewerUserId != null && viewerUserId === g.ownerUserId,
    member: viewerUserId != null && members.some((m) => m.userId === viewerUserId),
    ended: g.endedAt != null,
    now,
  };
}

/** How long a worked-out "who is the hidden teammate in this tape" is reused (ms). */
const STRIP_KEY_TTL_MS = 20_000;
/** The stretch the alignment for it reads (ms before the held edge). */
const STRIP_WINDOW_MS = 30_000;
const stripKeys = new Map<string, { keys: string[]; at: number }>();

const tapeOf = (id: string, name: string, r: LooseReplay | null): GroupTape | null => {
  const frames = r && Array.isArray(r.frames) ? (r.frames.filter((f) => Array.isArray(f) && typeof f[0] === 'number') as unknown[][]) : [];
  return frames.length ? { id, name, frames, ticks: tickNumbers(frames), looks: r?.looks as Record<string, unknown> | undefined } : null;
};

/**
 * The keys a hidden member goes by in a shown member's tape (p<index>), over the last STRIP_WINDOW_MS behind the
 * held edge: by the name Player Indicators gives them there (the window's first tick carries `pi` whole), and by
 * lining the two tapes up (lib/replay3d/groupMerge). Cached a little, so a feed of a few ticks with no name in
 * them still strips them. Empty when the shown tape never saw them (their name still strips them).
 */
async function hiddenKeyIn(shown: StreamRow, hidden: StreamRow, holdMs: number, now: number): Promise<string[]> {
  const ck = `${shown.id}:${hidden.id}`;
  const hit = stripKeys.get(ck);
  if (hit && now - hit.at < STRIP_KEY_TTL_MS) return hit.keys;
  const gate = Math.min(liveGate(now, holdMs), shown.lastMs);
  const [a, b] = await Promise.all([streamWindow({ ...shown, delayMs: holdMs }, gate - STRIP_WINDOW_MS, gate, now), streamWindow({ ...hidden, delayMs: holdMs }, gate - STRIP_WINDOW_MS, gate, now)]);
  const ta = tapeOf('a', shown.rsn, a);
  const tb = tapeOf('b', hidden.rsn, b);
  const keys = new Set(ta ? keysByName(ta.frames, hidden.rsn) : []);
  if (ta && tb) {
    const al = alignTapes([ta, tb]);
    const k = al.self.get('b');
    if (k && !k.startsWith('me@') && al.scene.get('a') === al.scene.get('b')) keys.add(k);
  }
  if (stripKeys.size > 2000) stripKeys.clear();
  stripKeys.set(ck, { keys: [...keys], at: now });
  return [...keys];
}

export interface GroupFeedStream extends Omit<StreamFeed, 'viewers'> {
  key: string;
}

export interface GroupFeed {
  holdMs: number;
  now: number;
  streams: GroupFeedStream[];
}

/**
 * The group feed (GET /api/live/group/<key>/feed): for each member stream this viewer may watch, what its own
 * feed would answer (lib/liveStream streamFeed: the join, or the ticks since the cursor) but held to the
 * group's longest delay, and with every member this viewer may not watch taken out of it (their actor, name,
 * hits and chat: groupMerge stripPlayer), by the key the alignment finds them under and by name.
 */
export async function groupFeed(g: GroupRow, viewerUserId: number | null, insider: (clanId: number) => Promise<boolean>, cursors: ReadonlyMap<string, FeedCursor>, now = Date.now()): Promise<GroupFeed> {
  const { members } = await groupMembers(g, now);
  const ins = insiderOnce(insider);
  await ins.prime(members.flatMap((m) => (m.stream?.visibility === 'clan' && m.stream.clanId != null ? [m.stream.clanId] : [])));
  const v = groupView(members, { userId: viewerUserId, insider: ins.get });
  const shownKeys = new Set(v.shown.flatMap((m) => (m.streamKey ? [m.streamKey] : [])));
  const hiddenIds = new Set(v.hidden.map((h) => h.userId));
  const hidden = members.filter((m) => hiddenIds.has(m.userId));
  const streams: GroupFeedStream[] = [];
  for (const m of members) {
    if (!m.row || !shownKeys.has(m.row.key)) continue;
    const held: StreamRow = { ...m.row, delayMs: v.holdMs };
    const feed = await streamFeed(held, { cursor: cursors.get(m.row.key) ?? null, viewer: null }, now);
    const lists: unknown[][][] = [];
    if (feed.join?.frames) lists.push(feed.join.frames as unknown[][]);
    for (const b of feed.batches ?? []) lists.push(b.frames);
    for (const h of hidden) {
      const known = h.row ? await hiddenKeyIn(m.row, h.row, v.holdMs, now).catch(() => [] as string[]) : [];
      // Every key their name has anywhere in what goes out, stripped from every list (a batch between key frames names nobody).
      const keys = new Set(known);
      for (const frames of lists) for (const k of keysByName(frames, h.name)) keys.add(k);
      for (const frames of lists) stripPlayer(frames, [...keys], h.name);
    }
    const { viewers: _v, ...rest } = feed;
    void _v;
    streams.push({ ...rest, key: m.row.key, batches: feed.batches as FeedBatch[] | undefined });
  }
  return { holdMs: v.holdMs, now, streams };
}

/**
 * Who `userId` might co-stream with now (lib/liveGroupRules coStreamSuggestions): from their running stream's
 * region and clan, as of each stream's own delay. Only a suggestion; grouping is asked and accepted.
 */
export interface CoStreamSuggestion {
  name: string;
  userId: number;
  /** Their tape and yours shared a party or instance (lib/liveGroupRules signalMatch): offered as "Join group with X". */
  match: SignalMatch | null;
  /** They already asked you into their group: the click accepts it. */
  asked: boolean;
}

export async function suggestionsFor(userId: number, insider: (clanId: number) => Promise<boolean>, now = Date.now()): Promise<CoStreamSuggestion[]> {
  const mine = (await runningStreams([userId], now)).get(userId);
  if (!mine) return [];
  // Clan streams are suggested only to someone still inside that clan.
  const inside = mine.clanId == null ? false : await insider(mine.clanId).catch(() => false);
  const live = and(isNull(replayStreams.endedAt), gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS)));
  const rows =
    mine.clanId == null
      ? []
      : await db
          .select({ s: replayStreams, rsn: accounts.rsn, pBanned: players.banned, uBanned: users.banned })
          .from(replayStreams)
          .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
          .innerJoin(players, eq(players.id, accounts.playerId))
          .innerJoin(users, eq(users.id, replayStreams.userId))
          .where(and(eq(replayStreams.clanId, mine.clanId), live, inside ? or(eq(replayStreams.visibility, 'public'), eq(replayStreams.visibility, 'clan')) : eq(replayStreams.visibility, 'public')))
          .limit(50);
  // Streams whose tapes carried one of this stream's party or instance hashes, each as of its own delay.
  const mySignals = (await db.select().from(replayStreamSignals).where(eq(replayStreamSignals.streamId, mine.id)).limit(200)).map((r) => ({ kind: r.kind as SignalKind, hash: r.hash, firstMs: r.firstMs, lastMs: r.lastMs }));
  const shared = mySignals.length
    ? await db
        .select({ sig: replayStreamSignals, s: replayStreams, rsn: accounts.rsn, pBanned: players.banned, uBanned: users.banned })
        .from(replayStreamSignals)
        .innerJoin(replayStreams, eq(replayStreams.id, replayStreamSignals.streamId))
        .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
        .innerJoin(players, eq(players.id, accounts.playerId))
        .innerJoin(users, eq(users.id, replayStreams.userId))
        .where(and(or(...mySignals.map((m) => and(eq(replayStreamSignals.kind, m.kind), eq(replayStreamSignals.hash, m.hash)))), ne(replayStreamSignals.streamId, mine.id), ne(replayStreams.userId, userId), eq(replayStreams.visibility, 'public'), live))
        .limit(200)
    : [];
  const theirs = new Map<number, { row: (typeof shared)[number]; sigs: StreamSignal[] }>();
  for (const r of shared) {
    const gate = liveGate(now, r.s.delayMs);
    if (r.sig.firstMs > gate) continue;
    // A match surfaces only a public stream (liveGroupRules signalMatchAllowed, which also keeps instance matches in-clan).
    if (r.s.visibility !== 'public') continue;
    const e = theirs.get(r.s.userId) ?? { row: r, sigs: [] };
    e.sigs.push({ kind: r.sig.kind as SignalKind, hash: r.sig.hash, firstMs: r.sig.firstMs, lastMs: Math.min(r.sig.lastMs, gate) });
    theirs.set(r.s.userId, e);
  }
  const matches = new Map<number, SignalMatch>();
  for (const [uid, e] of theirs) {
    const m = signalMatch(mySignals, e.sigs);
    if (m) matches.set(uid, m);
  }
  // Already grouped with you: left out. Asked you into their group: still offered when matched (the click accepts).
  const grouped = new Set<number>();
  const askedBy = new Set<number>();
  for (const gr of await myGroups(userId)) {
    if (gr.pending) askedBy.add(gr.ownerUserId);
    else for (const m of gr.members) grouped.add(m.userId);
  }
  for (const u of askedBy) if (!matches.has(u)) grouped.add(u);
  const asIn = (s: typeof replayStreams.$inferSelect, rsn: string, hiddenOwner: boolean): SuggestIn => ({
    userId: s.userId,
    name: rsn,
    key: s.key,
    clanId: s.clanId,
    region: trailAt(s.activityTrail, liveGate(now, s.delayMs)),
    visibility: readLiveVisibility(s.visibility),
    ownerHidden: hiddenOwner,
  });
  const me = asIn(mine, mine.rsn, mine.ownerHidden);
  return coStreamSuggestions(
    me,
    [...[...theirs.values()].map((e) => asIn(e.row.s, e.row.rsn, e.row.pBanned || e.row.uBanned)), ...rows.map((r) => asIn(r.s, r.rsn, r.pBanned || r.uBanned))],
    grouped,
    5,
    matches,
  ).map((s) => ({ name: s.name, userId: s.userId, match: s.match, asked: askedBy.has(s.userId) }));
}

/**
 * "Join group with X", one click, offered only while your tapes match (a shared party or instance): accepts their
 * ask when they asked you; else asks them into your open group, making one ("Raid team") when you have none.
 * Never puts anyone in a group: they still say yes (their own click does).
 */
export async function joinWith(userId: number, otherUserId: number, insider: (clanId: number) => Promise<boolean>, now = Date.now()): Promise<GroupResult> {
  const s = (await suggestionsFor(userId, insider, now)).find((x) => x.userId === otherUserId && x.match);
  if (!s) return { ok: false, status: 404, error: 'They aren’t streaming with you right now.' };
  const groups = await myGroups(userId);
  const theirs = groups.find((g) => g.pending && g.ownerUserId === otherUserId);
  if (theirs) return answerGroup(userId, theirs.key, true);
  let key = groups.find((g) => g.owner)?.key;
  if (!key) {
    const made = await createGroup(userId, { title: 'Raid team', kind: 'raid' });
    if (!made.ok) return made;
    key = made.key;
  }
  const g = await groupByKey(key);
  return g ? inviteUser(g, otherUserId, 0) : { ok: false, status: 404, error: 'Not found' };
}
