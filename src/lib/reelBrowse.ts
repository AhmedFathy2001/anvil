import { and, desc, eq, gte, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, players, replayStreams, replayStreamViewers, users } from '@/db/schema';
import { verifyPluginTokenUser } from '@/lib/auth';
import { LIVE_IDLE_MS, LIVE_VIEWER_TTL_MS, listable, readLiveVisibility } from '@/lib/liveStreamRules';
import { resolvePluginCharacter } from '@/lib/pluginAccount';
import { cursorOf, likeAny, liveActivity, livePaused, type LiveScope } from '@/lib/reelBrowseRules';

/**
 * Anvil Reel's Live tab (GET /api/reel/live): streams running now, newest first. Only what may be
 * listed (lib/liveStreamRules listable): never a link stream, a clan stream only to its own clan's
 * members, never a banned streamer's. A search reads the streamer's name only, nobody else's.
 */

/** Who is asking, from a Reel token: the person, and the clans of the character they play now. */
export interface ReelViewer {
  userId: number;
  playerId: number | null;
  accountId: number | null;
  clanIds: number[];
}

/** The Reel token's person (the route said which tokens it takes first); null when signed out. */
export async function reelViewer(request: Request): Promise<ReelViewer | null> {
  const user = await verifyPluginTokenUser(request);
  if (!user) return null;
  const [[u], character] = await Promise.all([
    db.select({ playerId: users.playerId }).from(users).where(eq(users.id, user.userId)).limit(1),
    resolvePluginCharacter(request).catch(() => null),
  ]);
  const accountId = character && character.userId === user.userId ? character.accountId : null;
  const clanIds = accountId
    ? (await db.select({ clanId: clanMemberships.clanId }).from(clanMemberships).where(and(eq(clanMemberships.accountId, accountId), isNull(clanMemberships.leftAt)))).map((r) => r.clanId)
    : [];
  return { userId: user.userId, playerId: u?.playerId ?? null, accountId, clanIds };
}

export interface LiveItem {
  key: string;
  name: string;
  activity: string | null;
  viewers: number;
  startedAt: string;
  url: string;
  thumb: null;
}

export async function browseLive(
  opts: { scope: LiveScope; clanIds: readonly number[]; q: string; cursor: { ms: number; id: number } | null; limit: number; followIds?: readonly number[] },
  now = Date.now(),
): Promise<{ items: LiveItem[]; next: string | null }> {
  const clanIds = [...opts.clanIds];
  const follows = [...(opts.followIds ?? [])];
  // clan-scope: these clans (the viewer's own seats) -- streams started in them, by a character still seated there.
  const inMyClans = () =>
    and(
      inArray(replayStreams.clanId, clanIds),
      inArray(replayStreams.visibility, ['public', 'clan']),
      inArray(replayStreams.accountId, db.select({ id: clanMemberships.accountId }).from(clanMemberships).where(and(inArray(clanMemberships.clanId, clanIds), isNull(clanMemberships.leftAt)))),
    );
  const scope =
    opts.scope === 'everyone'
      ? eq(replayStreams.visibility, 'public')
      : opts.scope === 'following'
        ? follows.length
          ? and(
              // following: the streams of people the viewer follows, as they'd be listed anyway (public, or a clan stream of the viewer's clans).
              inArray(replayStreams.userId, follows),
              clanIds.length ? or(eq(replayStreams.visibility, 'public'), inMyClans()) : eq(replayStreams.visibility, 'public'),
            )
          : null
        : clanIds.length
          ? inMyClans()
          : null;
  if (!scope) return { items: [], next: null };
  const c = opts.cursor;
  const rows = await db
    .select({
      id: replayStreams.id,
      key: replayStreams.key,
      clanId: replayStreams.clanId,
      visibility: replayStreams.visibility,
      startedAt: replayStreams.startedAt,
      trail: replayStreams.activityTrail,
      delayMs: replayStreams.delayMs,
      rsn: accounts.rsn,
      pBanned: players.banned,
      uBanned: users.banned,
      // Who is watching now: read only (the watch page counts them).
      viewers: sql<number>`(select count(*)::int from ${replayStreamViewers} v where v.stream_id = "replay_streams"."id" and v.seen_at >= ${new Date(now - LIVE_VIEWER_TTL_MS).toISOString()}::timestamptz)`,
    })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    .where(
      and(
        scope,
        isNull(replayStreams.endedAt),
        gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS)),
        eq(players.banned, false),
        eq(users.banned, false),
        opts.q ? ilike(accounts.rsn, likeAny(opts.q)) : undefined,
        c ? or(lt(replayStreams.startedAt, new Date(c.ms)), and(eq(replayStreams.startedAt, new Date(c.ms)), lt(replayStreams.id, c.id))) : undefined,
      ),
    )
    .orderBy(desc(replayStreams.startedAt), desc(replayStreams.id))
    .limit(opts.limit + 1);
  const more = rows.length > opts.limit;
  const page = rows.slice(0, opts.limit);
  const items = page
    // The listing rule once more, row by row: the query is the speed, this is the guarantee.
    .filter((r) => listable({ visibility: readLiveVisibility(r.visibility), clanId: r.clanId, ownerHidden: r.pBanned || r.uBanned }, { clanId: r.clanId != null && clanIds.includes(r.clanId) ? r.clanId : null, insider: r.clanId != null && clanIds.includes(r.clanId) }))
    .map((r) => ({ key: r.key, name: r.rsn, activity: livePaused(r, now) ? 'Paused' : liveActivity(r, now, true /* the route asked recordingOn first */), viewers: Number(r.viewers) || 0, startedAt: r.startedAt.toISOString(), url: `/live/${r.key}`, thumb: null }));
  const last = page[page.length - 1];
  return { items, next: more && last ? cursorOf(last.startedAt.getTime(), last.id) : null };
}
