import { and, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clans, players, replayStreams, users } from '@/db/schema';
import { LIVE_IDLE_MS, LIVE_VIEWER_TTL_MS, readLiveVisibility, type LiveVisibility } from '@/lib/liveStreamRules';
import { activityOf, clanNamedOnList, liveListShown, orderMyStreams, sortLiveNow } from '@/lib/replayHomeRules';
import { liveActivity, livePaused } from '@/lib/reelBrowseRules';
import { recordingOn } from '@/lib/recordingSwitch';
import { SESSION_IDLE_MS } from '@/lib/replaySessionRules';

/**
 * The Replays home (/replays) and the Live now page (/live), the database half (lib/replayHomeRules
 * has the rules). Streams are read straight from replay_streams (lib/liveStream writes them).
 */

// Tables named in full: a bare column inside a correlated subquery binds to the inner table.
/** Viewers counted now (lib/liveStream touchViewer writes them). */
const viewersNow = (now: number) =>
  sql<number>`(select count(*)::int from "replay_stream_viewers" v where v."stream_id" = "replay_streams"."id" and v."seen_at" >= ${new Date(now - LIVE_VIEWER_TTL_MS)})`;
/** The raid of the streamer's recording running alongside the stream, if they record one. */
const raidAlongside = (now: number) =>
  sql<string | null>`(select rs."raid" from "replay_sessions" rs where rs."account_id" = "replay_streams"."account_id" and rs."end_seq" is null and rs."updated_at" >= ${new Date(now - SESSION_IDLE_MS)} order by rs."started_at" desc limit 1)`;
/** The streamer is barred from the platform, or the character was erased. */
const ownerHiddenSql = sql<boolean>`(${players.banned} or ${users.banned} or ${accounts.erasedAt} is not null)`;
/** Running and listed: staff can take a stream out of the directory (lib/liveStaff hide) while it runs. */
const RUNNING = (now: number) => and(isNull(replayStreams.endedAt), isNull(replayStreams.hiddenAt), gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS)));

export interface LiveNowRow {
  key: string;
  rsn: string;
  clan: { name: string; slug: string; kind: string } | null;
  visibility: LiveVisibility;
  delayMs: number;
  startedAtMs: number;
  viewers: number;
  /** Where they are as the stream shows it (behind its delay), or null (not known, or hidden). */
  activity: string | null;
  /** Logged out or hopping worlds, as of the delay: still live (the card's Paused tag). */
  paused: boolean;
  /** The streamer's title (drizzle/0384), null for none. Plain text. */
  title: string | null;
  userId: number;
  accountId: number;
}

/**
 * Streams running now that this viewer may see listed (lib/replayHomeRules liveListShown): public
 * ones, and clan-only ones of the clans they are inside. `insider` answers for one clan (lib/clanInsider).
 */
export async function liveNowList(viewerUserId: number | null, insider: (clanId: number) => Promise<boolean>, now = Date.now(), limit = 60): Promise<LiveNowRow[]> {
  const rows = await db
    .select({
      key: replayStreams.key,
      userId: replayStreams.userId,
      accountId: replayStreams.accountId,
      visibility: replayStreams.visibility,
      clanId: replayStreams.clanId,
      delayMs: replayStreams.delayMs,
      startedAt: replayStreams.startedAt,
      trail: replayStreams.activityTrail,
      title: replayStreams.title,
      rsn: accounts.rsn,
      ownerHidden: ownerHiddenSql,
      clanName: clans.name,
      clanSlug: clans.slug,
      clanKind: clans.kind,
      clanVisibility: clans.visibility,
      clanPlatformHidden: clans.platformHidden,
      viewers: viewersNow(now),
    })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    .leftJoin(clans, eq(clans.id, replayStreams.clanId))
    .where(and(RUNNING(now), inArray(replayStreams.visibility, ['public', 'clan'])))
    .orderBy(desc(replayStreams.startedAt))
    .limit(limit * 3);
  // The activity line is the recording module's: none while it is closed to this viewer.
  const recording = await recordingOn(viewerUserId).catch(() => false);
  // Asked once per clan on the page, and only for someone signed in.
  const clanIds = [...new Set(rows.map((r) => r.clanId).filter((c): c is number => c != null))];
  const insiderOf = new Set<number>();
  if (viewerUserId != null) {
    const answers = await Promise.all(clanIds.map(async (id) => [id, await insider(id).catch(() => false)] as const));
    for (const [id, yes] of answers) if (yes) insiderOf.add(id);
  }
  const shown = rows
    // The streamer always sees their own (it is their stream, whatever it is set to).
    .filter((r) => liveListShown(r, insiderOf) || (viewerUserId != null && r.userId === viewerUserId && readLiveVisibility(r.visibility) !== 'link'))
    .map((r) => ({
      key: r.key,
      rsn: r.rsn,
      clan:
        r.clanId != null && r.clanName && clanNamedOnList({ id: r.clanId, listed: r.clanVisibility === 'public' && !r.clanPlatformHidden && r.clanKind === 'clan' }, insiderOf)
          ? { name: r.clanName, slug: r.clanSlug!, kind: r.clanKind! }
          : null,
      visibility: readLiveVisibility(r.visibility),
      delayMs: r.delayMs,
      startedAtMs: r.startedAt.getTime(),
      viewers: r.viewers,
      // Never the recording's raid (where they are NOW, ahead of the delay): the stream's own trail, as of now less its delay.
      activity: liveActivity(r, now, recording),
      // Logged out or hopping worlds, as of the delay: still live, the card says Paused.
      paused: recording && livePaused(r, now),
      title: r.title ?? null,
      userId: r.userId,
      accountId: r.accountId,
    }));
  return sortLiveNow(shown).slice(0, limit);
}

/**
 * How many streams the nav's live dot counts: public ones, and clan-only ones of `clanIds` (the
 * person's own clans), nothing of a hidden streamer. One small query on the live index.
 */
/** The rail asks on every page: kept 20 s per set of clans, so a page view is not a database trip. */
const COUNT_TTL_MS = 20_000;
const counted = new Map<string, { at: number; n: Promise<number> }>();

export function liveNowCount(clanIds: readonly number[], now = Date.now()): Promise<number> {
  const key = [...clanIds].sort((a, b) => a - b).join(',');
  const hit = counted.get(key);
  if (hit && now - hit.at < COUNT_TTL_MS) return hit.n;
  if (counted.size > 500) counted.clear();
  const n = liveNowCountUncached(clanIds, now);
  counted.set(key, { at: now, n });
  n.catch(() => counted.delete(key));
  return n;
}

async function liveNowCountUncached(clanIds: readonly number[], now: number): Promise<number> {
  const scope = clanIds.length
    ? or(eq(replayStreams.visibility, 'public'), and(eq(replayStreams.visibility, 'clan'), inArray(replayStreams.clanId, [...clanIds])))
    : eq(replayStreams.visibility, 'public');
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    .where(and(RUNNING(now), scope, sql`not ${ownerHiddenSql}`));
  return n;
}

export interface MyStream {
  key: string;
  rsn: string;
  visibility: LiveVisibility;
  delayMs: number;
  startedAtMs: number;
  endedAtMs: number | null;
  lastSeenAtMs: number;
  live: boolean;
  /** Watching now (live only) and the most at once. */
  viewers: number;
  peakViewers: number;
  /** How long it ran (or has run so far). */
  durationMs: number;
  clanName: string | null;
  activity: string | null;
  /** Their own recording of the same stretch, when they recorded too (recordings stay private). */
  sessionId: number | null;
  /** Their title for it (drizzle/0384), null for none. */
  title: string | null;
}

/** Your streams (kept 30 days as a record), the one running first. */
export async function myStreams(userId: number, now = Date.now(), limit = 40): Promise<MyStream[]> {
  const rows = await db
    .select({
      key: replayStreams.key,
      rsn: accounts.rsn,
      visibility: replayStreams.visibility,
      delayMs: replayStreams.delayMs,
      startedAt: replayStreams.startedAt,
      endedAt: replayStreams.endedAt,
      lastSeenAt: replayStreams.lastSeenAt,
      firstMs: replayStreams.firstMs,
      lastMs: replayStreams.lastMs,
      peakViewers: replayStreams.peakViewers,
      viewers: viewersNow(now),
      raid: raidAlongside(now),
      clanName: clans.name,
      title: replayStreams.title,
      sessionId: sql<number | null>`(select rs."id" from "replay_sessions" rs where rs."user_id" = "replay_streams"."user_id" and rs."account_id" = "replay_streams"."account_id" and rs."started_at" <= to_timestamp("replay_streams"."last_ms" / 1000.0) and rs."last_ms" >= "replay_streams"."first_ms" order by rs."started_at" desc limit 1)`,
    })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .leftJoin(clans, eq(clans.id, replayStreams.clanId))
    .where(eq(replayStreams.userId, userId))
    .orderBy(desc(replayStreams.startedAt))
    .limit(limit);
  const ordered = orderMyStreams(
    rows.map((r) => ({ ...r, startedAtMs: r.startedAt.getTime(), endedAtMs: r.endedAt?.getTime() ?? null, lastSeenAtMs: r.lastSeenAt.getTime() })),
    now,
  );
  return ordered.map((r) => ({
    key: r.key,
    rsn: r.rsn,
    visibility: readLiveVisibility(r.visibility),
    delayMs: r.delayMs,
    startedAtMs: r.startedAtMs,
    endedAtMs: r.endedAtMs,
    lastSeenAtMs: r.lastSeenAtMs,
    live: r.live,
    viewers: r.live ? r.viewers : 0,
    peakViewers: r.peakViewers,
    durationMs: Math.max(0, Number(r.lastMs) - Number(r.firstMs)),
    clanName: r.clanName ?? null,
    activity: r.live ? activityOf(r.raid) : null,
    sessionId: r.sessionId ?? null,
    title: r.title ?? null,
  }));
}
