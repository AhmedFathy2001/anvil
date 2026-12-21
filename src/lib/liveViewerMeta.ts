import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, clans, clips, clipReplays, players, replayStreams, users } from '@/db/schema';
import { followState, followedStreamerIds, type FollowState } from '@/lib/liveFollow';
import { replayFor } from '@/lib/liveReplay';
import { mayWatch, type StreamRow } from '@/lib/liveStream';
import { LIVE_IDLE_MS, readLiveVisibility } from '@/lib/liveStreamRules';
import { clipPath, livePath } from '@/lib/liveViewerRules';
import { liveClipName, modRoleFor } from '@/lib/liveClips';
import { clipRights, readClipVisibility } from '@/lib/liveViewerRules';
import { rankIconFile } from '@/lib/liveChatLook';
import { mediaForCharacter } from '@/lib/profileMedia';
import { clanNamedOnList } from '@/lib/replayHomeRules';

/**
 * What the watch page, the Live now cards and a streamer's offline page say about who is streaming
 * (components/live): their picture, clan and rank, the follow button, and a finished stream's clips and
 * replay. Read on the server, for one viewer: a clan's name only where the Live now list would show it.
 */

export interface LiveWho {
  rsn: string;
  /** Profile picture (a still), else their rank icon in their clan (a wiki file), else the initial. */
  avatar: string | null;
  rankIcon: string | null;
  clan: { name: string; slug: string } | null;
  /** Null signed out (the button asks them to sign in); absent on their own stream. */
  follow: FollowState | null;
  own: boolean;
}

/** The facts about a streamer's character, for one viewer. */
export async function liveWho(s: Pick<StreamRow, 'userId' | 'accountId' | 'clanId' | 'rsn'>, viewerId: number | null, insider: (clanId: number) => Promise<boolean>): Promise<LiveWho> {
  const [[acct], seat, clan] = await Promise.all([
    db.select({ playerId: accounts.playerId }).from(accounts).where(eq(accounts.id, s.accountId)).limit(1),
    s.clanId != null
      ? db
          .select({ rank: clanMemberships.rank })
          .from(clanMemberships)
          .where(and(eq(clanMemberships.clanId, s.clanId), eq(clanMemberships.accountId, s.accountId), isNull(clanMemberships.leftAt)))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
    s.clanId != null
      ? db
          .select({ id: clans.id, name: clans.name, slug: clans.slug, kind: clans.kind, visibility: clans.visibility, hidden: clans.platformHidden })
          .from(clans)
          .where(eq(clans.id, s.clanId))
          .limit(1)
          .then((r) => r[0] ?? null)
      : Promise.resolve(null),
  ]);
  const media = await mediaForCharacter(s.accountId, acct?.playerId ?? null, { still: true });
  const listed = !!clan && clan.visibility === 'public' && !clan.hidden && clan.kind === 'clan';
  const inside = clan && !listed && viewerId != null ? await insider(clan.id).catch(() => false) : false;
  const own = viewerId != null && viewerId === s.userId;
  return {
    rsn: s.rsn,
    avatar: media.avatar?.still ?? null,
    rankIcon: rankIconFile(seat?.rank),
    clan: clan && clanNamedOnList({ id: clan.id, listed }, inside ? new Set([clan.id]) : new Set()) ? { name: clan.name, slug: clan.slug } : null,
    follow: viewerId == null || own ? null : await followState(viewerId, s.userId),
    own,
  };
}

export interface StreamClip {
  path: string;
  title: string;
  lengthS: number | null;
  by: string | null;
}

/**
 * Clips cut from a stream, newest first, that this viewer may watch WITHOUT a share code (the same
 * rights check as the clip page with code null): public ones, clan ones for the clan, and any of their
 * own or ones they may edit. A link-only clip is never listed to anyone else, so its code never leaves
 * the page it was shared on. The caller has already checked the viewer may watch the stream.
 */
export async function streamClips(
  streamId: number,
  viewer: { userId: number | null; insider: (clanId: number) => Promise<boolean> },
  limit = 8,
): Promise<StreamClip[]> {
  const rows = await db
    .select({
      code: clips.shareCode,
      title: clips.title,
      moments: clips.moments,
      rsn: accounts.rsn,
      by: users.displayName,
      ticks: clipReplays.ticks,
      ownerId: clips.userId,
      clippedBy: clips.clippedBy,
      visibility: clips.visibility,
      clanId: clips.clanId,
    })
    .from(clips)
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    .innerJoin(clipReplays, eq(clipReplays.clipId, clips.id))
    .leftJoin(users, eq(users.id, clips.clippedBy))
    .where(and(eq(clips.streamId, streamId), isNull(clips.removedAt), isNull(clips.hiddenAt), isNull(clips.clanHiddenAt), isNotNull(clips.shareCode)))
    .orderBy(desc(clips.createdAt))
    .limit(Math.max(limit * 4, 24));
  const out: StreamClip[] = [];
  for (const r of rows) {
    if (out.length >= limit) break;
    const visibility = readClipVisibility(r.visibility);
    const mod = viewer.userId != null && viewer.userId !== r.ownerId ? await modRoleFor(r.ownerId, viewer.userId) : null;
    const inClan = visibility === 'clan' && r.clanId != null && viewer.userId != null ? await viewer.insider(r.clanId).catch(() => false) : false;
    const rights = clipRights({ ownerId: r.ownerId, clippedBy: r.clippedBy, visibility, removed: false, ownerHidden: false }, { userId: viewer.userId, modRole: mod, insider: inClan, viaCode: false });
    if (!rights.watch) continue;
    out.push({ path: clipPath(r.code!, r.rsn), title: liveClipName(r), lengthS: r.ticks ? Math.round(r.ticks * 0.6) : null, by: r.by ?? null });
  }
  return out;
}

export interface EndedStream {
  key: string;
  rsn: string;
  path: string;
  startedAtMs: number;
  endedAtMs: number;
  peakViewers: number;
  clan: { name: string; slug: string } | null;
  avatar: string | null;
  clips: StreamClip[];
  /** The replay this viewer may watch, when the streamer kept one. */
  replay: string | null;
  /** The streamer's title for it (drizzle/0384), null for none. Plain text. */
  title?: string | null;
  /** The streamer (users.id). */
  userId: number;
  /** The kept recording `replay` opens (replay_sessions.id), for its view count; null without one. */
  replaySessionId: number | null;
}

const streamCols = { s: replayStreams, rsn: accounts.rsn, pBanned: players.banned, uBanned: users.banned } as const;

async function endedView(row: StreamRow, viewerId: number | null, insider: (clanId: number) => Promise<boolean>): Promise<EndedStream> {
  const [clipsOf, replay, who] = await Promise.all([streamClips(row.id, { userId: viewerId, insider }, 4), replayFor(row, viewerId, insider), liveWho(row, viewerId, insider)]);
  return {
    key: row.key,
    rsn: row.rsn,
    title: row.title ?? null,
    path: livePath({ key: row.key, visibility: row.visibility, rsn: row.rsn }),
    startedAtMs: row.startedAt.getTime(),
    endedAtMs: (row.endedAt ?? row.lastSeenAt).getTime(),
    peakViewers: row.peakViewers,
    clan: who.clan,
    avatar: who.avatar,
    clips: clipsOf,
    replay,
    userId: row.userId,
    replaySessionId: replay ? (row.replaySessionId ?? null) : null,
  };
}

/** Streams that ended in the last day that this viewer could have watched (link streams never), newest first. */
export async function recentlyEnded(viewerId: number | null, insider: (clanId: number) => Promise<boolean>, now = Date.now(), limit = 6): Promise<EndedStream[]> {
  const rows = await db
    .select(streamCols)
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    .where(
      and(
        inArray(replayStreams.visibility, ['public', 'clan']),
        // Staff took it out of the lists (lib/liveStaff): not listed after it ends either.
        isNull(replayStreams.hiddenAt),
        sql`${replayStreams.lastSeenAt} >= ${new Date(now - 24 * 60 * 60_000)}`,
        sql`(${replayStreams.endedAt} is not null or ${replayStreams.lastSeenAt} < ${new Date(now - LIVE_IDLE_MS)})`,
        eq(players.banned, false),
        eq(users.banned, false),
        isNull(accounts.erasedAt),
      ),
    )
    .orderBy(desc(replayStreams.lastSeenAt))
    .limit(limit * 3);
  const out: EndedStream[] = [];
  for (const r of rows) {
    if (out.length >= limit) break;
    const row: StreamRow = { ...r.s, rsn: r.rsn, ownerHidden: r.pBanned || r.uBanned };
    // Only ones this viewer could list (a clan's own only to its people), as on Live now.
    if (readLiveVisibility(row.visibility) === 'clan' && !(await mayWatch(row, viewerId, insider))) continue;
    out.push(await endedView(row, viewerId, insider));
  }
  return out;
}

/** A streamer's most recent stream this viewer may watch, ended (their offline page). */
export async function lastStreamOf(streamerUserId: number, viewerId: number | null, insider: (clanId: number) => Promise<boolean>): Promise<EndedStream | null> {
  const rows = await db
    .select(streamCols)
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    .where(and(eq(replayStreams.userId, streamerUserId), inArray(replayStreams.visibility, ['public', 'clan'])))
    .orderBy(desc(replayStreams.startedAt))
    .limit(5);
  for (const r of rows) {
    const row: StreamRow = { ...r.s, rsn: r.rsn, ownerHidden: r.pBanned || r.uBanned };
    if (await mayWatch(row, viewerId, insider)) return endedView(row, viewerId, insider);
  }
  return null;
}

export interface LiveCardExtras {
  /** Profile picture stills by character (accountId). */
  avatars: Map<number, string>;
  /** Streamers (userId) this viewer follows. */
  followed: Set<number>;
}

/** What the Live now cards add to each row: the streamer's picture, and whether this viewer follows them. */
export async function liveCardExtras(rows: readonly { userId: number; accountId: number }[], viewerId: number | null): Promise<LiveCardExtras> {
  const ids = [...new Set(rows.map((r) => r.accountId))];
  const [owners, followed] = await Promise.all([
    ids.length ? db.select({ id: accounts.id, playerId: accounts.playerId }).from(accounts).where(inArray(accounts.id, ids)) : Promise.resolve([]),
    viewerId != null ? followedStreamerIds(viewerId).then((l) => new Set(l)) : Promise.resolve(new Set<number>()),
  ]);
  const avatars = new Map<number, string>();
  await Promise.all(
    owners.map(async (o) => {
      const m = await mediaForCharacter(o.id, o.playerId ?? null, { still: true });
      if (m.avatar?.still) avatars.set(o.id, m.avatar.still);
    }),
  );
  return { avatars, followed };
}
