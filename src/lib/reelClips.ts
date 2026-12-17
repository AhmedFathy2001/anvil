import { clipPosterKey } from '@/lib/clipPoster';
import { and, desc, eq, ilike, inArray, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { db } from '@/db';
import { accounts, clipReplays, clips, players, users } from '@/db/schema';
import { browseClips, type ReelClip } from '@/lib/clipFeed';
import { LIVE_CLIP_STATUS, liveClipName, rightsFor, streamClipById } from '@/lib/liveClips';
import { clipPath, clipRights, readClipVisibility } from '@/lib/liveViewerRules';
import type { ReelViewer } from '@/lib/reelBrowse';
import { cursorOf, mergeClipPages, type ClipScope } from '@/lib/reelBrowseRules';
import { clipName } from '@/lib/replayStudio';

/**
 * Anvil Reel's Clips tab (GET /api/reel/clips): clips posted to a clan (lib/clipFeed browseClips) and
 * scene-replay clips, in one list, newest first. The replay clips:
 *
 *   - mine: every clip of your own with a scene replay, shared or not (what /replays lists as Replay
 *     clips: deaths, cuts from a recorded session, clips cut from your stream). You may always open your own.
 *   - clan: clips cut from a live stream, shared with the clan or everyone, in your character's clans.
 *   - explore: clips cut from a live stream shared with everyone.
 *
 * A stream clip is listed only when its own rights let this viewer watch it (lib/liveViewerRules
 * clipRights), the same answer its page gives. A clip nobody shared is only ever its owner's.
 */
export async function browseReelClips(
  scope: ClipScope,
  viewer: ReelViewer,
  opts: { q: string; like: string; before: { ms: number; id: number } | null; limit: number },
): Promise<{ items: ReelClip[]; next: string | null }> {
  const [posted, replays] = await Promise.all([browseClips(scope, viewer, opts), replayClipsPage(scope, viewer, opts)]);
  return mergeClipPages([posted, replays], opts.limit);
}

const streamer = alias(users, 'reel_clip_owner');

/** One page of scene-replay clips for this scope, and how far it read (a cursor), newest first. */
export async function replayClipsPage(
  scope: ClipScope,
  viewer: ReelViewer,
  opts: { q: string; like: string; before: { ms: number; id: number } | null; limit: number },
): Promise<{ items: ReelClip[]; next: string | null }> {
  const notHidden = and(isNull(clips.hiddenAt), isNull(clips.clanHiddenAt));
  const scopeWhere: SQL | undefined | null =
    scope === 'mine'
      ? // clan-scope: global -- the viewer's own clips, wherever they were made.
        eq(clips.userId, viewer.userId)
      : scope === 'clan' && viewer.clanIds.length
        ? // clan-scope: the viewer's own clans -- stream clips shared with them (or everyone).
          and(eq(clips.status, LIVE_CLIP_STATUS), inArray(clips.clanId, [...viewer.clanIds]), inArray(clips.visibility, ['public', 'clan']), notHidden)
        : scope === 'explore'
          ? // clan-scope: global -- stream clips shared with everyone.
            and(eq(clips.status, LIVE_CLIP_STATUS), eq(clips.visibility, 'public'), notHidden)
          : null;
  if (!scopeWhere) return { items: [], next: null };
  const b = opts.before;
  const rows = await db
    .select({
      id: clips.id,
      userId: clips.userId,
      clippedBy: clips.clippedBy,
      clanId: clips.clanId,
      visibility: clips.visibility,
      title: clips.title,
      moments: clips.moments,
      createdAt: clips.createdAt,
      saveAt: clips.saveAt,
      code: clips.shareCode,
      posterKey: clips.posterKey,
      hiddenAt: clips.hiddenAt,
      clanHiddenAt: clips.clanHiddenAt,
      ticks: clipReplays.ticks,
      rsn: accounts.rsn,
      erasedAt: accounts.erasedAt,
      pBanned: players.banned,
      uBanned: streamer.banned,
    })
    .from(clips)
    .innerJoin(clipReplays, eq(clipReplays.clipId, clips.id))
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(streamer, eq(streamer.id, clips.userId))
    .where(
      and(
        scopeWhere,
        isNotNull(clipReplays.uploadedAt),
        isNull(clips.removedAt),
        opts.q
          ? or(
              ilike(accounts.rsn, opts.like),
              ilike(clips.title, opts.like),
              // Your own clips are also found by the words they are named by (a death, a session's stretch).
              scope === 'mine' ? sql`(${clips.moments} -> 0 ->> 'text') ilike ${opts.like}` : undefined,
            )
          : undefined,
        b ? or(lt(clips.saveAt, new Date(b.ms)), and(eq(clips.saveAt, new Date(b.ms)), lt(clips.id, b.id))) : undefined,
      ),
    )
    .orderBy(desc(clips.saveAt), desc(clips.id))
    .limit(opts.limit + 1);
  const page = rows.slice(0, opts.limit);
  const items: ReelClip[] = [];
  for (const r of page) {
    const mine = r.userId === viewer.userId;
    if (!mine) {
      // The stream clip's own rights, row by row: the query is the speed, this is the guarantee.
      const ownerHidden = !!r.pBanned || !!r.uBanned || r.erasedAt != null || r.hiddenAt != null || r.clanHiddenAt != null;
      const insider = r.clanId != null && viewer.clanIds.includes(r.clanId);
      const rights = clipRights(
        { ownerId: r.userId, clippedBy: r.clippedBy, visibility: readClipVisibility(r.visibility), removed: false, ownerHidden },
        { userId: scope === 'explore' ? null : viewer.userId, modRole: null, insider, viaCode: false },
      );
      if (!rights.watch || !r.code) continue;
    }
    items.push({
      id: r.id,
      title: r.code ? liveClipName(r) : clipName(r.title, r.moments, r.createdAt),
      who: r.rsn,
      at: r.saveAt.toISOString(),
      seconds: r.ticks && r.ticks > 0 ? Math.round(r.ticks * 0.6) : null,
      kind: 'replay',
      thumb: r.posterKey ? `/api/reel/clips/${r.id}/thumb` : null,
      url: r.code ? clipPath(r.code, r.rsn) : `/replay/${r.id}`,
    });
  }
  const last = page[page.length - 1];
  return { items, next: rows.length > opts.limit && last ? cursorOf(last.saveAt.getTime(), last.id) : null };
}

/**
 * A clip's poster key for Reel's thumbnail when the clip is not a posted one: the viewer's own clip,
 * or a stream clip its rights let them watch. Null otherwise.
 */
export async function reelOwnPosterKey(id: number, viewer: ReelViewer): Promise<string | null> {
  // clan-scope: global -- one clip by id; who may see it is checked below.
  const [row] = await db.select({ userId: clips.userId, posterKey: clips.posterKey, removedAt: clips.removedAt }).from(clips).where(eq(clips.id, id)).limit(1);
  if (!row || row.removedAt) return null;
  // Their own clip with no OBS video: the poster still Reel took at the moment (lib/clipPoster).
  if (row.userId === viewer.userId) return row.posterKey ?? (await clipPosterKey(id));
  if (!row.posterKey) return null;
  const live = await streamClipById(id);
  if (!live) return null;
  const rights = await rightsFor(live, viewer.userId, null, async (clanId) => viewer.clanIds.includes(clanId));
  return rights.watch ? row.posterKey : null;
}
