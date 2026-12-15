import type { Metadata } from 'next';

import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import RecordingComingSoon from '@/components/RecordingComingSoon';
import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { delayLabel } from '@/lib/liveStreamRules';
import { livePath } from '@/lib/liveViewerRules';
import { recordingOn } from '@/lib/recordingSwitch';
import LiveBroadcastList from '@/components/broadcast/LiveBroadcastList';
import { liveBroadcasts, type BroadcastEntry } from '@/lib/broadcast';
import { canSeeEvent } from '@/lib/eventAccess';
import { competitionStandingsReadableBy } from '@/lib/competitionTeamsDb';
import LiveDirectory, { type EndedCard, type LiveCard, type LiveShow } from '@/components/live/LiveDirectory';
import PlatformLiveList from '@/components/spectate/PlatformLiveList';
import StreamerPointer from '@/components/spectate/StreamerPointer';
import { platformLiveNow } from '@/lib/platformLiveNow';
import type { PlatformLiveCard } from '@/lib/spectateRules';
import { liveCardExtras, recentlyEnded, type EndedStream, type LiveCardExtras } from '@/lib/liveViewerMeta';
import { liveNowList, type LiveNowRow } from '@/lib/replayHome';
import { sessionLength } from '@/lib/replaySessionRules';
import { watchingLabel } from '@/lib/replayHomeRules';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Live now on Anvil',
  description: 'Players streaming on Twitch and Kick, and players to spectate: their game drawn live from the Anvil plugin.',
};

/**
 * Live now, in two lists: people streaming on Twitch or Kick (lib/platformLiveNow; each opens
 * their stream page), and Spectate, the Anvil plugin's own live view of players who don't stream.
 * Spectate lists the streams running that this viewer may see listed (lib/replayHome liveNowList):
 * public ones, and their own clans' clan-only ones. Link-only streams are never listed, nor a hidden
 * streamer's. Each opens its watch page (/live/<key>), where the delay is applied again.
 */
export default async function LiveNowPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const show = (await searchParams).show;
  const initialShow: LiveShow = show === 'following' || show === 'clan' ? show : 'everyone';
  const session = await verifyUser().catch(() => null);
  const userId = session?.userId ?? null;
  // The recording module is off for this viewer (lib/recordingSwitch): coming soon, nothing listed.
  if (!(await recordingOn(userId))) return <RecordingComingSoon title="Live now" />;
  // Server component: the clock is read once per request.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  let rows: LiveNowRow[] = [];
  let extras: LiveCardExtras = { avatars: new Map(), followed: new Set() };
  let ended: EndedStream[] = [];
  let broadcasts: BroadcastEntry[] = [];
  let streaming: PlatformLiveCard[] = [];
  try {
    rows = await liveNowList(userId, viewerIsClanInsider, now);
    const viewer = { playerId: session?.playerId ?? null, userId };
    [extras, ended, broadcasts, streaming] = await Promise.all([
      liveCardExtras(rows, userId),
      recentlyEnded(userId, viewerIsClanInsider, now, 6),
      // Events with these streamers on them (lib/broadcast): their broadcast pages, for whoever may see each.
      liveBroadcasts(rows, { event: (eventId) => canSeeEvent({ eventId, playerId: viewer.playerId }), weekly: (c) => competitionStandingsReadableBy(c, viewer) }, now).catch(() => []),
      platformLiveNow(now),
    ]);
  } catch (e) {
    console.error('[live-now] list', e);
  }
  const cards: LiveCard[] = rows.map((r) => ({
    key: r.key,
    path: livePath(r),
    rsn: r.rsn,
    clan: r.clan?.name ?? null,
    clanOnly: r.visibility === 'clan',
    activity: r.activity,
    paused: r.paused,
    delay: delayLabel(Math.round(r.delayMs / 1000)),
    liveFor: sessionLength(Math.max(0, now - r.startedAtMs)),
    watching: watchingLabel(r.viewers),
    avatar: extras.avatars.get(r.accountId) ?? null,
    following: extras.followed.has(r.userId),
    title: r.title,
  }));
  const endedCards: EndedCard[] = ended.map((e) => ({
    path: e.path,
    rsn: e.rsn,
    avatar: e.avatar,
    when: `Ended ${sessionLength(Math.max(0, now - e.endedAtMs))} ago, streamed for ${sessionLength(Math.max(0, e.endedAtMs - e.startedAtMs))}`,
    clips: e.clips.map((c) => ({ path: c.path, title: c.title })),
    replay: e.replay,
    title: e.title ?? null,
  }));

  return (
    <div className="mx-auto w-full max-w-6xl" data-testid="live-now">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <h1 className="flex items-center gap-2.5 text-3xl font-bold tracking-tight">
          <span className="h-7 w-1 rounded-full bg-gold" />
          Live now
        </h1>
        <BetaTag />
        {rows.length > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded bg-accent-red/15 px-2 py-0.5 text-xs font-semibold text-[#ee8075]">
            <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-red" />
            {rows.length} to spectate
          </span>
        )}
        {userId != null && (
          <ClanLink href="/replays" className="ml-auto inline-flex min-h-9 items-center rounded-lg border border-card-border bg-card-bg px-3 py-1.5 text-[13px] hover:border-gold/40 hover:text-gold-light">
            Your replays
          </ClanLink>
        )}
      </div>
      <p className="mb-6 max-w-[70ch] text-sm text-text-muted">
        Streamers on Twitch and Kick, with their game beside their video. And Spectate: the game only, drawn live from the Anvil plugin for players
        who don&rsquo;t stream, with no camera and no voice.
      </p>
      <LiveBroadcastList list={broadcasts} />
      <PlatformLiveList cards={streaming} />
      <section aria-labelledby="live-spectate-title" data-testid="live-spectate-list">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <h2 id="live-spectate-title" className="flex items-center gap-2 text-lg font-semibold">
            <span className="h-5 w-1 rounded-full bg-gold" />
            Spectate
          </h2>
          <BetaTag />
        </div>
        <p className="mb-4 max-w-[70ch] text-[13px] text-text-muted">
          Clan raids, friends and event players, each behind the delay they picked. Public ones show to everyone; a clan&rsquo;s own show to the people in that clan.
        </p>
        <LiveDirectory cards={cards} ended={endedCards} initialShow={initialShow} signedIn={userId != null} />
        <StreamerPointer className="mt-6 max-w-xl" />
      </section>
    </div>
  );
}
