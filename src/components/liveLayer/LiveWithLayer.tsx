'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import LiveBroadcastList from '@/components/broadcast/LiveBroadcastList';
import type { LiveHost } from '@/components/live/LiveHostBar';
import LivePlayer, { type LiveViews } from '@/components/live/LivePlayer';
import { pickChannel, type StreamChannel } from '@/lib/liveLayer/embed';
import { CATCH_UP_MIN_AGE_MS } from '@/lib/liveLayer/catchUp';
import { clock } from '@/lib/liveLayer/stats';
import { videoGameMs, videoLatencyMs } from '@/lib/liveLayer/sync';
import { LiveTapeStore } from '@/lib/liveLayer/tape';
import { silenceGameSound } from '@/lib/replay3d/audio/prefs';
import type { BroadcastEntry } from '@/lib/broadcast';
import type { StreamState } from '@/lib/liveStream';
import { delayLabel } from '@/lib/liveStreamRules';
import type { LiveWho } from '@/lib/liveViewerMeta';

import LiveCatchUpPanel, { LiveCatchUpCard } from './LiveCatchUp';
import { EmbedStage, PlatformSwitcher, SyncBar, YouTubeLinkField, useEmbedControl, type EmbedControl } from './LiveEmbed';
import LiveInspectPanel, { InspectCard, ItemButtons, useScreen, type InspectTarget } from './LiveInspect';
import { LiveLayerProvider, useLiveLayer } from './LiveLayerProvider';
import LiveStatsPanel, { LiveStatsOverlay } from './LiveStatsPanel';
import { useNpcCard } from './lookupCache';
import type { InstantReplayComponent } from './seams';
import type { LiveLayerSlots } from './slots';

/**
 * A stream's watch page with the Anvil layer (/live/<name>). Two shapes, one page:
 *
 *   their stream   the streamer is live on a channel they linked (Twitch, Kick, or a YouTube video they
 *                  named): their player is the stage, our layer sits around it (sync bar, gear row, rail
 *                  tabs). "Open 3D view" swaps the stage to our live 3D picture with their video as a
 *                  small tile that keeps its sound (canvas C1a, C1b).
 *   tick data      no channel live: today's 3D live page, with the layer as rail tabs and an optional
 *                  stats overlay on the picture.
 *
 * Off with the recording switch like the rest of the live page (the page 404s first).
 */
export default function LiveWithLayer({
  initial,
  signedIn,
  clipCount,
  host,
  who,
  channels,
  youtubeVideoId,
  InstantReplay,
  notes,
  boards = [],
  followName = null,
  views = null,
  below = null,
}: {
  initial: StreamState;
  signedIn: boolean;
  clipCount: number;
  host: LiveHost | null;
  who: LiveWho | null;
  channels: StreamChannel[];
  youtubeVideoId: string | null;
  /** The instant replay popover (seams.ts): Catch me up moments play in it on a page with their video. */
  InstantReplay?: InstantReplayComponent;
  /** Extra Catch me up lines (poll results). */
  notes?: readonly string[];
  /** Event boards this streamer is playing on that this viewer may see (lib/broadcast liveBroadcasts): the rail's Board tab. */
  boards?: readonly BroadcastEntry[];
  /** Reached by the streamer's name: the page moves to their next stream when this one ends (components/live/useNextStream). */
  followName?: string | null;
  /** Everyone who watched this stream so far and the most at once (lib/contentViews, replay_streams.peak_viewers). */
  views?: LiveViews | null;
  /** Under the player and the chat (clips, more from this streamer, related lives). */
  below?: React.ReactNode;
}) {
  const store = useMemo(() => new LiveTapeStore(), []);
  // Stable: the player attaches its tape once (a new function each render would detach it every render).
  const attach = useCallback((src: Parameters<LiveTapeStore['attach']>[0]) => store.attach(src), [store]);
  const startMs = initial.firstMs;
  const [replay, setReplay] = useState<{ from: number; to: number; title: string } | null>(null);
  const hasVideo = channels.some((c) => c.live && c.embedId);
  const openReplay = useCallback(
    (from: number, to: number, title: string) => {
      if (!InstantReplay || !hasVideo) return false;
      setReplay({ from, to, title });
      return true;
    },
    [InstantReplay, hasVideo],
  );
  return (
    <LayerShell store={store} initial={initial} startMs={startMs} channels={channels} openReplay={openReplay} notes={notes}>
      {(ctl, liveChannels) => {
        const video = !!ctl.channel?.embedId;
        const onStage = video && ctl.mode === 'video';
        const delay = delayLabel(Math.round(initial.delayMs / 1000));
        const slots: LiveLayerSlots = {
          attach,
          header: (
            <>
              <PlatformSwitcher ctl={ctl} channels={liveChannels} />
              {host?.role === 'owner' && <span className="ml-1.5 max-md:hidden"><YouTubeLinkField streamKey={initial.key} current={youtubeVideoId} /></span>}
            </>
          ),
          stage: (
            <>
              <EmbedStage ctl={ctl} />
              <SilenceGameSound on={onStage} />
              {replay && InstantReplay && <InstantReplay streamKey={initial.key} fromMs={replay.from} toMs={replay.to} title={replay.title} onClose={() => setReplay(null)} />}
              {!onStage && <LiveStatsOverlay />}
              {/* Over the scene, clear of the top-left corner: RuneLite stacks its info boxes and panels there. */}
              {!onStage && (
                <div className="pointer-events-auto absolute left-1/2 top-[18%] z-[13] -translate-x-1/2">
                  <LiveCatchUpCard />
                </div>
              )}
            </>
          ),
          underStage: video ? <EmbedStrip ctl={ctl} /> : undefined,
          hideControls: onStage,
          video,
          railTabs: [
            { id: 'stats', label: 'Stats', render: () => <LiveStatsPanel delayLabel={delay} /> },
            { id: 'inspect', label: 'Inspect', render: () => <LiveInspectPanel /> },
            { id: 'catchup', label: 'Catch me up', render: () => <LiveCatchUpPanel /> },
            // Their event boards, each opening its broadcast page (held to every team's delay there).
            ...(boards.length ? [{ id: 'board', label: 'Board', render: () => <LiveBroadcastList list={boards} compact /> }] : []),
          ],
          // With their video on the stage, Catch me up on join is the rail's first tab (the video keeps its size).
          railInitialTab: video ? (initial.edgeMs - initial.firstMs >= CATCH_UP_MIN_AGE_MS ? 'catchup' : 'stats') : undefined,
        };
        return <LivePlayer initial={initial} signedIn={signedIn} clipCount={clipCount} host={host} who={who} layer={slots} followName={followName} views={views} boards={boards} below={below} />;
      }}
    </LayerShell>
  );
}

/**
 * Their video on the stage: the 3D game sound stops under it (only their video is heard). Back to the 3D
 * view, or leaving the page, gives the viewer's own sound setting back as it was (never stored).
 */
function SilenceGameSound({ on }: { on: boolean }) {
  useEffect(() => {
    silenceGameSound(on);
    return () => silenceGameSound(false);
  }, [on]);
  return null;
}

/** The provider and the embed control, with the video clock the layer reads (never ahead of the video). */
function LayerShell({
  store,
  initial,
  startMs,
  channels,
  openReplay,
  notes,
  children,
}: {
  store: LiveTapeStore;
  initial: StreamState;
  startMs: number;
  channels: StreamChannel[];
  openReplay?: (fromMs: number, toMs: number, title: string) => boolean;
  notes?: readonly string[];
  children: (ctl: EmbedControl, channels: StreamChannel[]) => React.ReactNode;
}) {
  // A jump to a moment shows the 3D picture (the embed page's stage swaps); the control sets how.
  const showPictureRef = useRef<(() => void) | null>(null);
  const onShowPicture = useCallback(() => showPictureRef.current?.(), []);
  return (
    <LiveLayerProvider streamKey={initial.key} rsn={initial.rsn} startMs={startMs} store={store} initialChannels={channels} onShowPicture={onShowPicture} openReplay={openReplay} notes={notes}>
      <WithControl rsn={initial.rsn} channels={channels} showPictureRef={showPictureRef}>
        {children}
      </WithControl>
    </LiveLayerProvider>
  );
}

function WithControl({
  rsn,
  channels,
  showPictureRef,
  children,
}: {
  rsn: string;
  channels: StreamChannel[];
  showPictureRef: React.RefObject<(() => void) | null>;
  children: (ctl: EmbedControl, channels: StreamChannel[]) => React.ReactNode;
}) {
  const layer = useLiveLayer();
  // The channels as the layer last read them (every minute), else as the page was served.
  const live = layer?.meta?.channels?.length ? layer.meta.channels : channels;
  const ctl = useEmbedControl(rsn, live, pickChannel(live));
  const c = ctl.channel;
  // The layer's playhead never passes the video's: the video's game time, from its latency now.
  const latency = c?.embedId ? videoLatencyMs({ platform: c.platform, readingMs: ctl.readingMs, auto: ctl.auto, nudgeMs: ctl.nudge }) : null;
  const setVideoClock = layer?.setVideoClock;
  const onStage = ctl.mode === 'video';
  useEffect(() => {
    setVideoClock?.(latency == null ? null : () => videoGameMs(Date.now(), latency), onStage);
  }, [setVideoClock, latency, onStage]);
  const setMode = ctl.setMode;
  useEffect(() => {
    showPictureRef.current = () => setMode('3d');
  }, [showPictureRef, setMode]);
  return <>{children(ctl, live)}</>;
}

/** Under their video: the sync bar, the gear row, the fight, and the swap to the 3D view (canvas C1a). */
function EmbedStrip({ ctl }: { ctl: EmbedControl }) {
  const layer = useLiveLayer();
  const screen = useScreen();
  const [target, setTarget] = useState<{ t: InspectTarget; k: string } | null>(null);
  const fightId = layer?.running?.npcId ?? null;
  const npc = useNpcCard(fightId != null && fightId >= 0 ? fightId : null);
  if (!layer) return null;
  const running = layer.running;
  const timer = running && layer.tick.headMs != null ? layer.tick.headMs - running.startMs : null;
  const pb = layer.stats?.focus && running && layer.stats.focus.npcId === running.npcId ? layer.stats.focus.pbMs : null;
  return (
    <div className="relative z-20 shrink-0 border-t border-card-border bg-brown-dark" data-testid="live-embed-strip">
      <SyncBar ctl={ctl} />
      <div className="flex items-stretch gap-3 px-3 py-2.5">
        <div className="flex shrink-0 flex-col justify-center gap-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-text-muted">Gear, click to inspect</p>
          {screen.worn.length ? (
            <ItemButtons
              size={40}
              list={screen.worn.slice(0, 8)}
              picked={target?.k}
              onPick={(it) => {
                const k = `${it.slot}:${screen.worn.indexOf(it)}:${it.id}`;
                setTarget((cur) => (cur?.k === k ? null : { t: { kind: 'item', id: it.id, qty: it.qty, slot: it.slot, owner: 'streamer' }, k }));
              }}
            />
          ) : (
            <p className="text-xs text-text-muted">Their gear shows once the game data catches up.</p>
          )}
        </div>
        {target ? (
          <InspectCard target={target.t} onClose={() => setTarget(null)} streamer={layer.rsn} className="!w-auto min-w-0 flex-1 !shadow-none" />
        ) : (
          <button
            type="button"
            disabled={!running}
            onClick={() => running && setTarget({ t: { kind: 'npc', id: running.npcId, hp: running.hp }, k: `npc:${running.key}` })}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg border border-card-border bg-card-bg px-3 py-2 text-left enabled:hover:border-gold/50"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- our own wiki image cache */}
            {npc?.icon && <img src={npc.icon} alt="" className="h-12 w-12 shrink-0 object-contain" />}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-semibold">
                {running ? (npc?.name ?? 'Fighting') : 'Not in a fight'}
                {running && <span className="ml-1.5 font-normal text-text-muted">click for weaknesses</span>}
              </span>
              {running?.hp != null && (
                <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-white/[0.08]">
                  <span className="block h-full rounded-full bg-accent-red" style={{ width: `${Math.round(running.hp * 100)}%` }} />
                </span>
              )}
              <span className="mt-1 block truncate text-[11.5px] tabular-nums text-text-muted">
                {timer != null ? `Kill timer ${clock(timer)}${pb != null ? `, PB ${clock(pb)}` : ''}` : layer.stats?.kills ? `${layer.stats.kills} kills this stream` : 'Kills, splits and loot fill the Stats tab'}
              </span>
            </span>
          </button>
        )}
        <div className="flex shrink-0 flex-col justify-center gap-2">
          {ctl.mode === 'video' ? (
            <button type="button" onClick={() => ctl.setMode('3d')} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-gold px-3.5 text-[13px] font-semibold text-brown-dark hover:bg-gold-light" data-testid="live-open-3d">
              <svg viewBox="0 0 24 24" width={15} height={15} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 2l9 5v10l-9 5-9-5V7z" />
                <path d="M12 22V12" />
                <path d="M21 7l-9 5-9-5" />
              </svg>
              Open 3D view
            </button>
          ) : (
            <button type="button" onClick={() => ctl.setMode('video')} className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-card-border px-3.5 text-[13px] text-foreground/85 hover:border-gold hover:text-gold" data-testid="live-video-on-stage">
              Video on stage
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
