// Event broadcast mode, the database half (lib/broadcastRules has the rules): every team's streams of
// an event side by side, the board beside them held to each team's stream delay, and the moment a
// tile was done. Callers settle who may see the event first (lib/eventScope, the recording switch);
// everything here then applies the stream rules (visibility, bans, clan-only) and the board's own
// (hidden tiles, hidden standings) on top.

import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import {
  accounts,
  broadcastSamples,
  clans,
  completions,
  eventParticipants,
  events,
  players,
  replaySessions,
  replayStreamBatches,
  replayStreams,
  teams,
  tiles,
  users,
  weeklyCompetitions,
  weeklyParticipants,
  clanMemberships,
} from '@/db/schema';
import {
  holdNote,
  momentStretch,
  releasedNow,
  samplesToDrop,
  sampleNeeded,
  heldSample,
  streamShown,
  viewerHolds,
  type Sample,
} from '@/lib/broadcastRules';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { parseStamp } from '@/lib/dbTime';
import { gridDims } from '@/lib/gridDims';
import { LIVE_DELAYS, LIVE_IDLE_MS, liveGate, readLiveVisibility, streamOver, windowPlan } from '@/lib/liveStreamRules';
import { liveCardExtras } from '@/lib/liveViewerMeta';
import { streamChannels } from '@/lib/liveLayer/channels';
import { pickChannel, type StreamChannel } from '@/lib/liveLayer/embed';
import { livePath } from '@/lib/liveViewerRules';
import { recordingFor } from '@/lib/recordingAccess';
import { liveActivity, livePaused } from '@/lib/reelBrowseRules';
import { filterToVisibleTeams, type StandingsScope } from '@/lib/standingsVisibility';
import { tilesForViewer } from '@/lib/tilesForViewer';

/** How far back a stream may have gone quiet and still be playing out its delay. */
const RECENT_MS = LIVE_IDLE_MS + Math.max(...LIVE_DELAYS) * 1000 + 60_000;

export interface BroadcastStream {
  key: string;
  rsn: string;
  accountId: number;
  teamId: number | null;
  delayS: number;
  /** The watch page (/live/<name> for public streams, the key otherwise). */
  path: string;
  /** Where they are, as the picture shows it (behind the delay); null when unknown. */
  activity: string | null;
  /** Logged out or hopping worlds (as of the delay): still live, the tile says so. */
  paused: boolean;
  avatar: string | null;
  /** The stream's first tick (epoch ms). */
  firstMs: number;
  /** Their own channel, live now (lib/liveLayer streamChannels + pickChannel): the enlarged picture can play it in EmbedPlayer. */
  platform: StreamChannel | null;
}

/** One stream row with what the rules need. */
interface StreamFacts {
  id: number;
  key: string;
  userId: number;
  accountId: number;
  playerId: number;
  clanId: number | null;
  visibility: 'public' | 'clan' | 'link';
  delayMs: number;
  firstMs: number;
  lastMs: number;
  endedAt: number | null;
  lastSeenAt: number;
  hidden: boolean;
  ownerHidden: boolean;
  trail: unknown;
  rsn: string;
  youtubeVideoId: string | null;
}

const ownerHiddenSql = sql<boolean>`(${players.banned} or ${users.banned} or ${accounts.erasedAt} is not null)`;

/** Streams of these characters that are running or still playing out their delay. */
async function recentStreams(accountIds: readonly number[], now: number): Promise<(StreamFacts & { over: boolean })[]> {
  if (!accountIds.length) return [];
  const rows = await db
    .select({
      id: replayStreams.id,
      key: replayStreams.key,
      userId: replayStreams.userId,
      accountId: replayStreams.accountId,
      playerId: accounts.playerId,
      clanId: replayStreams.clanId,
      visibility: replayStreams.visibility,
      delayMs: replayStreams.delayMs,
      firstMs: replayStreams.firstMs,
      lastMs: replayStreams.lastMs,
      endedAt: replayStreams.endedAt,
      lastSeenAt: replayStreams.lastSeenAt,
      hiddenAt: replayStreams.hiddenAt,
      youtubeVideoId: replayStreams.youtubeVideoId,
      trail: replayStreams.activityTrail,
      rsn: accounts.rsn,
      ownerHidden: ownerHiddenSql,
    })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    // clan-scope: global -- streams of characters the caller already found on this event's board.
    .where(and(inArray(replayStreams.accountId, [...accountIds]), gte(replayStreams.lastSeenAt, new Date(now - RECENT_MS))))
    .orderBy(desc(replayStreams.startedAt));
  return rows.map((r) => {
    const endedAt = r.endedAt?.getTime() ?? null;
    const lastSeenAt = r.lastSeenAt.getTime();
    return {
      id: r.id,
      key: r.key,
      userId: r.userId,
      accountId: r.accountId,
      playerId: r.playerId,
      clanId: r.clanId,
      visibility: readLiveVisibility(r.visibility),
      delayMs: r.delayMs,
      firstMs: r.firstMs,
      lastMs: r.lastMs,
      endedAt,
      lastSeenAt,
      hidden: r.hiddenAt != null,
      ownerHidden: !!r.ownerHidden,
      trail: r.trail,
      rsn: r.rsn,
      youtubeVideoId: r.youtubeVideoId ?? null,
      over: streamOver({ endedAt, lastSeenAt, lastMs: r.lastMs, delayMs: r.delayMs }, now),
    };
  });
}

/** Who is looking: their login, and which clans they are inside (asked once per clan, lib/clanInsider). */
export interface BroadcastViewer {
  userId: number | null;
  insider: (clanId: number) => Promise<boolean>;
}

async function insiderSet(clanIds: Iterable<number>, viewer: BroadcastViewer): Promise<Set<number>> {
  const out = new Set<number>();
  if (viewer.userId == null) return out;
  const ids = [...new Set(clanIds)];
  const answers = await Promise.all(ids.map(async (id) => [id, await viewer.insider(id).catch(() => false)] as const));
  for (const [id, yes] of answers) if (yes) out.add(id);
  return out;
}

/**
 * Each shown stream's own channel, live and playable now (lib/liveLayer streamChannels: the profile's
 * shown links, cached live checks; pickChannel: the one to play). Asked only for streams this viewer
 * may see; a failure is "none".
 */
async function platformLive(rows: readonly Pick<StreamFacts, 'id' | 'userId' | 'youtubeVideoId'>[]): Promise<Map<number, StreamChannel>> {
  const out = new Map<number, StreamChannel>();
  await Promise.all(
    rows.slice(0, 16).map(async (r) => {
      const pick = pickChannel(await streamChannels({ userId: r.userId, youtubeVideoId: r.youtubeVideoId }));
      if (pick?.live && pick.embedId) out.set(r.id, pick);
    }),
  );
  return out;
}

/** Which of these streams this viewer may see on a broadcast page (by stream id). */
async function visibleStreamIds(rows: readonly (StreamFacts & { over: boolean })[], viewer: BroadcastViewer, eventPublic: boolean): Promise<Set<number>> {
  const insiderOf = await insiderSet(
    rows.filter((r) => r.visibility === 'clan' && r.clanId != null).map((r) => r.clanId!),
    viewer,
  );
  const out = new Set<number>();
  for (const r of rows) {
    const own = viewer.userId != null && r.userId === viewer.userId && r.visibility !== 'link';
    if (own || streamShown({ visibility: r.visibility, clanId: r.clanId, ownerHidden: r.ownerHidden, hiddenByStaff: r.hidden }, { eventPublic, insiderOf })) out.add(r.id);
  }
  return out;
}

/** The streams to show, as the page draws them (pictures, activity, platform channel). */
async function shownStreams(rows: (StreamFacts & { over: boolean })[], teamOf: (accountId: number) => number | null, viewer: BroadcastViewer, eventPublic: boolean, now: number, visible?: Set<number>): Promise<BroadcastStream[]> {
  const may = visible ?? (await visibleStreamIds(rows, viewer, eventPublic));
  // One stream per character: its newest still playing.
  const seen = new Set<number>();
  const shown = rows.filter((r) => {
    if (r.over || seen.has(r.accountId) || !may.has(r.id)) return false;
    seen.add(r.accountId);
    return true;
  });
  const [extras, platforms] = await Promise.all([
    liveCardExtras(shown, viewer.userId).catch(() => ({ avatars: new Map<number, string>(), followed: new Set<number>() })),
    platformLive(shown).catch(() => new Map<number, StreamChannel>()),
  ]);
  return shown.map((r) => ({
    key: r.key,
    rsn: r.rsn,
    accountId: r.accountId,
    teamId: teamOf(r.accountId),
    delayS: Math.round(r.delayMs / 1000),
    path: livePath(r),
    activity: liveActivity({ trail: r.trail, delayMs: r.delayMs }, now, true),
    paused: livePaused({ trail: r.trail, delayMs: r.delayMs }, now),
    avatar: extras.avatars.get(r.accountId) ?? null,
    firstMs: r.firstMs,
    platform: platforms.get(r.id) ?? null,
  }));
}

// ── Event boards ───────────────────────────────────────────────────────────────────────────────────

export interface BroadcastTeam {
  id: number;
  name: string;
  color: string;
  /** Tiles done that may show now; null while the standings curtain hides this team from the viewer. */
  done: number | null;
  /** This team's hold in seconds (0: shown at the event's own pace). */
  holdS: number;
}

export interface BroadcastTile {
  id: number;
  label: string;
  icon: string | null;
  position: number;
}

export interface BroadcastDone {
  /** The completion's id (the moment link asks by it). */
  id: number;
  teamId: number;
  tileId: number;
  atMs: number;
  /** Who finished it, when the board records one. */
  by: string | null;
}

export interface EventBroadcastState {
  kind: 'event';
  eventId: number;
  name: string;
  clanName: string;
  /** 'bingo' draws the grid; other formats list the teams and the results. */
  format: string;
  grid: { rows: number; cols: number } | null;
  teams: BroadcastTeam[];
  tiles: BroadcastTile[];
  done: BroadcastDone[];
  streams: BroadcastStream[];
  holdNote: string | null;
  /** The standings curtain is down for this viewer: only their own team's results show. */
  curtain: boolean;
  /** The board's tiles are not revealed to this viewer yet. */
  boardHidden: boolean;
  live: boolean;
  now: number;
}

type EventRow = typeof events.$inferSelect;

/** Every character on the board with its team. */
async function boardSeats(eventId: number): Promise<{ accountId: number; teamId: number | null; id: number; name: string }[]> {
  const rows = await db
    .select({ id: eventParticipants.id, accountId: eventParticipants.accountId, teamId: eventParticipants.teamId, name: eventParticipants.name })
    .from(eventParticipants)
    .where(and(eq(eventParticipants.eventId, eventId), isNotNull(eventParticipants.accountId)));
  return rows.map((r) => ({ id: r.id, accountId: r.accountId!, teamId: r.teamId, name: r.name }));
}

/**
 * Each team's hold for this viewer, from every stream of its players still playing. A stream the
 * viewer may not see still holds its team, at the longest delay there is, and never shows in what
 * the page says (lib/broadcastRules viewerHolds).
 */
async function holdsFor(event: Pick<EventRow, 'id' | 'visibility'>, viewer: BroadcastViewer, now: number) {
  const seats = await boardSeats(event.id);
  const teamOfAccount = new Map(seats.map((s) => [s.accountId, s.teamId]));
  const streams = await recentStreams(
    seats.map((s) => s.accountId),
    now,
  );
  const visible = await visibleStreamIds(streams, viewer, event.visibility === 'public');
  const { release, display } = viewerHolds(streams.map((s) => ({ teamId: teamOfAccount.get(s.accountId) ?? null, delayMs: s.delayMs, over: s.over, visible: visible.has(s.id) })));
  return { seats, teamOfAccount, streams, visible, holds: release, display };
}

/** The completions of the tiles this viewer may see, of the teams they may see, as released now. */
async function releasedCompletions(event: EventRow, scope: StandingsScope, holds: ReadonlyMap<number, number>, now: number) {
  const visibleTiles = await tilesForViewer(event, await db.select().from(tiles).where(eq(tiles.eventId, event.id)));
  const tileIds = visibleTiles.map((t) => t.id);
  const rows = tileIds.length
    ? await db
        .select({ id: completions.id, teamId: completions.teamId, tileId: completions.tileId, completedAt: completions.completedAt, creditPlayerId: completions.creditPlayerId })
        .from(completions)
        .where(inArray(completions.tileId, tileIds))
    : [];
  const shown = filterToVisibleTeams(scope, rows, (r) => r.teamId).map((r) => ({ ...r, atMs: parseStamp(r.completedAt) }));
  return { visibleTiles, released: releasedNow(shown, holds, now) };
}

/** The whole page's state for this viewer. */
export async function eventBroadcast(event: EventRow, viewer: BroadcastViewer, scope: StandingsScope, now = Date.now()): Promise<EventBroadcastState> {
  const [clan, teamRows, held] = await Promise.all([
    db.query.clans.findFirst({ where: eq(clans.id, event.clanId), columns: { name: true } }),
    db.select({ id: teams.id, name: teams.name, color: teams.color }).from(teams).where(eq(teams.eventId, event.id)),
    holdsFor(event, viewer, now),
  ]);
  const { visibleTiles, released } = await releasedCompletions(event, scope, held.holds, now);
  const seatName = new Map(held.seats.map((s) => [s.id, s.name]));
  const doneCount = new Map<number, number>();
  for (const c of released) doneCount.set(c.teamId, (doneCount.get(c.teamId) ?? 0) + 1);
  const streams = await shownStreams(held.streams, (a) => held.teamOfAccount.get(a) ?? null, viewer, event.visibility === 'public', now, held.visible);
  const start = parseStamp(event.startDate);
  const end = parseStamp(event.forceEndedAt) ?? parseStamp(event.endDate);
  const format = event.format || 'bingo';
  return {
    kind: 'event',
    eventId: event.id,
    name: event.name,
    clanName: clan?.name ?? '',
    format,
    grid: format === 'bingo' ? gridDims(event) : null,
    teams: teamRows.map((t) => ({ id: t.id, name: t.name, color: t.color, done: scope.hidden && !scope.ownTeamIds.has(t.id) ? null : (doneCount.get(t.id) ?? 0), holdS: Math.round((held.display.get(t.id) ?? 0) / 1000) })),
    tiles: visibleTiles.map((t) => ({ id: t.id, label: t.label, icon: t.icon ?? null, position: t.position })),
    done: released
      .filter((c) => c.atMs != null)
      .map((c) => ({ id: c.id, teamId: c.teamId, tileId: c.tileId, atMs: c.atMs!, by: c.creditPlayerId != null ? (seatName.get(c.creditPlayerId) ?? null) : null }))
      .sort((a, b) => a.atMs - b.atMs),
    streams,
    holdNote: holdNote(held.display),
    curtain: scope.hidden,
    boardHidden: !visibleTiles.length,
    live: (start == null || start <= now) && (end == null || end > now),
    now,
  };
}

// ── The moment a tile was done ─────────────────────────────────────────────────────────────────────

export type BroadcastMoment =
  | { kind: 'live'; rsn: string; src: string; startAt: number; path: string }
  | { kind: 'replay'; rsn: string; src: string; startAt: number; path: string };

/**
 * Where to watch a completion: the stream's live buffer while it still holds the moment, else a
 * recording the viewer may watch. Only a completion this viewer may see now (its tile, its team, past
 * its team's hold), and only pictures the page itself would show them. Null when there is none.
 */
export async function eventMoment(event: EventRow, completionId: number, viewer: BroadcastViewer, scope: StandingsScope, now = Date.now()): Promise<BroadcastMoment | null> {
  if (!Number.isInteger(completionId)) return null;
  const held = await holdsFor(event, viewer, now);
  const { released } = await releasedCompletions(event, scope, held.holds, now);
  const c = released.find((r) => r.id === completionId);
  if (!c || c.atMs == null) return null;
  const at = c.atMs;
  // Who might have it on screen: whoever finished it first, then the rest of the team.
  const credit = c.creditPlayerId != null ? held.seats.find((s) => s.id === c.creditPlayerId) : undefined;
  const candidates = [...new Set([...(credit ? [credit.accountId] : []), ...held.seats.filter((s) => s.teamId === c.teamId).map((s) => s.accountId)])];
  // The stretch may never pass what the team's pictures show now.
  const teamGate = liveGate(now, held.holds.get(c.teamId) ?? 0);

  // 1. A stream's live buffer.
  for (const accountId of candidates) {
    for (const s of held.streams.filter((x) => x.accountId === accountId && x.firstMs <= at && at <= x.lastMs + 60_000)) {
      if (!held.visible.has(s.id)) continue;
      const gate = Math.min(s.lastMs, liveGate(now, s.delayMs), teamGate);
      const stretch = momentStretch(at, gate);
      if (!stretch) continue;
      const ring = await db
        .select({ seq: replayStreamBatches.seq, fromMs: replayStreamBatches.fromMs, toMs: replayStreamBatches.toMs, key: replayStreamBatches.key, bytes: replayStreamBatches.bytes })
        .from(replayStreamBatches)
        .where(eq(replayStreamBatches.streamId, s.id));
      const plan = windowPlan(ring, stretch.from, stretch.to, gate);
      // The ring must still reach back to the stretch (it keeps the delay plus a two-minute join window).
      if (!plan || plan.from > stretch.from + 5_000) continue;
      return { kind: 'live', rsn: s.rsn, src: `/api/live/${s.key}/replay?from=${Math.round(plan.from)}&to=${Math.round(plan.to)}`, startAt: plan.from, path: livePath(s) };
    }
  }

  // 2. A recording of it this viewer may watch (public, their clan's, their own).
  const sessions = await db
    .select({ id: replaySessions.id, accountId: replaySessions.accountId, startedAt: replaySessions.startedAt, lastMs: replaySessions.lastMs })
    .from(replaySessions)
    // clan-scope: global -- recordings of characters on this board; recordingFor decides who may watch each.
    // Never one uploaded from a file (lib/replayFileRules): a file is easy to edit, so it is never shown as footage of a completion.
    .where(
      and(
        inArray(replaySessions.accountId, candidates.length ? candidates : [-1]),
        lte(replaySessions.startedAt, new Date(at)),
        gte(replaySessions.lastMs, at - 5_000),
        isNull(replaySessions.source),
      ),
    )
    .orderBy(desc(replaySessions.startedAt))
    .limit(8);
  for (const accountId of candidates) {
    for (const r of sessions.filter((x) => x.accountId === accountId)) {
      const access = await recordingFor(viewer.userId, r.id, null, viewer.insider).catch(() => null);
      if (!access?.rights.watch || access.visibility === 'link') continue;
      // Shared by a live stream: only the part that was live, its offsets from that part's start (lib/recordingAccess).
      if (access.range && (at < access.range.fromMs || at > access.range.toMs)) continue;
      const start = access.range ? access.range.fromMs : r.startedAt.getTime();
      const stretch = momentStretch(at, Math.min(access.range ? access.range.toMs : r.lastMs, teamGate));
      if (!stretch) continue;
      const from = Math.max(0, stretch.from - start);
      const to = Math.max(from + 1, stretch.to - start);
      const rsn = (await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { rsn: true } }))?.rsn ?? '';
      return { kind: 'replay', rsn, src: `/api/replays/sessions/${r.id}/replay?from=${from}&to=${to}`, startAt: start + from, path: `/replay/session/${r.id}` };
    }
  }
  return null;
}

// ── Held values (a boss of the week's counts) ──────────────────────────────────────────────────────

/**
 * Each subject's value as it stood its hold ago (lib/broadcastRules heldSample), noting the value now
 * when it changed. Subjects with no hold are answered with the value now and never written down.
 */
export async function heldValues(scope: string, entries: readonly { accountId: number; value: number; holdMs: number }[], now = Date.now()): Promise<Map<number, number | null>> {
  const out = new Map<number, number | null>();
  const heldOnes = entries.filter((e) => e.holdMs > 0);
  for (const e of entries) if (e.holdMs <= 0) out.set(e.accountId, e.value);
  if (!heldOnes.length) return out;
  const ids = heldOnes.map((e) => e.accountId);
  const rows = await db
    .select({ id: broadcastSamples.id, accountId: broadcastSamples.accountId, value: broadcastSamples.value, seenAt: broadcastSamples.seenAt })
    .from(broadcastSamples)
    .where(and(eq(broadcastSamples.scope, scope), inArray(broadcastSamples.accountId, ids)));
  const by = new Map<number, (Sample & { id: number })[]>();
  for (const r of rows) {
    const list = by.get(r.accountId) ?? [];
    list.push({ id: r.id, value: Number(r.value), seenAtMs: r.seenAt.getTime() });
    by.set(r.accountId, list);
  }
  const writes: { scope: string; accountId: number; value: number; seenAt: Date }[] = [];
  const drops: number[] = [];
  for (const e of heldOnes) {
    const list = by.get(e.accountId) ?? [];
    const newest = list.reduce<Sample | null>((a, b) => (!a || b.seenAtMs > a.seenAtMs ? b : a), null);
    if (sampleNeeded(newest, e.value)) {
      writes.push({ scope, accountId: e.accountId, value: e.value, seenAt: new Date(now) });
      list.push({ id: -1, value: e.value, seenAtMs: now });
    }
    out.set(e.accountId, heldSample(list, e.holdMs, now));
    for (const d of samplesToDrop(list, now)) if (d.id > 0) drops.push(d.id);
  }
  if (writes.length) await db.insert(broadcastSamples).values(writes);
  if (drops.length) await db.delete(broadcastSamples).where(inArray(broadcastSamples.id, drops));
  return out;
}

// ── Boss (or skill) of the week ────────────────────────────────────────────────────────────────────

export interface BroadcastRow {
  rsn: string;
  /** The count as the board may show it now; null while a streamer's count is held and none is old enough. */
  value: number | null;
  /** Held to this player's stream delay. */
  held: boolean;
  /** Their stream on this page, when one shows. */
  streamKey: string | null;
}

export interface WeeklyBroadcastState {
  kind: 'weekly';
  competitionId: number;
  name: string;
  clanName: string;
  metric: string;
  endDate: string;
  rows: BroadcastRow[];
  /** All the counts shown, added up. */
  total: number;
  streams: BroadcastStream[];
  holdNote: string | null;
  live: boolean;
  now: number;
}

type CompetitionRow = typeof weeklyCompetitions.$inferSelect;

export async function weeklyBroadcast(
  comp: CompetitionRow,
  board: readonly { rsn: string; gained: number }[],
  participants: readonly { rsn: string; accountId: number | null }[],
  viewer: BroadcastViewer,
  now = Date.now(),
): Promise<WeeklyBroadcastState> {
  const accountOf = new Map(participants.filter((p) => p.accountId != null).map((p) => [p.rsn, p.accountId!]));
  const accountIds = [...new Set(accountOf.values())];
  const [clan, streams] = await Promise.all([db.query.clans.findFirst({ where: eq(clans.id, comp.clanId), columns: { name: true, visibility: true } }), recentStreams(accountIds, now)]);
  // Each player is their own "team" here: held to their own stream's delay. A stream this viewer may
  // not see holds at the longest delay and shows nowhere (lib/broadcastRules viewerHolds).
  const eventPublic = clan?.visibility === 'public';
  const visible = await visibleStreamIds(streams, viewer, eventPublic);
  const { release, display } = viewerHolds(streams.map((s) => ({ teamId: s.accountId, delayMs: s.delayMs, over: s.over, visible: visible.has(s.id) })));
  const values = await heldValues(
    `weekly:${comp.id}`,
    board.filter((b) => accountOf.has(b.rsn)).map((b) => ({ accountId: accountOf.get(b.rsn)!, value: b.gained, holdMs: release.get(accountOf.get(b.rsn)!) ?? 0 })),
    now,
  );
  const shown = await shownStreams(streams, () => null, viewer, eventPublic, now, visible);
  const streamOf = new Map(shown.map((s) => [s.accountId, s.key]));
  const rows: BroadcastRow[] = board.map((b) => {
    const a = accountOf.get(b.rsn);
    const held = a != null && (display.get(a) ?? 0) > 0;
    const v = a != null && values.has(a) ? values.get(a)! : b.gained;
    // A held count with nothing old enough: null for a stream the page shows ("held"), never the count
    // now. For a stream it does not show, the week's start (0), which looks like any slow-to-update
    // player and says nothing of the stream.
    return { rsn: b.rsn, value: v == null && !held ? 0 : v, held, streamKey: a != null ? (streamOf.get(a) ?? null) : null };
  });
  rows.sort((x, y) => (y.value ?? -1) - (x.value ?? -1));
  const start = parseStamp(comp.startDate);
  const end = parseStamp(comp.endDate);
  return {
    kind: 'weekly',
    competitionId: comp.id,
    name: comp.title,
    clanName: clan?.name ?? '',
    metric: comp.metric,
    endDate: comp.endDate,
    rows,
    total: rows.reduce((n, r) => n + (r.value ?? 0), 0),
    streams: shown,
    holdNote: holdNote(display) ? 'Counts follow each player’s stream delay' : null,
    live: comp.status === 'active' || ((start == null || start <= now) && (end == null || end > now)),
    now,
  };
}

// ── Entry points: Live now ─────────────────────────────────────────────────────────────────────────

export interface BroadcastEntry {
  /** The broadcast page, clan-prefixed. */
  path: string;
  name: string;
  clanName: string;
  streams: number;
  kind: 'event' | 'weekly';
}

/**
 * Events and competitions running now with at least one of `streams` (already filtered for this
 * viewer, lib/replayHome liveNowList) on them, for the Live now page. `mayRead` answers whether the
 * viewer may see each one (lib/eventAccess canSeeEvent, lib/competitionTeamsDb).
 */
export async function liveBroadcasts(
  streams: readonly { accountId: number }[],
  mayRead: { event: (eventId: number) => Promise<boolean>; weekly: (comp: CompetitionRow) => Promise<boolean> },
  now = Date.now(),
  limit = 6,
): Promise<BroadcastEntry[]> {
  const accountIds = [...new Set(streams.map((s) => s.accountId))];
  if (!accountIds.length) return [];
  const nowIso = new Date(now).toISOString();
  const [evRows, wkRows] = await Promise.all([
    db
      .select({ id: events.id, name: events.name, startDate: events.startDate, endDate: events.endDate, accountId: eventParticipants.accountId, clanName: clans.name, slug: clans.slug, kind: clans.kind })
      .from(eventParticipants)
      .innerJoin(events, eq(events.id, eventParticipants.eventId))
      .innerJoin(clans, eq(clans.id, events.clanId))
      // clan-scope: global -- events of characters streaming now; mayRead decides who sees each.
      .where(and(inArray(eventParticipants.accountId, accountIds), isNull(events.forceEndedAt), eq(events.practice, false), isNotNull(events.startDate), lte(events.startDate, nowIso), or(isNull(events.endDate), gte(events.endDate, nowIso)))),
    db
      .select({ comp: weeklyCompetitions, accountId: clanMemberships.accountId, clanName: clans.name, slug: clans.slug, kind: clans.kind })
      .from(weeklyParticipants)
      .innerJoin(clanMemberships, eq(clanMemberships.id, weeklyParticipants.clanMemberId))
      .innerJoin(weeklyCompetitions, eq(weeklyCompetitions.id, weeklyParticipants.competitionId))
      .innerJoin(clans, eq(clans.id, weeklyCompetitions.clanId))
      // clan-scope: global -- competitions of characters streaming now; mayRead decides who sees each.
      .where(and(inArray(clanMemberships.accountId, accountIds), eq(weeklyCompetitions.status, 'active'))),
  ]);
  const out: BroadcastEntry[] = [];
  const evBy = new Map<number, { row: (typeof evRows)[number]; accounts: Set<number> }>();
  for (const r of evRows) {
    // Stamps are stored two ways (lib/dbTime): the text comparison above is a first cut, this the real one.
    const s = parseStamp(r.startDate);
    const e = parseStamp(r.endDate);
    if ((s != null && s > now) || (e != null && e <= now)) continue;
    const g = evBy.get(r.id) ?? { row: r, accounts: new Set<number>() };
    if (r.accountId != null) g.accounts.add(r.accountId);
    evBy.set(r.id, g);
  }
  for (const { row, accounts: a } of evBy.values()) {
    if (!(await mayRead.event(row.id).catch(() => false))) continue;
    out.push({ path: clanPathOf({ slug: row.slug, kind: row.kind }, `/events/${row.id}/broadcast`), name: row.name, clanName: row.clanName, streams: a.size, kind: 'event' });
  }
  const wkBy = new Map<number, { row: (typeof wkRows)[number]; accounts: Set<number> }>();
  for (const r of wkRows) {
    const g = wkBy.get(r.comp.id) ?? { row: r, accounts: new Set<number>() };
    if (r.accountId != null) g.accounts.add(r.accountId);
    wkBy.set(r.comp.id, g);
  }
  for (const { row, accounts: a } of wkBy.values()) {
    if (!(await mayRead.weekly(row.comp).catch(() => false))) continue;
    out.push({ path: clanPathOf({ slug: row.slug, kind: row.kind }, `/weekly/${row.comp.id}/broadcast`), name: row.comp.title, clanName: row.clanName, streams: a.size, kind: 'weekly' });
  }
  return out.sort((x, y) => y.streams - x.streams).slice(0, limit);
}

/** How many of these characters' streams a broadcast page would show this viewer (the entry links on the event and competition pages). */
export async function streamCountFor(accountIds: readonly number[], eventPublic: boolean, viewer: BroadcastViewer, now = Date.now()): Promise<number> {
  const streams = await recentStreams(accountIds, now);
  const insiderOf = await insiderSet(
    streams.filter((s) => s.visibility === 'clan' && s.clanId != null).map((s) => s.clanId!),
    viewer,
  );
  const shown = streams.filter(
    (s) =>
      !s.over &&
      ((viewer.userId != null && s.userId === viewer.userId && s.visibility !== 'link') ||
        streamShown({ visibility: s.visibility, clanId: s.clanId, ownerHidden: s.ownerHidden, hiddenByStaff: s.hidden }, { eventPublic, insiderOf })),
  );
  return new Set(shown.map((s) => s.accountId)).size;
}

/** The same for an event's board. */
export async function eventStreamCount(event: Pick<EventRow, 'id' | 'visibility'>, viewer: BroadcastViewer, now = Date.now()): Promise<number> {
  const seats = await boardSeats(event.id);
  return streamCountFor(
    seats.map((s) => s.accountId),
    event.visibility === 'public',
    viewer,
    now,
  );
}
