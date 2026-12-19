import type { Metadata } from 'next';

import RecordingComingSoon from '@/components/RecordingComingSoon';
import WatchBrowse, { type BrowseEnded, type BrowseLiveCard } from '@/components/watch/WatchBrowse';
import { verifyUser } from '@/lib/auth';
import { liveBroadcasts, type BroadcastEntry } from '@/lib/broadcast';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { competitionStandingsReadableBy } from '@/lib/competitionTeamsDb';
import { watchingShort } from '@/lib/contentViewRules';
import { viewTotals } from '@/lib/contentViews';
import { canSeeEvent } from '@/lib/eventAccess';
import { followViews } from '@/lib/followViews';
import type { FollowState } from '@/lib/liveFollow';
import { delayLabel } from '@/lib/liveStreamRules';
import { liveCardExtras, recentlyEnded, type EndedStream, type LiveCardExtras } from '@/lib/liveViewerMeta';
import { livePath } from '@/lib/liveViewerRules';
import { clansOfPerson } from '@/lib/myClans';
import { platformLiveNow } from '@/lib/platformLiveNow';
import { recordingOn } from '@/lib/recordingSwitch';
import { liveNowList, type LiveNowRow } from '@/lib/replayHome';
import { sessionLength } from '@/lib/replaySessionRules';
import type { PlatformLiveCard } from '@/lib/spectateRules';
import { trendingClips, type TrendClip } from '@/lib/watchBrowse';
import { activityCategory, readBrowseShow, streamTitle, type TrendWindow } from '@/lib/watchBrowseRules';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Watch on Anvil',
  description: 'Players, streamers and clans live now, their trending clips and recent replays: the game drawn live from the Anvil plugin, beside their own video when they stream.',
};

/**
 * Watch, the Browse tab: other people's live streams, clips and replays. One Live now list, the Anvil
 * plugin's own live view and people live on their linked Twitch, Kick or YouTube channel together (a
 * person on both is one card, "Also live on their channel"). Each list is what this viewer may see listed:
 * streams by lib/replayHome liveNowList (public ones, their own clans' clan-only ones, never a link-only
 * stream or a hidden streamer's), ended streams by lib/liveViewerMeta recentlyEnded, clips by
 * lib/watchBrowse, event boards by lib/broadcast. Each card opens its own page, which checks again.
 * Your studio (/replays) is the other tab.
 */
export default async function WatchBrowsePage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const initialShow = readBrowseShow((await searchParams).show);
  const session = await verifyUser().catch(() => null);
  const userId = session?.userId ?? null;
  // The recording module is off for this viewer (lib/recordingSwitch): coming soon, nothing listed.
  if (!(await recordingOn(userId))) return <RecordingComingSoon title="Watch" />;
  // Server component: the clock is read once per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  let rows: LiveNowRow[] = [];
  let extras: LiveCardExtras = { avatars: new Map(), followed: new Set() };
  let ended: EndedStream[] = [];
  let broadcasts: BroadcastEntry[] = [];
  let streaming: PlatformLiveCard[] = [];
  let trending: Record<TrendWindow, TrendClip[]> = {
    today: [],
    week: [],
    all: [],
  };
  let clanIds: number[] = [];
  let follows = new Map<number, FollowState>();
  let replayViews = new Map<number, number>();
  try {
    const viewer = { playerId: session?.playerId ?? null, userId };
    clanIds = userId != null ? (await clansOfPerson(viewer.playerId, userId).catch(() => [])).map((c) => c.id) : [];
    rows = await liveNowList(userId, viewerIsClanInsider, now);
    [extras, ended, broadcasts, streaming, trending] = await Promise.all([
      liveCardExtras(rows, userId),
      recentlyEnded(userId, viewerIsClanInsider, now, 8),
      // Events with these streamers on them (lib/broadcast): their broadcast pages, for whoever may see each.
      liveBroadcasts(
        rows,
        {
          event: (eventId) => canSeeEvent({ eventId, playerId: viewer.playerId }),
          weekly: (c) => competitionStandingsReadableBy(c, viewer),
        },
        now,
      ).catch(() => []),
      platformLiveNow(now),
      trendingClips({ userId, playerId: viewer.playerId, clanIds }, viewerIsClanInsider, now).catch((e: unknown) => {
        console.error('[watch] trending', e);
        return { today: [], week: [], all: [] };
      }),
    ]);
    [follows, replayViews] = await Promise.all([
      followViews(userId, [...rows.map((r) => r.userId), ...streaming.map((s) => s.userId), ...ended.map((e) => e.userId)]),
      viewTotals(
        'recording',
        ended.map((e) => e.replaySessionId).filter((n): n is number => n != null),
      ),
    ]);
  } catch (e) {
    console.error('[live-now] list', e);
  }
  const channelOf = new Map(streaming.map((s) => [s.userId, s]));
  const followOf = (id: number) => (userId == null || id === userId ? null : (follows.get(id) ?? null));
  const anvilCards: BrowseLiveCard[] = rows.map((r) => {
    const ch = channelOf.get(r.userId);
    return {
      id: `s:${r.key}`,
      key: r.key,
      path: livePath(r),
      rsn: r.rsn,
      userId: r.userId,
      title: streamTitle(r.title, r.rsn),
      clan: r.clan?.name ?? null,
      clanOnly: r.visibility === 'clan',
      activity: r.activity,
      cat: activityCategory(r.activity),
      paused: r.paused,
      delay: delayLabel(Math.round(r.delayMs / 1000)),
      liveFor: sessionLength(Math.max(0, now - r.startedAtMs)),
      startedAtMs: r.startedAtMs,
      viewers: r.viewers,
      watching: watchingShort(r.viewers),
      avatar: extras.avatars.get(r.accountId) ?? null,
      following: extras.followed.has(r.userId),
      channel: ch ? ch.platforms.map((p) => p.label).join(' and ') : null,
      follow: followOf(r.userId),
    };
  });
  // Live on their own channel only (no Anvil stream running): a card too, opening their stream page.
  const onAnvil = new Set(rows.map((r) => r.userId));
  const channelCards: BrowseLiveCard[] = streaming
    .filter((s) => !onAnvil.has(s.userId))
    .map((s) => ({
      id: `c:${s.userId}`,
      key: null,
      path: s.path,
      rsn: s.rsn,
      userId: s.userId,
      title: `${s.rsn} live on ${s.platforms.map((p) => p.label).join(' and ')}`,
      clan: null,
      clanOnly: false,
      activity: null,
      cat: null,
      paused: false,
      delay: null,
      liveFor: null,
      startedAtMs: 0,
      viewers: 0,
      watching: null,
      avatar: null,
      following: extras.followed.has(s.userId) || (follows.get(s.userId)?.following ?? false),
      channel: s.platforms.map((p) => p.label).join(' and '),
      // Followed by name only where they have a stream this viewer may watch: not known here, so no button.
      follow: null,
    }));
  const endedCards: BrowseEnded[] = ended.map((e) => ({
    id: e.key,
    path: e.replay ?? e.path,
    streamPath: e.path,
    rsn: e.rsn,
    userId: e.userId,
    avatar: e.avatar,
    title: e.title?.trim() || `${e.rsn}’s stream`,
    ago: `ended ${sessionLength(Math.max(0, now - e.endedAtMs))} ago`,
    length: sessionLength(Math.max(0, e.endedAtMs - e.startedAtMs)),
    endedAtMs: e.endedAtMs,
    clips: e.clips.map((c) => ({ path: c.path, title: c.title })),
    replay: e.replay != null,
    views: e.replaySessionId != null ? (replayViews.get(e.replaySessionId) ?? 0) : null,
    following: extras.followed.has(e.userId),
    follow: followOf(e.userId),
  }));

  return (
    <WatchBrowse
      live={[...anvilCards, ...channelCards]}
      ended={endedCards}
      trending={trending}
      boards={broadcasts}
      initialShow={initialShow}
      signedIn={userId != null}
      clanIds={clanIds}
      followedIds={[...extras.followed]}
      viewerId={userId}
    />
  );
}
