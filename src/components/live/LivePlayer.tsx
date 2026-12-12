'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import Replay3DViewer, { warmSessionStretch, type ViewerScene } from '@/components/Replay3DViewer';
import SoundControls from '@/components/replay3d/SoundControls';
import HideChips from '@/components/replay3d/HideChips';
import { hiddenGroups, type HideChoice } from '@/lib/replay3d/privacy';
import TrackMixer from '@/components/voice/TrackMixer';
import { useLiveVoice } from '@/components/voice/useVoice';
import { Icon } from '@/components/studio/icons';
import { clanFetch } from '@/lib/clanFetch';
import {
  LIVE_BEHIND_MS,
  LIVE_COUNT_EVERY,
  LIVE_POLL_MAX_BACKOFF_MS,
  LIVE_POLL_MS,
  LIVE_STALL_NOTICE_MS,
  acceptFeed,
  catchUpRate,
  frameDiff,
  jitterSettle,
  jitterStalled,
  jitterStart,
  leavesAt,
  liveMove,
  mergeFeed,
  trimFrom,
  type FeedBatchLike,
} from '@/lib/liveBuffer';
import type { StreamFeed, StreamState } from '@/lib/liveStream';
import { delayLabel, type FeedCursor } from '@/lib/liveStreamRules';
import type { Replay3D } from '@/lib/replay3d';
import { assembleWindow, type LooseReplay } from '@/lib/replaySessionRules';

/** A random id this browser keeps for the stream, only so the viewer count counts it once. */
function viewerId(): string {
  try {
    const k = 'anvil-live-viewer';
    let v = sessionStorage.getItem(k);
    if (!v) {
      v = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      sessionStorage.setItem(k, v);
    }
    return v;
  } catch {
    return '';
  }
}

const msAt = (frames: readonly unknown[][], i: number) => frames[Math.max(0, Math.min(frames.length - 1, i))]?.[0] as number;

/** The game time (epoch ms, as the plugin stamped its ticks) on screen now. */
function playheadOf(s: ViewerScene): number {
  const pb = s.playback;
  const t = pb.time();
  const i = pb.tickAt(t);
  const t0 = pb.tickTime(i);
  const t1 = i + 1 < pb.ticks ? pb.tickTime(i + 1) : t0 + 600;
  const m0 = msAt(s.replay.frames, i);
  const m1 = i + 1 < s.replay.frames.length ? msAt(s.replay.frames, i + 1) : m0 + 600;
  return m0 + (m1 - m0) * (t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0);
}

/** The playback time showing game time `ms` (clamped to what the scene holds). */
function timeOf(s: ViewerScene, ms: number): number {
  const f = s.replay.frames;
  if (!f.length) return 0;
  let lo = 0;
  let hi = f.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((f[mid][0] as number) <= ms) lo = mid;
    else hi = mid - 1;
  }
  const pb = s.playback;
  const m0 = msAt(f, lo);
  const t0 = pb.tickTime(lo);
  if (lo + 1 >= f.length) return Math.max(0, Math.min(pb.duration - 1, t0 + Math.max(0, ms - m0)));
  const m1 = msAt(f, lo + 1);
  const t1 = pb.tickTime(lo + 1);
  return t0 + (m1 > m0 ? ((Math.max(m0, ms) - m0) / (m1 - m0)) * (t1 - t0) : 0);
}

type Slot = { n: number; data: Replay3D };
type Ui = { catching: boolean; behind: boolean; playing: boolean; done: boolean; waiting: boolean; behindS: number };

/**
 * A live stream on its watch page (/live/<key>): the rebuilt game, a few seconds behind the
 * streamer (plus their delay). It polls the live feed about every 1.2 s for the ticks that came
 * since (the server never hands one newer than the delay) and adds them to the replay already
 * playing (lib/liveBuffer has the rules): the picture runs a small buffer behind the newest tick,
 * grows that buffer when it stalls and shrinks it back when calm, skips ahead when far behind, and
 * after a dropped batch waits for the next key batch. A hidden tab stops polling and comes back at
 * the live edge. The viewer may scrub back through the last two minutes; "Go to live" returns.
 * A teleport off the map built is a new scene, built hidden and swapped in.
 */
/** How much new stream (ms) comes between the idle builds of the places it has been. */
const LIVE_WARM_EVERY_MS = 15_000;

/** `onBack`: where the back button goes when the player sits inside something else (the Discord Activity), in place of the Live now page. */
export default function LivePlayer({ initial, onBack }: { initial: StreamState; onBack?: () => void }) {
  const key = initial.key;
  const [slots, setSlots] = useState<[Slot | null, Slot | null]>([null, null]);
  const [active, setActive] = useState(0);
  /** Interfaces this viewer chose not to see. */
  const [hideChoices, setHideChoices] = useState<HideChoice[]>([]);
  const hideSet = useMemo(() => hiddenGroups(hideChoices), [hideChoices]);
  const [viewers, setViewers] = useState(initial.viewers);
  const [live, setLive] = useState(initial.live);
  const [over, setOver] = useState(initial.over);
  const [sessionId, setSessionId] = useState(initial.sessionId);
  const [ownerHeard, setOwnerHeard] = useState(false);
  const [ui, setUi] = useState<Ui>({ catching: false, behind: false, playing: false, done: initial.over, waiting: true, behindS: 0 });
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);

  const st = useRef({
    held: null as LooseReplay | null,
    cursor: null as FeedCursor | null,
    waitingKey: false,
    restartPending: false,
    jitter: jitterStart(0),
    started: false,
    following: true,
    userPaused: false,
    stallAt: 0,
    stalls: 0,
    scenes: [null, null] as [ViewerScene | null, ViewerScene | null],
    active: 0,
    mounting: false,
    pumping: false,
    dirty: false,
    over: initial.over,
    n: 0,
    polls: 0,
    rejoin: false,
    prevNow: 0,
    prevHead: 0,
    debt: 0,
  });

  const mount = useCallback((data: LooseReplay) => {
    const s = st.current;
    const slot = s.scenes[s.active] ? 1 - s.active : s.active;
    s.mounting = true;
    const w: Slot = { n: ++s.n, data: { ...(data as unknown as Replay3D) } };
    setSlots((cur) => (slot === 0 ? [w, cur[1]] : [cur[0], w]));
  }, []);

  /** Brings the scene on screen up to the replay held: adds what came, drops what was cut. */
  const pump = useCallback(async () => {
    const s = st.current;
    if (!s.held) return;
    const scene = s.scenes[s.active];
    if (s.mounting) return;
    if (!scene) {
      mount(s.held);
      return;
    }
    if (s.pumping) {
      s.dirty = true;
      return;
    }
    s.pumping = true;
    try {
      do {
        s.dirty = false;
        const held = s.held!;
        const restart = s.restartPending;
        s.restartPending = false;
        const d = restart ? { dropped: scene.replay.frames.length, added: held.frames.length } : frameDiff(scene.replay.frames, held.frames);
        if (!d.dropped && !d.added) continue;
        const ok = await scene.extend(held as unknown as Replay3D, d.dropped, d.added);
        if (!ok) {
          // Off the map built (a teleport, a raid's next room): a new scene from where they went.
          const fresh = held.frames.slice(held.frames.length - d.added);
          const from = leavesAt(fresh, scene.view.map.bounds) ?? (fresh[0]?.[0] as number | undefined) ?? -Infinity;
          s.held = assembleWindow([held], from, Infinity) ?? held;
          mount(s.held);
          break;
        }
        if (restart) s.started = false;
      } while (s.dirty);
    } finally {
      s.pumping = false;
    }
  }, [mount]);

  // The feed, about every 1.2 s while the tab shows.
  useEffect(() => {
    const s = st.current;
    s.jitter = jitterStart(Date.now());
    const vid = viewerId();
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fails = 0;
    const onFeed = (j: StreamFeed) => {
      if (j.viewers != null) setViewers(j.viewers);
      setLive(j.live);
      if (j.over && !s.over) {
        s.over = true;
        setOver(true);
        // The streamer's own recording of it (shown only to them).
        void clanFetch(`/api/live/${key}`, { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .then((x: StreamState | null) => x && setSessionId(x.sessionId))
          .catch(() => undefined);
      }
      if (j.join !== undefined) {
        if (!j.join) return;
        s.held = j.join;
        s.cursor = j.cursor;
        s.waitingKey = false;
        s.restartPending = !!s.scenes[s.active];
        s.started = false;
        s.following = true;
        s.userPaused = false;
        void pump();
        return;
      }
      if (j.cursor) s.cursor = j.cursor;
      const batches = (j.batches ?? []) as FeedBatchLike[];
      if (!batches.length) return;
      const acc = acceptFeed(batches, s.waitingKey);
      s.waitingKey = acc.waitingKey;
      if (!acc.take.length) return;
      const scene = s.scenes[s.active];
      const held = s.held;
      const newest = held?.frames.length ? (held.frames[held.frames.length - 1][0] as number) : 0;
      const first = held?.frames.length ? (held.frames[0][0] as number) : 0;
      const cut = !acc.restart && scene ? trimFrom(first, newest, playheadOf(scene)) : null;
      s.held = mergeFeed(held, acc.take, cut ?? -Infinity, acc.restart);
      if (acc.restart) s.restartPending = true;
      void pump();
    };
    const poll = async () => {
      if (stop) return;
      if (document.hidden) {
        timer = setTimeout(poll, 500);
        return;
      }
      if (s.rejoin) {
        s.rejoin = false;
        s.cursor = null;
      }
      const qs = new URLSearchParams();
      if (s.cursor) {
        qs.set('seq', String(s.cursor.seq));
        qs.set('after', String(s.cursor.after));
      }
      if (vid && s.polls++ % LIVE_COUNT_EVERY === 0) qs.set('v', vid);
      const r = await clanFetch(`/api/live/${key}/feed?${qs}`, { cache: 'no-store' }).catch(() => null);
      const j = r?.ok ? ((await r.json().catch(() => null)) as StreamFeed | null) : null;
      if (stop) return;
      if (j) {
        fails = 0;
        onFeed(j);
      } else fails++;
      // Stopped and played out: nothing more will come.
      if (s.over && (!s.cursor || (j?.batches && !j.batches.length && j.join === undefined))) return;
      timer = setTimeout(poll, fails ? Math.min(LIVE_POLL_MAX_BACKOFF_MS, LIVE_POLL_MS * 2 ** fails) : LIVE_POLL_MS);
    };
    if (!initial.over) void poll();
    // Back to a tab hidden a while: straight to the live edge, not minutes of catching up.
    const onVis = () => {
      const scene = s.scenes[s.active];
      if (document.hidden) scene?.playback.pause();
      else if (!s.over) s.rejoin = true;
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [key, initial.over, pump]);

  const sceneReady = useCallback(
    (slot: number, scene: ViewerScene | null) => {
      const s = st.current;
      s.scenes[slot] = scene;
      if (!scene) return;
      if (scene.audio) setOwnerHeard(scene.audio.ownerHeard);
      scene.playback.pause();
      const old = s.active;
      if (old !== slot && s.scenes[old]) {
        s.scenes[old] = null;
        setSlots((cur) => (old === 0 ? [null, cur[1]] : [cur[0], null]));
      }
      s.active = slot;
      setActive(slot);
      s.mounting = false;
      s.started = false;
      void pump();
    },
    [pump],
  );
  const onScene0 = useCallback((sc: ViewerScene | null) => sceneReady(0, sc), [sceneReady]);
  const onScene1 = useCallback((sc: ViewerScene | null) => sceneReady(1, sc), [sceneReady]);

  // Every place the stream has been so far built and kept in idle time (Replay3DViewer
  // warmSessionStretch), never while a scene is being made: going back to one (a raid's lobby, the
  // bank) swaps the map in rather than building it while it plays.
  useEffect(() => {
    const s = st.current;
    const ac = new AbortController();
    let busy = false;
    let warmedAt = 0;
    const timer = setInterval(() => {
      if (busy || document.hidden || s.mounting || !s.held || !s.scenes[s.active]) return;
      const newest = s.held.frames.length ? Number(s.held.frames[s.held.frames.length - 1][0]) : 0;
      if (newest - warmedAt < LIVE_WARM_EVERY_MS) return;
      warmedAt = newest;
      busy = true;
      warmSessionStretch(`live:${key}`, s.held as unknown as Replay3D, ac.signal, { build: true })
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
    }, 2_000);
    return () => {
      clearInterval(timer);
      ac.abort();
    };
  }, [key]);

  // Every frame: follow the live edge (start, wait out a stall, skip ahead), and the readouts.
  useEffect(() => {
    let raf = 0;
    let lastUi = '';
    let lastAttr = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const s = st.current;
      const scene = s.scenes[s.active];
      const now = Date.now();
      if (!scene || !scene.replay.frames.length) return;
      const pb = scene.playback;
      const frames = scene.replay.frames;
      const newest = frames[frames.length - 1][0] as number;
      const first = frames[0][0] as number;
      let head = playheadOf(scene);
      let playing = pb.playing();
      s.jitter = jitterSettle(s.jitter, now);
      if (!s.following && !s.userPaused && newest - head <= s.jitter.targetMs) s.following = true;
      if (s.following && !s.userPaused) {
        if (s.started && !playing && !s.stallAt) {
          s.stallAt = now;
          s.stalls++;
          s.jitter = jitterStalled(s.jitter, now);
        }
        const m = liveMove({ playheadMs: head, newestMs: newest, playing, targetMs: s.jitter.targetMs, started: s.started });
        if (m.kind === 'play' || m.kind === 'skip') {
          pb.seek(timeOf(scene, m.atMs));
          if (!playing) pb.play();
          s.started = true;
          s.stallAt = 0;
          head = m.atMs;
          playing = true;
        }
      }
      // A slow machine draws few frames and the playback clock gives up time on each long one: while
      // following the edge, the picture keeps to the wall clock instead.
      if (s.following && !s.userPaused && playing && s.prevNow) {
        const lost = (now - s.prevNow) * pb.speed() - (head - s.prevHead);
        // Small losses add up; made good once worth a seek. A jump (a seek, a new stretch) is not a loss.
        s.debt = lost > -50 && lost < 5_000 ? Math.max(0, s.debt + lost) : 0;
        if (s.debt > 60) {
          pb.seek(timeOf(scene, head + s.debt));
          head += s.debt;
          s.debt = 0;
        }
      } else s.debt = 0;
      s.prevNow = now;
      s.prevHead = head;
      // Behind the buffer: a little faster until caught up; the viewer's own scrubbing plays at real speed.
      const rate = s.following && !s.userPaused && playing ? catchUpRate(newest - head, s.jitter.targetMs) : 1;
      if (pb.speed() !== rate) pb.setSpeed(rate);
      const done = s.over && s.started && !playing && newest - head < 1_000 && !s.mounting;
      const behindS = Math.max(0, Math.round((newest - head - s.jitter.targetMs) / 1000));
      const next: Ui = {
        catching: !done && (s.waitingKey || s.mounting || (!!s.stallAt && now - s.stallAt > LIVE_STALL_NOTICE_MS)),
        behind: !s.following && newest - head > s.jitter.targetMs + LIVE_BEHIND_MS,
        playing,
        done,
        waiting: !s.started,
        behindS,
      };
      const k = JSON.stringify(next);
      if (k !== lastUi) {
        lastUi = k;
        setUi(next);
      }
      if (fill.current) fill.current.style.width = `${newest > first ? Math.min(100, ((head - first) / (newest - first)) * 100) : 100}%`;
      // For checks: how far behind the game the picture is, the buffer, the stalls so far.
      if (root.current && now - lastAttr > 250) {
        lastAttr = now;
        root.current.dataset.lag = String(Math.round(now - head));
        root.current.dataset.target = String(s.jitter.targetMs);
        root.current.dataset.edge = String(Math.round(now - newest));
        root.current.dataset.stalls = String(s.stalls);
        root.current.dataset.fps = String(Math.round(pb.stats().fps));
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  const goLive = () => {
    const s = st.current;
    const scene = s.scenes[s.active];
    if (!scene) return;
    const frames = scene.replay.frames;
    s.following = true;
    s.userPaused = false;
    s.stallAt = 0;
    scene.playback.seek(timeOf(scene, (frames[frames.length - 1][0] as number) - s.jitter.targetMs));
    scene.playback.play();
    s.started = true;
  };
  const togglePlay = () => {
    const s = st.current;
    const scene = s.scenes[s.active];
    if (!scene) return;
    if (scene.playback.playing()) {
      scene.playback.pause();
      s.userPaused = true;
      s.following = false;
    } else {
      s.userPaused = false;
      scene.playback.play();
    }
  };
  const seekTo = (clientX: number) => {
    const s = st.current;
    const scene = s.scenes[s.active];
    if (!scene || !bar.current) return;
    const frames = scene.replay.frames;
    const first = frames[0][0] as number;
    const newest = frames[frames.length - 1][0] as number;
    const r = bar.current.getBoundingClientRect();
    const at = first + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * (newest - first);
    s.following = newest - at <= s.jitter.targetMs + LIVE_BEHIND_MS;
    s.stallAt = 0;
    scene.playback.seek(timeOf(scene, Math.min(at, newest - (s.following ? s.jitter.targetMs : 0))));
    if (!s.userPaused) scene.playback.play();
  };

  const started = new Date(initial.startedAt);
  // Stopped: the picture plays out what it holds first.
  const ended = ui.done || (over && !slots[0] && !slots[1]);
  const delay = delayLabel(Math.round(initial.delayMs / 1000));

  return (
    <div ref={root} className="fixed inset-0 z-40 flex flex-col bg-background text-foreground" data-testid="live-player">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-card-border bg-brown-dark px-2">
        {onBack ? (
          <button type="button" onClick={onBack} className="inline-flex h-8 items-center gap-1.5 rounded px-2 text-xs text-text-muted hover:bg-white/[0.05] hover:text-foreground" title="What’s on">
            <Icon name="back" size={15} />
            <span className="max-sm:hidden">What’s on</span>
          </button>
        ) : (
          <ClanLink href="/live" className="inline-flex h-8 items-center gap-1.5 rounded px-2 text-xs text-text-muted hover:bg-white/[0.05] hover:text-foreground" title="Live now">
            <Icon name="back" size={15} />
            <span className="max-sm:hidden">Live now</span>
          </ClanLink>
        )}
        <span aria-hidden className="h-5 w-px bg-card-border" />
        <h1 className="min-w-0 truncate text-sm font-semibold">{initial.rsn}</h1>
        <BetaTag />
        <ClanLink href="/replays/plugins" className="hidden text-xs text-text-muted hover:text-gold lg:inline" title="Ask for a RuneLite plugin to show in replays and streams">
          Request a plugin
        </ClanLink>
        {!ended && live ? (
          <span className="inline-flex items-center gap-1.5 rounded bg-accent-red/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent-red" data-testid="live-pill">
            <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-red" />
            Live
          </span>
        ) : (
          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted" data-testid="live-ended">
            {ended ? 'Ended' : 'Ending'}
          </span>
        )}
        <span className="hidden text-xs text-text-muted sm:inline" data-testid="live-delay">
          {delay}
        </span>
        <span className="ml-auto text-xs tabular-nums text-text-muted" data-testid="live-viewers">
          {viewers === 1 ? '1 watching' : `${viewers} watching`}
        </span>
        <SoundControls heardDefault={ownerHeard} />
        <LiveVoice streamKey={key} scene={() => st.current.scenes[st.current.active]} />
      </header>

      <main className="relative min-h-[240px] flex-1 overflow-hidden bg-black" data-testid="live-stage">
        {slots.map((w, i) =>
          w ? (
            <div key={w.n} className={`absolute inset-0 ${i === active ? '' : 'pointer-events-none opacity-0'}`} aria-hidden={i !== active}>
              {/* The next scene (where they went) is built behind the one playing, a slice at a time, and
                  shares its game data and kept maps (a room come back to is not built again). */}
              <Replay3DViewer
                id={0}
                data={w.data}
                fixture={false}
                bare
                autoplay={false}
                idle={i !== active}
                shareKey={`live:${key}`}
                onScene={i === 0 ? onScene0 : onScene1}
                hide={hideSet}
              />
            </div>
          ) : null,
        )}
        {ended && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 px-4 text-center" data-testid="live-over">
            <p className="text-sm font-semibold text-white">{initial.rsn}&rsquo;s stream has ended.</p>
            <p className="text-xs text-white/60">Started {started.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.</p>
            <div className="flex flex-wrap justify-center gap-2">
              {sessionId != null && (
                <ClanLink href={`/replay/session/${sessionId}`} className="rounded border border-gold/50 bg-gold/10 px-3 py-1.5 text-xs font-semibold text-gold hover:bg-gold/20">
                  Watch your recording
                </ClanLink>
              )}
              <ClanLink href="/live" className="rounded border border-card-border px-3 py-1.5 text-xs font-semibold text-white/80 hover:border-gold/50 hover:text-gold">
                Who else is live
              </ClanLink>
            </div>
          </div>
        )}
        {!ended && (ui.catching || (ui.waiting && !slots[0] && !slots[1])) && (
          <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded bg-black/70 px-2 py-1 text-[11px] text-white/80" data-testid="live-buffering">
            {ui.waiting && !slots[0] && !slots[1] ? `Starting soon: the stream shows with ${delay.toLowerCase()}.` : 'Catching up…'}
          </div>
        )}
      </main>

      {!ended && (slots[0] || slots[1]) && (
        <footer className="flex h-11 shrink-0 items-center gap-3 border-t border-card-border bg-brown-dark px-3" data-testid="live-controls">
          <button
            type="button"
            onClick={togglePlay}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-card-border text-white/80 hover:border-gold hover:text-gold"
            aria-label={ui.playing ? 'Pause' : 'Play'}
          >
            <Icon name={ui.playing ? 'pause' : 'play'} size={13} />
          </button>
          <div
            ref={bar}
            role="slider"
            aria-label="Position in the last two minutes"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={0}
            tabIndex={0}
            className="relative h-1.5 flex-1 cursor-pointer rounded-full bg-white/10"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              seekTo(e.clientX);
            }}
            onPointerMove={(e) => e.buttons === 1 && seekTo(e.clientX)}
          >
            <div ref={fill} className="absolute inset-y-0 left-0 rounded-full bg-gold" />
          </div>
          {ui.behind ? (
            <button type="button" onClick={goLive} className="rounded border border-gold/50 bg-gold/10 px-2.5 py-1 text-xs font-semibold text-gold hover:bg-gold/20" data-testid="live-go">
              Go to live
            </button>
          ) : (
            <span className="text-[11px] font-semibold uppercase tracking-wider text-accent-red">Live</span>
          )}
          {ui.behind && <span className="hidden text-xs tabular-nums text-text-muted sm:inline">{ui.behindS} s behind</span>}
          <span className="max-md:hidden">
            <HideChips value={hideChoices} onChange={setHideChoices} />
          </span>
        </footer>
      )}
    </div>
  );
}

/**
 * The stream's live voice (lib/voice/liveVoice): played with the picture on screen, behind the same
 * delay (the push server holds it back), and the track mixer. Apart from the player, which is untouched.
 */
function LiveVoice({ streamKey, scene }: { streamKey: string; scene: () => ViewerScene | null }) {
  const voice = useLiveVoice(streamKey, {
    tapeMs: () => {
      const s = scene();
      return s && s.replay.frames.length ? playheadOf(s) : null;
    },
    playing: () => !!scene()?.playback.playing(),
    speed: () => scene()?.playback.speed() ?? 1,
  });
  return (
    <TrackMixer
      voice={voice.tracks}
      direction="down"
      report={voice.tracks.length ? { streamKey } : null}
      at={() => {
        const s = scene();
        return s && s.replay.frames.length ? playheadOf(s) : null;
      }}
    />
  );
}
