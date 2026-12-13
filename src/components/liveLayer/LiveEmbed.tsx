'use client';

import { useEffect, useRef, useState } from 'react';

import Input from '@/components/Input';
import { clanFetch } from '@/lib/clanFetch';
import { embedUrlFor, twitchParents, type StreamChannel } from '@/lib/liveLayer/embed';
import { EMBED_COLOURS, EMBED_LABELS, NUDGE_STEP_MS, PLATFORM_SYNC, nudgeLabel, readNudge, syncReading, videoGameMs, videoLatencyMs, writeNudge, type EmbedPlatform } from '@/lib/liveLayer/sync';

import { useLiveLayer } from './LiveLayerProvider';

/**
 * The streamer's own video, embedded (canvas C1a, C1b). Their player, their controls: nothing of ours
 * is drawn over it, and our controls sit outside its frame. `tile`: the 3D view is on the stage and the
 * video is a small tile in its corner that keeps playing with sound (the same frame, only moved by CSS,
 * so it never reloads).
 */

interface TwitchPlayer {
  getPlaybackStats?: () => { hlsLatencyBroadcaster?: number } | undefined;
  destroy?: () => void;
}
type TwitchCtor = new (el: HTMLElement | string, opts: Record<string, unknown>) => TwitchPlayer;

let twitchScript: Promise<TwitchCtor | null> | null = null;
/** Twitch's embed script (player.twitch.tv), once per page; null when it can't load. */
function loadTwitch(): Promise<TwitchCtor | null> {
  const w = window as unknown as { Twitch?: { Player?: TwitchCtor } };
  if (w.Twitch?.Player) return Promise.resolve(w.Twitch.Player);
  twitchScript ??= new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://player.twitch.tv/js/embed/v1.js';
    s.async = true;
    const t = setTimeout(() => resolve(null), 8_000);
    s.onload = () => {
      clearTimeout(t);
      resolve(w.Twitch?.Player ?? null);
    };
    s.onerror = () => {
      clearTimeout(t);
      twitchScript = null;
      resolve(null);
    };
    document.head.appendChild(s);
  });
  return twitchScript;
}

/** The hosts Twitch's parent= names: the page's own. */
const parentsHere = (): string[] => twitchParents([typeof location === 'undefined' ? null : location.hostname]);

const noLatency = () => {};

/**
 * One platform's player for a channel from streamChannels (lib/liveLayer/channels): Twitch through its
 * embed script (reports the latency reading, ms, while it has one), Kick and YouTube as frames. Fills
 * its box; give it a `key` of platform and id so a switch remounts it. Reusable (group view tiles).
 */
export function EmbedPlayer({ channel, onLatency = noLatency }: { channel: StreamChannel; onLatency?: (ms: number | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const twitch = channel.platform === 'twitch';
  useEffect(() => {
    onLatency(null);
    if (!twitch || !channel.embedId || !box.current) return;
    let stop = false;
    let player: TwitchPlayer | null = null;
    let poll: ReturnType<typeof setInterval> | undefined;
    const el = box.current;
    void loadTwitch().then((Ctor) => {
      if (stop) return;
      if (!Ctor) {
        setFallback(true);
        return;
      }
      el.replaceChildren();
      try {
        player = new Ctor(el, { channel: channel.embedId, parent: parentsHere(), width: '100%', height: '100%', autoplay: true, muted: false });
      } catch {
        setFallback(true);
        return;
      }
      poll = setInterval(() => {
        const s = player?.getPlaybackStats?.();
        const sec = s?.hlsLatencyBroadcaster;
        onLatency(typeof sec === 'number' && Number.isFinite(sec) && sec > 0 && sec < 600 ? Math.round(sec * 1000) : null);
      }, 2_000);
    });
    return () => {
      stop = true;
      if (poll) clearInterval(poll);
      el.replaceChildren();
    };
  }, [twitch, channel.embedId, onLatency]);
  if (twitch && !fallback) return <div ref={box} className="h-full w-full [&>iframe]:h-full [&>iframe]:w-full" data-testid="live-embed-twitch" />;
  const src = embedUrlFor(channel, parentsHere());
  if (!src) return null;
  return (
    <iframe
      src={src}
      title={`${EMBED_LABELS[channel.platform]} player`}
      className="h-full w-full border-0"
      allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
      data-testid={`live-embed-${channel.platform}`}
    />
  );
}

/** The channel picked and the sync state, shared by the stage, the switcher and the sync bar. */
export interface EmbedControl {
  channel: StreamChannel | null;
  pick: (p: EmbedPlatform) => void;
  mode: 'video' | '3d';
  setMode: (m: 'video' | '3d') => void;
  auto: boolean;
  setAuto: (on: boolean) => void;
  nudge: number;
  setNudge: (ms: number) => void;
  readingMs: number | null;
  setReading: (ms: number | null) => void;
}

/** The video on the stage (or as a tile over the 3D view). */
export function EmbedStage({ ctl }: { ctl: EmbedControl }) {
  const { channel, mode } = ctl;
  if (!channel?.embedId) return null;
  const tile = mode === '3d';
  return (
    <div
      className={tile ? 'absolute bottom-3 right-3 z-[25] w-[24%] min-w-[220px] overflow-hidden rounded-md border border-white/25 bg-black shadow-2xl' : 'absolute inset-0 z-[25] flex items-center justify-center bg-black'}
      data-testid="live-embed-stage"
      data-mode={mode}
    >
      {tile && (
        <div className="flex h-7 items-center gap-2 border-b border-white/15 bg-black/90 px-2 text-[11px] text-white/80">
          <span aria-hidden className="h-2 w-2 rounded-[2px]" style={{ background: EMBED_COLOURS[channel.platform] }} />
          {EMBED_LABELS[channel.platform]} video, sound on
          <button type="button" onClick={() => ctl.setMode('video')} className="ml-auto font-semibold text-gold hover:underline">
            Back to their video
          </button>
        </div>
      )}
      <div className={tile ? 'aspect-video w-full' : 'aspect-video max-h-full w-full'}>
        <EmbedPlayer key={`${channel.platform}:${channel.embedId}`} channel={channel} onLatency={ctl.setReading} />
      </div>
    </div>
  );
}

/** The platform switcher in the header: only channels the streamer linked and is live on. */
export function PlatformSwitcher({ ctl, channels }: { ctl: EmbedControl; channels: readonly StreamChannel[] }) {
  const playable = channels.filter((c) => c.live && c.embedId);
  const links = channels.filter((c) => !(c.live && c.embedId) && c.url && c.platform === 'youtube');
  if (!playable.length && !links.length) return null;
  return (
    <div className="ml-2 flex items-center gap-1.5 max-md:hidden">
      {playable.length > 0 && (
        <div role="group" aria-label="Their channel" className="flex items-center gap-1 rounded-lg border border-card-border p-[3px]" data-testid="live-platforms">
          {playable.map((c) => {
            const on = ctl.channel?.platform === c.platform;
            return (
              <button
                key={c.platform}
                type="button"
                onClick={() => ctl.pick(c.platform)}
                aria-pressed={on}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs ${on ? 'bg-white/[0.08] font-semibold text-foreground' : 'text-text-muted hover:text-foreground'}`}
              >
                <span aria-hidden className="h-2 w-2 rounded-[2px]" style={{ background: EMBED_COLOURS[c.platform] }} />
                {EMBED_LABELS[c.platform]}
              </button>
            );
          })}
        </div>
      )}
      {links.map((c) => (
        <a key={c.platform} href={c.url!} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-card-border px-2.5 text-xs text-text-muted hover:border-gold/50 hover:text-gold" data-testid="live-open-youtube">
          <span aria-hidden className="h-2 w-2 rounded-[2px]" style={{ background: EMBED_COLOURS.youtube }} />
          Open on YouTube
        </a>
      ))}
    </div>
  );
}

/** The "Synced to stream" bar (canvas C1a): auto from Twitch's latency, else a half-second nudge kept per viewer per streamer. */
export function SyncBar({ ctl }: { ctl: EmbedControl }) {
  const layer = useLiveLayer();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, []);
  const c = ctl.channel;
  if (!c?.embedId || !layer) return null;
  const sync = PLATFORM_SYNC[c.platform];
  const latency = videoLatencyMs({ platform: c.platform, readingMs: ctl.readingMs, auto: ctl.auto, nudgeMs: ctl.nudge });
  const r = syncReading({ platform: c.platform, auto: ctl.auto && ctl.readingMs != null, videoMs: videoGameMs(now, latency), layerMs: layer.tick.headMs });
  const behindS = Math.round(r.behindMs / 1000);
  // Twitch's player gives its reading a few seconds after it starts playing (none while paused).
  const waiting = sync.auto && ctl.auto && ctl.readingMs == null;
  return (
    <div className="flex h-11 shrink-0 items-center gap-3 border-t border-card-border bg-card-bg px-3 text-xs" data-testid="live-sync-bar">
      {waiting ? (
        <span className="inline-flex items-center gap-2 font-semibold text-text-muted">
          <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-text-muted" />
          Syncing to stream
        </span>
      ) : r.state === 'manual' ? (
        <span className="inline-flex items-center gap-2 font-semibold text-[#f0a35c]">
          <span aria-hidden className="h-2 w-2 rounded-full bg-[#f0a35c]" />
          Auto-sync off
        </span>
      ) : (
        <span className="inline-flex items-center gap-2 font-semibold text-[#7fd18b]">
          <span aria-hidden className="h-2 w-2 rounded-full bg-[#7fd18b] shadow-[0_0_0_3px_rgba(127,209,139,.2)]" />
          Synced to stream
        </span>
      )}
      <span className="truncate text-text-muted max-lg:hidden">{waiting ? 'Waiting for the Twitch player’s delay reading: press play if it’s paused' : sync.auto && !ctl.auto ? 'You turned auto-sync off' : sync.how}</span>
      <span className="ml-auto flex items-center gap-1.5">
        {r.state === 'manual' && !waiting ? (
          <>
            <span className="text-text-muted">Our data</span>
            <button type="button" onClick={() => ctl.setNudge(ctl.nudge - NUDGE_STEP_MS)} aria-label="Earlier by half a second" className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-card-border hover:border-gold/60">
              −
            </button>
            <span className="w-14 text-center font-semibold tabular-nums" data-testid="live-sync-nudge">
              {nudgeLabel(ctl.nudge)}
            </span>
            <button type="button" onClick={() => ctl.setNudge(ctl.nudge + NUDGE_STEP_MS)} aria-label="Later by half a second" className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-card-border hover:border-gold/60">
              +
            </button>
            <span className="text-text-muted max-xl:hidden">Tip: line up a hit splat</span>
          </>
        ) : (
          <span className="tabular-nums text-text-muted">
            {behindS > 1 ? `Our layer is ${behindS} s behind the video: the streamer’s Anvil delay` : `Stream is ${(latency / 1000).toFixed(1)} s behind the game, our layer too`}
          </span>
        )}
        {sync.auto && (
          <button type="button" onClick={() => ctl.setAuto(!ctl.auto)} className="ml-1 inline-flex h-7 items-center rounded-md border border-card-border px-2.5 hover:border-gold/60">
            {ctl.auto ? 'Sync by hand' : 'Back to auto'}
          </button>
        )}
      </span>
    </div>
  );
}

/** The embed page's control state, its nudge kept per viewer per streamer and platform (this browser). */
export function useEmbedControl(streamer: string, channels: readonly StreamChannel[], first: StreamChannel | null): EmbedControl {
  const [platform, setPlatform] = useState<EmbedPlatform | null>(first?.platform ?? null);
  const [mode, setMode] = useState<'video' | '3d'>('video');
  const [auto, setAuto] = useState(true);
  const [nudge, setNudgeState] = useState(0);
  const [readingMs, setReading] = useState<number | null>(null);
  const channel = channels.find((c) => c.platform === platform && c.live && c.embedId) ?? channels.find((c) => c.live && c.embedId) ?? null;
  const p = channel?.platform ?? null;
  useEffect(() => {
    if (p) setNudgeState(readNudge(typeof localStorage === 'undefined' ? null : localStorage, streamer, p));
  }, [streamer, p]);
  return {
    channel,
    pick: (x) => {
      setPlatform(x);
      setReading(null);
    },
    mode,
    setMode,
    auto,
    setAuto,
    nudge,
    setNudge: (ms) => {
      if (!p) return;
      writeNudge(localStorage, streamer, p, ms);
      setNudgeState(readNudge(localStorage, streamer, p));
    },
    readingMs,
    setReading,
  };
}

/** The streamer only: name the YouTube live video of this stream (YouTube's API needs app verification). */
export function YouTubeLinkField({ streamKey, current }: { streamKey: string; current: string | null }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (link: string | null) => {
    setBusy(true);
    setMsg(null);
    const r = await clanFetch(`/api/live/${streamKey}/layer/youtube`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link }) }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as { videoId?: string | null; error?: string } | null) : null;
    setBusy(false);
    if (!r?.ok) {
      setMsg(j?.error ?? 'Could not save that. Try again.');
      return;
    }
    setMsg(j?.videoId ? 'Saved. Viewers get your YouTube video in a minute.' : 'Removed.');
    setOpen(false);
  };
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex h-8 items-center rounded-md border border-card-border px-2.5 text-xs text-text-muted hover:border-gold/50 hover:text-gold" data-testid="live-youtube-link">
        {current ? 'Change YouTube video' : 'Live on YouTube too?'}
        {msg && <span className="ml-2 text-text-muted">{msg}</span>}
      </button>
    );
  }
  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        void save(text.trim() || null);
      }}
    >
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste your YouTube live link" className="h-8 w-64 text-xs" aria-label="Your YouTube live link" />
      <button type="submit" disabled={busy} className="inline-flex h-8 items-center rounded-md bg-gold px-3 text-xs font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-60">
        Save
      </button>
      {current && (
        <button type="button" disabled={busy} onClick={() => void save(null)} className="inline-flex h-8 items-center rounded-md border border-card-border px-2.5 text-xs text-text-muted hover:text-foreground">
          Remove
        </button>
      )}
      <button type="button" onClick={() => setOpen(false)} className="text-xs text-text-muted hover:text-foreground">
        Cancel
      </button>
      {msg && <span className="text-xs text-accent-red">{msg}</span>}
    </form>
  );
}
