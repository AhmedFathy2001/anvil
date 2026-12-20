import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clipReplays, clips } from '@/db/schema';
import { parseClipMoments } from '@/lib/clipRules';
import { publicClipFor } from '@/lib/clipFeed';
import { dayBefore } from '@/lib/contentViewRules';
import { mostViewedEver, mostViewedSince, viewsSince, viewTotals } from '@/lib/contentViews';
import { clipByCode, liveClipName, LIVE_CLIP_STATUS } from '@/lib/liveClips';
import { clipPath, readClipVisibility } from '@/lib/liveViewerRules';
import { browseReelClips } from '@/lib/reelClips';
import type { ReelViewer } from '@/lib/reelBrowse';
import { clipName } from '@/lib/replayStudio';
import { clipBadge, clipCategory, rankTrending, TREND_DAYS, TREND_WINDOWS, type ActivityCat, type TrendWindow } from '@/lib/watchBrowseRules';

/**
 * Watch, Browse (/live): trending clips. Every clip listed is one this viewer may see listed, by the
 * same gates the rest of the site uses: a clip posted to a clan they may read (lib/clipFeed, through
 * lib/reelClips browseReelClips and publicClipFor), and a clip cut from a live stream shared with
 * everyone, or with a clan they are inside. A link-only clip is never listed, nor a clip kept on a
 * player's profile (its owner's alone), nor a personal one. Views (lib/contentViews) only rank them.
 */

export interface TrendClip {
  id: number;
  title: string;
  rsn: string;
  path: string;
  /** A still (GET /api/clips/:id/poster), when one may be kept. */
  poster: string;
  /** 'video': the player's own OBS clip; 'replay': drawn from the game data. */
  media: 'video' | 'replay';
  seconds: number | null;
  badge: { label: string; color: string };
  cat: ActivityCat | null;
  views: number;
  atMs: number;
  userId: number;
  clanId: number | null;
}

/** How many newest clips of each pool are read, and how many most-viewed per window. */
const POOL = 40;
const TOP = 30;
export const TRENDING_SHOWN = 10;

/** Who is browsing, for the clip gates. Signed out: nobody, no clans. */
export interface BrowseViewer {
  userId: number | null;
  playerId: number | null;
  clanIds: number[];
}

/** May this one clip (found by its views, not a gated list) be listed for this viewer? */
async function listable(id: number, v: BrowseViewer, insider: (clanId: number) => Promise<boolean>): Promise<boolean> {
  const [row] = await db.select({ code: clips.shareCode, status: clips.status }).from(clips).where(eq(clips.id, id)).limit(1);
  if (!row) return false;
  const live = row.code ? await clipByCode(row.code) : null;
  if (live) {
    if (live.removed || live.ownerHidden) return false;
    const vis = readClipVisibility(live.visibility);
    // Listed only when shared with everyone, or with a clan this viewer is inside. Never a link clip.
    return vis === 'public' || (vis === 'clan' && live.clanId != null && v.userId != null && (await insider(live.clanId).catch(() => false)));
  }
  return !!(await publicClipFor(id, v.userId != null ? { userId: v.userId, playerId: v.playerId } : null));
}

/** Trending clips for each window, as this viewer may see them. */
export async function trendingClips(v: BrowseViewer, insider: (clanId: number) => Promise<boolean>, now = Date.now()): Promise<Record<TrendWindow, TrendClip[]>> {
  const reelViewer: ReelViewer = {
    userId: v.userId ?? 0,
    playerId: v.playerId,
    accountId: null,
    clanIds: v.clanIds,
  };
  const opts = { q: '', like: '', before: null, limit: POOL };
  const [explore, clan, today, week, ever] = await Promise.all([
    browseReelClips('explore', reelViewer, opts).catch(() => ({ items: [] })),
    v.userId != null && v.clanIds.length ? browseReelClips('clan', reelViewer, opts).catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
    mostViewedSince('clip', dayBefore(now, TREND_DAYS.today), TOP),
    mostViewedSince('clip', dayBefore(now, TREND_DAYS.week), TOP),
    mostViewedEver('clip', TOP),
  ]);
  const gated = new Set<number>([...explore.items, ...clan.items].map((c) => c.id));
  const extra = [...new Set([...today, ...week, ...ever].map(([id]) => id))].filter((id) => !gated.has(id));
  const ok = await Promise.all(extra.map(async (id) => [id, await listable(id, v, insider).catch(() => false)] as const));
  for (const [id, yes] of ok) if (yes) gated.add(id);
  const ids = [...gated];
  if (!ids.length) return { today: [], week: [], all: [] };
  const rows = await db
    .select({
      id: clips.id,
      userId: clips.userId,
      clanId: clips.clanId,
      status: clips.status,
      title: clips.title,
      moments: clips.moments,
      createdAt: clips.createdAt,
      saveAt: clips.saveAt,
      code: clips.shareCode,
      videoKey: clips.videoKey,
      filename: clips.filename,
      postVia: clips.postVia,
      ticks: clipReplays.ticks,
      rsn: accounts.rsn,
    })
    .from(clips)
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    .leftJoin(clipReplays, eq(clipReplays.clipId, clips.id))
    // clan-scope: global -- clips already gated above for this viewer, by id.
    .where(and(inArray(clips.id, ids), isNull(clips.removedAt)));
  const [dayViews, weekViews, allViews] = await Promise.all([
    viewsSince('clip', ids, dayBefore(now, TREND_DAYS.today)),
    viewsSince('clip', ids, dayBefore(now, TREND_DAYS.week)),
    viewTotals('clip', ids),
  ]);
  const cands = rows
    // Kept on a profile (PR #1157's 'kept'), personal, still uploading: never a public list.
    .filter((r) => r.status === 'posted' || r.status === LIVE_CLIP_STATUS)
    .map((r) => {
      const kind = parseClipMoments(r.moments)[0]?.kind ?? null;
      const live = r.status === LIVE_CLIP_STATUS && !!r.code;
      return {
        id: r.id,
        title: live ? liveClipName(r) : clipName(r.title, r.moments, r.createdAt),
        rsn: r.rsn,
        path: r.code ? clipPath(r.code, r.rsn) : `/replay/${r.id}`,
        poster: `/api/clips/${r.id}/poster`,
        media: (r.videoKey || (r.filename && r.postVia !== 'render') ? 'video' : 'replay') as TrendClip['media'],
        seconds: r.ticks && r.ticks > 0 ? Math.round(r.ticks * 0.6) : null,
        badge: live && kind === 'manual' ? { label: 'Live', color: '#ee8075' } : clipBadge(kind),
        cat: clipCategory(kind),
        atMs: r.saveAt.getTime(),
        userId: r.userId,
        clanId: r.clanId,
        views: {
          today: dayViews.get(r.id) ?? 0,
          week: weekViews.get(r.id) ?? 0,
          all: allViews.get(r.id) ?? 0,
        },
      };
    });
  const out = {} as Record<TrendWindow, TrendClip[]>;
  for (const w of TREND_WINDOWS)
    out[w.id] = rankTrending(cands, w.id, now, TRENDING_SHOWN).map((c) => ({
      ...c,
      views: c.views.all,
    }));
  return out;
}
