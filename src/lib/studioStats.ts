import { and, count, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clips, contentViews, liveFollows, replaySessions, replayStreams } from '@/db/schema';
import { viewDay } from '@/lib/contentViewRules';
import { viewsSince } from '@/lib/contentViews';
import { clipName } from '@/lib/replayStudio';
import { STATS_DAYS, peakBars, type PeakBar } from '@/lib/studioStatsRules';

export interface StudioStats {
  days: number;
  streams: number;
  /** The most watching at once across the window's streams. */
  peakViewers: number;
  /** Watches of your streams, recordings and clips by people other than you (lib/contentViews: one a viewer a day). */
  views: number;
  /** People who followed you in the window (lib/liveFollow). */
  newFollowers: number;
  bars: PeakBar[];
  topClips: { id: number; title: string; views: number }[];
}

/**
 * Stream stats for one person, from what the site already keeps: replay_streams (count and peak),
 * content_views (their items' watches in the window), live_follows (new followers). A number with no
 * source (watch hours: nothing records how long anyone stayed) is not here.
 */
export async function studioStats(userId: number, now = Date.now()): Promise<StudioStats> {
  const since = new Date(now - STATS_DAYS * 86_400_000);
  const sinceDay = viewDay(since.getTime());
  const [streams, followers, clipRows, sessionRows] = await Promise.all([
    db
      .select({ id: replayStreams.id, startedAt: replayStreams.startedAt, peak: replayStreams.peakViewers })
      .from(replayStreams)
      .where(and(eq(replayStreams.userId, userId), gte(replayStreams.startedAt, since)))
      .orderBy(desc(replayStreams.startedAt)),
    db
      .select({ n: count() })
      .from(liveFollows)
      .where(and(eq(liveFollows.streamerId, userId), gte(liveFollows.createdAt, since))),
    db
      .select({ id: clips.id, title: clips.title, moments: clips.moments, createdAt: clips.createdAt })
      .from(clips)
      .where(and(eq(clips.userId, userId), isNull(clips.removedAt)))
      .orderBy(desc(clips.createdAt))
      .limit(500),
    db.select({ id: replaySessions.id }).from(replaySessions).where(eq(replaySessions.userId, userId)).limit(500),
  ]);
  // Their streams older than the window can still be watched in it (a kept replay is its own item), so views count every stream's id.
  const streamIds = (await db.select({ id: replayStreams.id }).from(replayStreams).where(eq(replayStreams.userId, userId)).limit(500)).map((s) => s.id);
  const countIn = async (kind: 'live' | 'clip' | 'recording', ids: number[]): Promise<number> => {
    if (!ids.length) return 0;
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(contentViews)
      .where(and(eq(contentViews.kind, kind), gte(contentViews.day, sinceDay), inArray(contentViews.itemId, ids)));
    return r?.n ?? 0;
  };
  const clipIds = clipRows.map((c) => c.id);
  const [liveViews, clipViews, recViews, perClip] = await Promise.all([
    countIn('live', streamIds),
    countIn('clip', clipIds),
    countIn('recording', sessionRows.map((s) => s.id)),
    viewsSince('clip', clipIds, sinceDay),
  ]);
  const topClips = clipRows
    .filter((c) => (perClip.get(c.id) ?? 0) > 0)
    .map((c) => ({ id: c.id, title: clipName(c.title, c.moments, c.createdAt), views: perClip.get(c.id) ?? 0 }))
    .sort((a, b) => b.views - a.views)
    .slice(0, 3);
  return {
    days: STATS_DAYS,
    streams: streams.length,
    peakViewers: Math.max(0, ...streams.map((s) => s.peak)),
    views: liveViews + clipViews + recViews,
    newFollowers: followers[0]?.n ?? 0,
    bars: peakBars(streams.map((s) => ({ startedAtMs: s.startedAt.getTime(), peakViewers: s.peak }))),
    topClips,
  };
}
