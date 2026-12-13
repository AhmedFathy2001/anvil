import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import {
  accounts,
  clanKickChannels,
  clanMemberships,
  clans,
  completions,
  eventParticipants,
  events,
  memberPersonalBests,
  moments,
  players,
  replayLiveSuspensions,
  replayStreams,
  streamTools,
  teams,
  tiles,
  userKickLinks,
  userTwitchLinks,
  users,
} from '@/db/schema';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { eventActivityIsValid } from '@/lib/completionGate';
import { parseStamp } from '@/lib/dbTime';
import { canSeeEvent } from '@/lib/eventAccess';
import { boardTiles, parseEventRules, visibleTiles } from '@/lib/eventRules';
import { gridCorner, gridDims } from '@/lib/gridDims';
import { historyCut, historyPage, pagesUpTo } from '@/lib/liveLayer/history';
import { mergeParts, summarize, type LiveStats, type StatsPart } from '@/lib/liveLayer/stats';
import { LIVE_IDLE_MS, liveGate } from '@/lib/liveStreamRules';
import { suspended } from '@/lib/liveModRules';
import { log } from '@/lib/logger';
import { safeIcon } from '@/lib/overlay/overlayView';
import { maskRaceTilesForTeams } from '@/lib/raceHideAheadDb';
import { recordingOn, recordingSwitchOn } from '@/lib/recordingSwitch';
import { absoluteUrl } from '@/lib/seo';
import { pushEnabled } from '@/lib/serverInfo';
import { standingsHidden } from '@/lib/standingsVisibility';
import { deriveTileIcon } from '@/lib/tileIcons';
import { ttlMemo } from '@/lib/ttlMemo';

import {
  OVERLAY_LAYERS,
  foldFrames,
  isStreamOverlayKey,
  newStreamOverlayKey,
  parseLayers,
  pickKillStats,
  readTally,
  statsAsOf,
  type BoardSummary,
  type ChatPlatform,
  type DropLine,
  type OverlayLayers,
  type StreamStats,
} from './rules';

// A streamer's tools on their own platform, the database half (rules: ./rules). Everything here is
// behind the "Recording and live (beta)" switch: with it off for the streamer, the overlay key opens
// nothing, the chats stay quiet and the Twitch panel says nothing (recordingOn(userId) on every read).

export interface StreamToolsView {
  overlayKey: string | null;
  layers: OverlayLayers;
  twitchBot: boolean;
  kickBot: boolean;
  twitchPanel: boolean;
}

const DEFAULTS: StreamToolsView = { overlayKey: null, layers: parseLayers({}), twitchBot: false, kickBot: false, twitchPanel: false };

export async function streamToolsFor(userId: number): Promise<StreamToolsView> {
  const row = await db.query.streamTools.findFirst({ where: eq(streamTools.userId, userId) });
  if (!row) return { ...DEFAULTS, layers: { ...DEFAULTS.layers } };
  return { overlayKey: row.overlayKey, layers: parseLayers(row.layers), twitchBot: row.twitchBot, kickBot: row.kickBot, twitchPanel: row.twitchPanel };
}

export interface StreamToolsPatch {
  layers?: Partial<OverlayLayers>;
  twitchBot?: boolean;
  kickBot?: boolean;
  twitchPanel?: boolean;
}

export async function saveStreamTools(userId: number, patch: StreamToolsPatch): Promise<StreamToolsView> {
  const now = await streamToolsFor(userId);
  const layers = { ...now.layers };
  for (const l of OVERLAY_LAYERS) if (typeof patch.layers?.[l] === 'boolean') layers[l] = patch.layers[l]!;
  const set = {
    layers,
    twitchBot: patch.twitchBot ?? now.twitchBot,
    kickBot: patch.kickBot ?? now.kickBot,
    twitchPanel: patch.twitchPanel ?? now.twitchPanel,
    updatedAt: new Date(),
  };
  await db.insert(streamTools).values({ userId, ...set }).onConflictDoUpdate({ target: streamTools.userId, set });
  forgetToolsMemo(userId);
  void nudgeOverlay(userId, true);
  return streamToolsFor(userId);
}

/** Make the overlay link, or replace it ("New link"): every URL built from the old key stops at once. */
export async function rotateStreamOverlayKey(userId: number): Promise<string> {
  const key = newStreamOverlayKey();
  await db
    .insert(streamTools)
    .values({ userId, overlayKey: key, layers: parseLayers({}) })
    .onConflictDoUpdate({ target: streamTools.userId, set: { overlayKey: key, updatedAt: new Date() } });
  forgetToolsMemo(userId);
  return key;
}

/** Turn the overlay off: no key, no URL works. */
export async function removeStreamOverlayKey(userId: number): Promise<void> {
  await db.update(streamTools).set({ overlayKey: null, updatedAt: new Date() }).where(eq(streamTools.userId, userId));
  forgetToolsMemo(userId);
}

/** Who may use the tools right now: the module open to them, not banned, not suspended from live. */
async function mayUseTools(userId: number, now = Date.now()): Promise<boolean> {
  if (!(await recordingOn(userId))) return false;
  const [row] = await db
    .select({ uBanned: users.banned, pBanned: players.banned })
    .from(users)
    .leftJoin(players, eq(players.id, users.playerId))
    .where(eq(users.id, userId))
    .limit(1);
  if (!row || row.uBanned || row.pBanned) return false;
  const [hold] = await db.select({ until: replayLiveSuspensions.until }).from(replayLiveSuspensions).where(eq(replayLiveSuspensions.userId, userId)).limit(1);
  return !suspended(hold, now);
}

/** The person an overlay key opens, with their layers; null for an unknown key or a person the tools are closed to. */
export async function overlayOwner(key: string): Promise<{ userId: number; layers: OverlayLayers; chat: boolean } | null> {
  if (!isStreamOverlayKey(key)) return null;
  const row = await db.query.streamTools.findFirst({
    where: eq(streamTools.overlayKey, key),
    columns: { userId: true, layers: true, twitchBot: true, kickBot: true },
  });
  if (!row) return null;
  if (!(await mayUseTools(row.userId))) return null;
  // `chat`: a chat command is switched on, so the ticker may point at !stats.
  return { userId: row.userId, layers: parseLayers(row.layers), chat: row.twitchBot || row.kickBot };
}

// ── The running tally, folded in as live batches are kept ──────────────────────────────────────

const toolsMemoKey = (userId: number) => `stream-tools-on:${userId}`;
const memoCleared = new Set<number>();
function forgetToolsMemo(userId: number) {
  memoCleared.add(userId);
}

/** Does this person have any tool on (an overlay link, a chat, the panel)? Memoised briefly: asked per batch. */
async function anyToolOn(userId: number): Promise<boolean> {
  if (memoCleared.delete(userId)) return readAnyToolOn(userId);
  return ttlMemo(toolsMemoKey(userId), () => readAnyToolOn(userId), 30_000);
}

async function readAnyToolOn(userId: number): Promise<boolean> {
  const row = await db.query.streamTools.findFirst({ where: eq(streamTools.userId, userId), columns: { overlayKey: true, twitchBot: true, kickBot: true, twitchPanel: true } });
  return !!row && (!!row.overlayKey || row.twitchBot || row.kickBot || row.twitchPanel);
}

/**
 * One kept live batch (lib/liveStream storeLiveBatch, after its privacy scrub): its game messages fold
 * into the stream's tally, and the overlay is nudged. Does nothing for a person with no tool on.
 */
export async function foldLiveBatch(userId: number, streamId: number, frames: unknown[]): Promise<void> {
  if (!(await recordingSwitchOn()) && !(await recordingOn(userId))) return;
  if (!(await anyToolOn(userId))) return;
  const changed = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('stream-tools-fold'), ${userId})`);
    const [row] = await tx.select({ stats: streamTools.stats }).from(streamTools).where(eq(streamTools.userId, userId)).limit(1);
    if (!row) return false;
    const out = foldFrames(readTally(row.stats), streamId, frames);
    if (out.changed) await tx.update(streamTools).set({ stats: out.tally }).where(eq(streamTools.userId, userId));
    return out.changed;
  });
  void nudgeOverlay(userId, changed);
}

const lastNudge = new Map<number, number>();
/** The NOTIFY that tells this person's overlay sockets to fetch again. At most every 2 s, unless something changed. */
export async function nudgeOverlay(userId: number, changed: boolean, now = Date.now()): Promise<void> {
  if (!pushEnabled()) return;
  const prev = lastNudge.get(userId) ?? 0;
  if (!changed && now - prev < 2_000) return;
  lastNudge.set(userId, now);
  if (lastNudge.size > 10_000) lastNudge.clear();
  await db
    .execute(sql`select pg_notify('anvil_push', ${JSON.stringify({ k: 'stream-overlay', u: userId })})`)
    .catch((err: unknown) => log.warn('stream-tools.notify-failed', { message: (err as Error).message }));
}

// ── The summary ─────────────────────────────────────────────────────────────────────────────────

interface LiveRow {
  id: number;
  key: string;
  visibility: string;
  accountId: number;
  delayMs: number;
  startedAt: Date;
  firstMs: number;
  lastMs: number;
}

async function currentStream(userId: number, now: number): Promise<LiveRow | null> {
  const [row] = await db
    .select({ id: replayStreams.id, key: replayStreams.key, visibility: replayStreams.visibility, accountId: replayStreams.accountId, delayMs: replayStreams.delayMs, startedAt: replayStreams.startedAt, firstMs: replayStreams.firstMs, lastMs: replayStreams.lastMs })
    .from(replayStreams)
    .where(and(eq(replayStreams.userId, userId), isNull(replayStreams.endedAt), isNull(replayStreams.hiddenAt), gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS))))
    .orderBy(desc(replayStreams.startedAt))
    .limit(1);
  return row ?? null;
}

/** The character a stream is of, else the person's primary one. */
async function characterOf(userId: number, accountId: number | null): Promise<{ id: number; rsn: string } | null> {
  if (accountId != null) {
    const a = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { id: true, rsn: true } });
    if (a) return a;
  }
  const u = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { playerId: true } });
  if (!u?.playerId) return null;
  const [a] = await db
    .select({ id: accounts.id, rsn: accounts.rsn })
    .from(accounts)
    .where(and(eq(accounts.playerId, u.playerId), isNull(accounts.erasedAt)))
    .orderBy(desc(accounts.isPrimary), asc(accounts.id))
    .limit(1);
  return a ?? null;
}

async function personalBest(accountId: number, boss: string | null): Promise<number | null> {
  if (!boss) return null;
  const [row] = await db
    .select({ centis: sql<number | null>`min(${memberPersonalBests.centis})` })
    .from(memberPersonalBests)
    .where(and(eq(memberPersonalBests.accountId, accountId), eq(memberPersonalBests.activity, boss.toLowerCase())));
  return row?.centis ?? null;
}

const DROP_KINDS = ['pet', 'unique', 'loot'];

/** The character's notable drops since the stream started, newest first, none after `asOfMs`. */
async function recentDrops(accountId: number, sinceMs: number, asOfMs: number): Promise<DropLine[]> {
  // clan-scope: global -- the streamer's own character's seats in every clan: their drops, wherever filed.
  const seats = db.select({ id: clanMemberships.id }).from(clanMemberships).where(eq(clanMemberships.accountId, accountId));
  const rows = await db
    .select({ name: moments.itemName, itemId: moments.itemId, valueGp: moments.valueGp, occurredAt: moments.occurredAt })
    .from(moments)
    .where(and(inArray(moments.clanMemberId, seats), inArray(moments.kind, DROP_KINDS), isNotNull(moments.itemName), isNull(moments.worldMode)))
    .orderBy(desc(moments.id))
    .limit(40);
  const out: DropLine[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const at = parseStamp(r.occurredAt);
    if (at == null || at < sinceMs || at > asOfMs || !r.name) continue;
    // One drop filed in two scopes (a board and a week) is one drop.
    const id = `${r.name}#${r.occurredAt}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ name: r.name, itemId: r.itemId, valueGp: r.valueGp, at });
    if (out.length >= 5) break;
  }
  return out;
}

/**
 * The public event board the character is playing on now, as a signed-out stranger may see it, for
 * their own team only. `cutoffMs`: completions after it are not counted yet (held to the delay).
 */
async function boardFor(accountId: number, cutoffMs: number, now: number): Promise<BoardSummary | null> {
  // clan-scope: global -- the public events the streamer's own character plays in, in any clan; each is checked with canSeeEvent below.
  const seats = await db
    .select({ event: events, teamId: eventParticipants.teamId })
    .from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .where(and(eq(eventParticipants.accountId, accountId), isNotNull(eventParticipants.teamId), eq(events.visibility, 'public'), isNull(events.forceEndedAt)))
    .orderBy(desc(events.id))
    .limit(10);
  const running = seats.filter((s) => {
    const start = parseStamp(s.event.startDate);
    const end = parseStamp(s.event.endDate);
    return start != null && start <= now && (end == null || end > now);
  });
  for (const seat of running) {
    const event = seat.event;
    if (!event.tilesRevealed) continue;
    if (!(await canSeeEvent({ eventId: event.id, playerId: null }))) continue;
    const host = await db.query.clans.findFirst({ where: eq(clans.id, event.clanId), columns: { slug: true, kind: true, status: true } });
    if (!host || host.status !== 'active' || host.kind === 'friends') continue;
    const team = await db.query.teams.findFirst({ where: and(eq(teams.id, seat.teamId!), eq(teams.eventId, event.id)), columns: { id: true, name: true, color: true } });
    if (!team) continue;
    const rules = parseEventRules(event.rules);
    const all = await db.select().from(tiles).where(eq(tiles.eventId, event.id));
    const shown = (await maskRaceTilesForTeams(event, [], visibleTiles(rules, boardTiles(all)))).sort((a, b) => a.position - b.position);
    if (!shown.length) continue;
    const doneIds = new Set<number>();
    // Under the standings curtain, who has finished what is not shown (as on the public overlay).
    if (!standingsHidden(event, now)) {
      const rows = await db
        .select({ tileId: completions.tileId, completedAt: completions.completedAt })
        .from(completions)
        .where(and(eq(completions.teamId, team.id), inArray(completions.tileId, shown.map((t) => t.id))));
      for (const r of rows) {
        if (!eventActivityIsValid(event, r.completedAt)) continue;
        const at = parseStamp(r.completedAt);
        if (at == null || at > cutoffMs) continue;
        doneIds.add(r.tileId);
      }
    }
    const corner = event.format === 'bingo' && event.scoringMode !== 'points' && event.boardSize > 0 ? gridCorner(shown, gridDims(event), 10, 10) : null;
    const drawn = (corner ? corner.tiles : shown).slice(0, 100);
    return {
      event: event.name,
      team: team.name,
      color: /^#[0-9a-fA-F]{6}$/.test(team.color) ? team.color : '#e0aa1e',
      done: shown.filter((t) => doneIds.has(t.id)).length,
      total: shown.length,
      cells: drawn.map((t) => ({ label: t.label, icon: safeIcon(deriveTileIcon(t)), done: doneIds.has(t.id) })),
      cols: corner ? Math.min(10, corner.cols) : 5,
      url: absoluteUrl(clanPathOf(host, `/events/${event.id}`)),
    };
  }
  return null;
}

/** The layer counts this many of the stream's newest 10-minute pages at most (six hours). */
const LAYER_PAGES_MAX = 36;

/**
 * The game layer's stats for a live stream (lib/liveLayer history pages, merged and summarized).
 * `delayed`: to the stream's delayed edge (chat replies, the Twitch panel), never past what the picture
 * has shown; else to the newest tick held (the streamer's own overlay).
 */
async function layerStats(stream: LiveRow, delayed: boolean, now: number): Promise<LiveStats | null> {
  const cut = delayed ? historyCut(stream, null, now) : stream.lastMs;
  const pages = pagesUpTo(stream.firstMs, cut);
  if (!pages) return null;
  const parts: StatsPart[] = [];
  for (let n = Math.max(0, pages - LAYER_PAGES_MAX); n < pages; n++) {
    const part = await historyPage(stream, n, null, now, { own: !delayed });
    if (part) parts.push(part);
  }
  if (!parts.length) return null;
  return summarize(mergeParts(parts), { startMs: stream.firstMs, headMs: cut });
}

/**
 * Everything the overlay, the chat replies and the Twitch panel say, for one streamer.
 *
 *   delayed false  the overlay: their own video, so as it stands now
 *   delayed true   chat replies and the panel: as of the stream's delay, never ahead of the picture
 *
 * Only the streamer's own data: their kills, their PBs, their drops, their team's board. Null when the
 * tools are closed to them (switch off, banned, suspended). Kills come from lib/liveLayer's counters
 * where it counted them (see ./rules pickKillStats).
 */
export async function streamStats(userId: number, opts: { delayed: boolean }, now = Date.now()): Promise<StreamStats | null> {
  if (!(await mayUseTools(userId, now))) return null;
  const stream = await currentStream(userId, now);
  const who = await characterOf(userId, stream?.accountId ?? null);
  if (!who) return null;
  const asOf = stream && opts.delayed ? liveGate(now, stream.delayMs) : now;
  const row = await db.query.streamTools.findFirst({ where: eq(streamTools.userId, userId), columns: { stats: true } });
  const tally = readTally(row?.stats);
  const tallied = stream && tally && tally.streamId === stream.id ? statsAsOf(tally, asOf) : null;
  // The layer's counts (real kill times, HP splits) over the stream's stored ticks, to the same edge.
  const layer = stream ? await layerStats(stream, opts.delayed, now).catch(() => null) : null;
  const kills = pickKillStats(layer, tallied);
  const [pbCentis, drops, board] = await Promise.all([
    personalBest(who.id, kills?.boss ?? null),
    stream ? recentDrops(who.id, stream.startedAt.getTime(), asOf) : Promise.resolve([]),
    boardFor(who.id, asOf, now),
  ]);
  return {
    name: who.rsn,
    live: !!stream,
    kills,
    pbCentis,
    drops,
    board,
    pageUrl: absoluteUrl(`/p/${encodeURIComponent(who.rsn)}`),
    // Only a public stream is linked: a clan or link-only one is not for a platform's whole chat.
    watchUrl: stream && stream.visibility === 'public' ? absoluteUrl(`/live/${stream.key}`) : null,
  };
}

// ── Chats ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Twitch channels whose owner switched the chat commands on: the channel each PROVED is theirs by
 * signing in to Twitch (user_twitch_links, Settings → Account → Streaming accounts). A typed link
 * proves nothing and is never used. Only people the tools are open to.
 */
export async function twitchCommandChannels(): Promise<{ userId: number; broadcasterId: string }[]> {
  const rows = await db
    .select({ userId: streamTools.userId, broadcasterId: userTwitchLinks.twitchUserId })
    .from(streamTools)
    .innerJoin(userTwitchLinks, eq(userTwitchLinks.userId, streamTools.userId))
    .where(eq(streamTools.twitchBot, true));
  const out: { userId: number; broadcasterId: string }[] = [];
  for (const r of rows) if (/^\d{1,20}$/.test(r.broadcasterId) && (await mayUseTools(r.userId))) out.push(r);
  return out;
}

/**
 * The Anvil person a platform channel belongs to, for its chat commands or the Twitch panel, or null.
 *
 *   twitch  the login that linked that Twitch account by signing in (user_twitch_links)
 *   kick    the login that linked that Kick account (user_kick_links), else the one who connected
 *           the channel to a streaming space through Kick sign-in (clan_kick_channels.linked_by)
 */
export async function ownerOfChannel(platform: ChatPlatform, channelId: string): Promise<number | null> {
  if (platform === 'twitch') {
    const r = await db.query.userTwitchLinks.findFirst({ where: eq(userTwitchLinks.twitchUserId, channelId), columns: { userId: true } });
    return r?.userId ?? null;
  }
  const own = await db.query.userKickLinks.findFirst({ where: eq(userKickLinks.kickUserId, channelId), columns: { userId: true } });
  if (own) return own.userId;
  // clan-scope: global -- which Anvil login connected this Kick channel; its tokens are not read.
  const conn = await db
    .select({ by: clanKickChannels.linkedByUserId })
    .from(clanKickChannels)
    .where(and(eq(clanKickChannels.kickUserId, channelId), isNotNull(clanKickChannels.linkedByUserId)))
    .limit(2);
  const by = new Set(conn.map((c) => c.by));
  return by.size === 1 ? ([...by][0] ?? null) : null;
}

/** The person whose chat command this is, when they switched it on for that platform and may use the tools. */
export async function commandOwner(platform: ChatPlatform, channelId: string): Promise<number | null> {
  const userId = await ownerOfChannel(platform, channelId);
  if (userId == null) return null;
  const tools = await db.query.streamTools.findFirst({ where: eq(streamTools.userId, userId), columns: { twitchBot: true, kickBot: true } });
  const on = platform === 'twitch' ? tools?.twitchBot : tools?.kickBot;
  if (!on) return null;
  return (await mayUseTools(userId)) ? userId : null;
}

/** The Kick channel this person can answer in: one they connected to a streaming space (which holds the webhooks). */
export async function kickChannelFor(userId: number): Promise<{ clanId: number; broadcasterId: string; slug: string } | null> {
  const link = await db.query.userKickLinks.findFirst({ where: eq(userKickLinks.userId, userId), columns: { kickUserId: true } });
  // clan-scope: global -- the person's own Kick channel, wherever they connected it; tokens are not read.
  const rows = await db
    .select({ clanId: clanKickChannels.clanId, broadcasterId: clanKickChannels.kickUserId, slug: clanKickChannels.kickSlug })
    .from(clanKickChannels)
    .where(and(isNull(clanKickChannels.brokenAt), link ? or(eq(clanKickChannels.kickUserId, link.kickUserId), eq(clanKickChannels.linkedByUserId, userId)) : eq(clanKickChannels.linkedByUserId, userId)))
    .limit(1);
  return rows[0] ?? null;
}
