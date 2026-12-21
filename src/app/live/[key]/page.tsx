import type { Metadata } from 'next';

import ClanLink from '@/components/ClanLink';
import type { LiveHost } from '@/components/live/LiveHostBar';
import LiveOffline from '@/components/live/LiveOffline';
import InstantReplayPopover from '@/components/live/InstantReplayPopover';
import LivePlayer, { type LiveViews } from '@/components/live/LivePlayer';
import ViewCounter from '@/components/ViewCounter';
import LiveWithLayer from '@/components/liveLayer/LiveWithLayer';
import WatchLiveMore, { type MoreClip, type MoreEarlier, type MoreLive } from '@/components/watch/WatchLiveMore';
import type { BroadcastEntry } from '@/lib/broadcast';
import type { StreamChannel } from '@/lib/liveLayer/embed';
import type { StreamState } from '@/lib/liveStream';
import { isStreamKey } from '@/lib/liveStreamRules';
import type { EndedStream, LiveWho } from '@/lib/liveViewerMeta';
import { followNameOf, isNameRef } from '@/lib/liveViewerRules';
import { requireRecording } from '@/lib/recordingSwitch';
import { livePath } from '@/lib/liveViewerRules';
import { sessionLength } from '@/lib/replaySessionRules';
import { streamTitle } from '@/lib/watchBrowseRules';

type Params = { params: Promise<{ key: string }>; searchParams?: Promise<{ embed?: string }> };

export const dynamic = 'force-dynamic';
/** The link card: the stream's title and streamer only for a stream anyone may watch (signed out, by this address). */
export async function generateMetadata({ params }: Params): Promise<Metadata> {
  await requireRecording();
  const key = (await params).key;
  let title = 'Live on Anvil';
  if (isStreamKey(key) || isNameRef(key)) {
    try {
      const { mayWatch, streamByKey, streamByName } = await import('@/lib/liveStream');
      const stream = (isStreamKey(key) ? await streamByKey(key) : null) ?? (isNameRef(key) ? await streamByName(key) : null);
      if (stream?.title && (await mayWatch(stream, null, async () => false))) title = `${stream.title}, ${stream.rsn} live on Anvil`;
    } catch {
      // No database (or it failed): the plain title.
    }
  }
  // The layout's card picture, kept (a page's openGraph replaces the layout's whole).
  const image = '/api/og/site';
  return {
    title,
    robots: { index: false },
    openGraph: { title, images: [{ url: image, width: 1200, height: 630 }] },
    twitter: { card: 'summary_large_image', title, images: [image] },
  };
}

/**
 * A live stream (lib/liveStream): the streamer's game rebuilt from their plugin's scene data, their
 * delay behind. `key` is the stream's key, or for a public stream the streamer's name (/live/iron-tavi). Who may watch is the stream's visibility (public, their clan, anyone with the link);
 * anyone else, a wrong key and a stream that never was all see the same page.
 */
export default async function LivePage({ params, searchParams }: Params) {
  // Off for this viewer (lib/recordingSwitch): a 404, like a page that isn't there.
  await requireRecording();
  const key = (await params).key;
  // Framed in an event's broadcast page (components/broadcast): the picture alone.
  const embed = (await searchParams)?.embed === '1';
  let state: StreamState | null = null;
  let signedIn = false;
  let clipCount = 0;
  let host: LiveHost | null = null;
  let who: LiveWho | null = null;
  let offline: { ref: { name: string }; last: EndedStream | null; who: LiveWho | null } | null = null;
  // The streamer's own video channels, live now (lib/liveLayer/channels): their player beside the Anvil layer.
  let channels: StreamChannel[] = [];
  let youtubeVideoId: string | null = null;
  // Finished chat polls (lib/livePolls pollResults), as Catch me up lines; only ones the delayed picture has reached.
  let notes: string[] = [];
  // The event boards this streamer is on that this viewer may see (lib/broadcast): the rail's Board tab.
  let boards: BroadcastEntry[] = [];
  // Its view count (lib/contentViews): a ticket for this viewer's browser, and the stream's totals so far.
  let viewTicket: string | null = null;
  let views: LiveViews | null = null;
  // Under the player: clips cut from this stream, the streamer's earlier streams, and other streams on now.
  let more: { clips: MoreClip[]; earlier: MoreEarlier[]; related: MoreLive[]; rsn: string } | null = null;
  if (isStreamKey(key) || isNameRef(key)) {
    try {
      const [{ verifyUser }, { viewerIsClanInsider }, { mayWatch, streamByKey, streamByName, streamState }] = await Promise.all([import('@/lib/auth'), import('@/lib/clanInsider'), import('@/lib/liveStream')]);
      // The key first (a 22-character key that is also a name is still the key); a name finds only a public stream.
      const stream = (isStreamKey(key) ? await streamByKey(key) : null) ?? (isNameRef(key) ? await streamByName(key) : null);
      const viewer = await verifyUser().catch(() => null);
      const userId = viewer?.userId ?? null;
      signedIn = userId != null;
      if (stream && (await mayWatch(stream, userId, viewerIsClanInsider))) {
        state = await streamState(stream, { viewer: null, own: userId === stream.userId });
        clipCount = await (await import('@/lib/liveClips')).clipsFromStream(stream.id).catch(() => 0);
        // The streamer or one of their mods: the host bar (read here; its route checks again).
        const hv = await (await import('@/lib/liveHost')).hostView(stream, userId).catch(() => null);
        host = hv ? { ...hv, publicReplay: state.keep?.on ?? stream.publicReplay, keepStop: state.keep?.stop ?? null, title: stream.title ?? null } : null;
        // The streamer alone: the plugins on their screen not shown here yet (never to viewers or mods).
        if (host && hv?.role === 'owner' && userId === stream.userId) host.notDrawn = (await import('@/lib/replay3d/overlays/overlayMap')).pluginsNotDrawn(stream.overlaysMissing ?? []);
        who = await (await import('@/lib/liveViewerMeta')).liveWho(stream, userId, viewerIsClanInsider).catch(() => null);
        if (!state.over) channels = await (await import('@/lib/liveLayer/channels')).streamChannels(stream);
        youtubeVideoId = stream.youtubeVideoId ?? null;
        if (!embed) {
          const cv = await import('@/lib/contentViews');
          views = { total: await cv.viewTotal('live', stream.id).catch(() => 0), peak: stream.peakViewers };
          // The streamer watching their own stream is not a view.
          if (userId !== stream.userId) viewTicket = cv.viewTicket('live', stream.id, stream.userId);
        }
        if (!embed && !state.over) {
          const [{ liveBroadcasts }, { canSeeEvent }, { competitionStandingsReadableBy }] = await Promise.all([import('@/lib/broadcast'), import('@/lib/eventAccess'), import('@/lib/competitionTeamsDb')]);
          const reader = { playerId: viewer?.playerId ?? null, userId };
          boards = await liveBroadcasts([{ accountId: stream.accountId }], { event: (eventId) => canSeeEvent({ eventId, playerId: reader.playerId }), weekly: (c) => competitionStandingsReadableBy(c, reader) }, Date.now(), 3).catch(() => []);
        }
        if (!embed) {
          more = await moreAround(stream, userId, viewerIsClanInsider).catch(() => null);
        }
        if (!embed) {
          const shownTo = Date.now() - (stream.delayMs ?? 0);
          notes = (await (await import('@/lib/livePolls')).pollResults(stream.id).catch(() => []))
            .filter((r) => r.at <= shownTo)
            .slice(-5)
            .map((r) => r.line.replace(/^Anvil poll: /, `Anvil poll, ${r.question}: `));
        }
      } else if (!stream && isNameRef(key)) {
        // Not live now: the streamer's own page, when this viewer may watch one of their streams.
        const [{ watchableStreamerByName }, meta] = await Promise.all([import('@/lib/liveFollow'), import('@/lib/liveViewerMeta')]);
        const ref = await watchableStreamerByName(key, userId, viewerIsClanInsider);
        if (ref) {
          const last = await meta.lastStreamOf(ref.userId, userId, viewerIsClanInsider);
          const whoOf = await meta.liveWho({ userId: ref.userId, accountId: ref.accountId, clanId: null, rsn: ref.rsn }, userId, viewerIsClanInsider);
          offline = { ref: { name: key }, last, who: { ...whoOf, clan: last?.clan ?? null } };
        }
      }
    } catch (e) {
      console.error('[live] page', e);
    }
  }
  // Reached by the streamer's name: the page follows them to their next stream (never a link-only key).
  const followName = followNameOf(key, isStreamKey(key));
  if (!state && offline?.who) return <LiveOffline name={offline.ref.name} who={offline.who} last={offline.last} signedIn={signedIn} />;
  if (!state) {
    return (
      <main className="mx-auto max-w-md px-4 py-20 text-center">
        <h1 className="text-lg font-semibold">This stream isn&rsquo;t there</h1>
        <p className="mt-2 text-sm text-text-muted">It may have ended a while ago, or it is for the streamer&rsquo;s clan only. Sign in if you&rsquo;re in their clan.</p>
        <ClanLink href="/" className="mt-6 inline-block text-sm text-gold hover:underline">
          Home
        </ClanLink>
      </main>
    );
  }
  // Framed in a broadcast: the picture alone, no layer, header, rail or voice.
  // Keyed by the stream: the streamer's next stream (useNextStream re-renders this page) starts from nothing.
  if (embed) return <LivePlayer key={state.key} initial={state} signedIn={signedIn} clipCount={clipCount} host={host} who={who} embed followName={followName} />;
  return (
    <>
      <ViewCounter ticket={viewTicket} />
      <LiveWithLayer key={state.key} followName={followName} initial={state} signedIn={signedIn} clipCount={clipCount} host={host} who={who} channels={channels} youtubeVideoId={youtubeVideoId} InstantReplay={InstantReplayPopover} notes={notes} boards={boards} views={views} below={more ? <WatchLiveMore {...more} /> : null} />
    </>
  );
}

/** What sits under the player (nothing here is live): each read is gated like its own page, and a failure leaves the section out. */
async function moreAround(
  stream: { id: number; userId: number; key: string; rsn: string },
  userId: number | null,
  insider: (clanId: number) => Promise<boolean>,
): Promise<{ clips: MoreClip[]; earlier: MoreEarlier[]; related: MoreLive[]; rsn: string }> {
  const now = Date.now();
  const [{ streamClips, recentlyEnded, liveCardExtras }, { liveNowList }, { viewTotals }] = await Promise.all([import('@/lib/liveViewerMeta'), import('@/lib/replayHome'), import('@/lib/contentViews')]);
  const [clips, ended, rows] = await Promise.all([
    streamClips(stream.id, { userId, insider }, 8).catch(() => []),
    recentlyEnded(userId, insider, now, 12).catch(() => []),
    liveNowList(userId, insider, now, 24).catch(() => []),
  ]);
  const mine = ended.filter((e) => e.userId === stream.userId && e.key !== stream.key).slice(0, 4);
  const others = rows.filter((r) => r.key !== stream.key && r.userId !== stream.userId).sort((a, b) => b.viewers - a.viewers).slice(0, 4);
  const [extras, views] = await Promise.all([
    liveCardExtras(others, userId).catch(() => ({ avatars: new Map<number, string>(), followed: new Set<number>() })),
    viewTotals('recording', mine.map((e) => e.replaySessionId).filter((n): n is number => n != null)).catch(() => new Map<number, number>()),
  ]);
  return {
    rsn: stream.rsn,
    clips,
    earlier: mine.map((e) => ({
      path: e.replay ?? e.path,
      title: streamTitle(e.title, e.rsn),
      replay: !!e.replay,
      ago: `ended ${sessionLength(Math.max(0, now - e.endedAtMs))} ago`,
      views: e.replaySessionId != null ? (views.get(e.replaySessionId) ?? 0) : 0,
    })),
    related: others.map((r) => ({
      path: livePath(r),
      rsn: r.rsn,
      title: streamTitle(r.title, r.rsn),
      avatar: extras.avatars.get(r.accountId) ?? null,
      userId: r.userId,
      watching: r.viewers,
      activity: r.activity,
      clan: r.clan?.name ?? null,
    })),
  };
}
