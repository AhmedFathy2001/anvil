import { and, eq, inArray, sql } from 'drizzle-orm';

import { db } from '@/db';
import { liveFollows } from '@/db/schema';
import type { FollowState } from '@/lib/liveFollow';

/**
 * Follow buttons for a page of streamers at once (Watch's cards; lib/liveFollow followState answers one):
 * each streamer's followers, and whether this viewer follows them and hears when they go live. Two
 * queries whatever the page holds. Signed out, `following` and `alerts` are false.
 */
export async function followViews(viewerId: number | null, streamerIds: readonly number[]): Promise<Map<number, FollowState>> {
  const ids = [...new Set(streamerIds)].filter((n) => Number.isInteger(n) && n > 0);
  const out = new Map<number, FollowState>();
  if (!ids.length) return out;
  const [counts, mine] = await Promise.all([
    db
      .select({ id: liveFollows.streamerId, n: sql<number>`count(*)::int` })
      .from(liveFollows)
      .where(inArray(liveFollows.streamerId, ids))
      .groupBy(liveFollows.streamerId),
    viewerId == null
      ? Promise.resolve([] as { id: number; alerts: boolean }[])
      : db
          .select({ id: liveFollows.streamerId, alerts: liveFollows.alerts })
          .from(liveFollows)
          .where(and(eq(liveFollows.followerId, viewerId), inArray(liveFollows.streamerId, ids))),
  ]);
  const n = new Map(counts.map((c) => [c.id, c.n]));
  const m = new Map(mine.map((r) => [r.id, r.alerts]));
  for (const id of ids)
    out.set(id, {
      following: m.has(id),
      alerts: m.get(id) ?? false,
      followers: n.get(id) ?? 0,
    });
  return out;
}
