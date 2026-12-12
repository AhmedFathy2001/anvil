'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import Replay3DViewer, { warmSessionStretch, type ViewerScene } from '@/components/Replay3DViewer';
import SoundControls from '@/components/replay3d/SoundControls';
import HideChips from '@/components/replay3d/HideChips';
import { hiddenGroups, type HideChoice } from '@/lib/replay3d/privacy';
import PcPublicNote from '@/components/voice/PcPublicNote';
import TrackMixer from '@/components/voice/TrackMixer';
import { useLiveVoice } from '@/components/voice/useVoice';
import { Icon } from '@/components/studio/icons';
import { clanFetch } from '@/lib/clanFetch';
import { liveCaptureHandle } from '@/lib/voice/capture';
import {
  LIVE_BEHIND_MS,
  LIVE_COUNT_EVERY,
  LIVE_POLL_MAX_BACKOFF_MS,
  bufferTarget,
  jitterModeOf,
  JITTER_SAMPLES,
  LIVE_STALL_NOTICE_MS,
  acceptFeed,
  inLongHole,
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
import { getSoundPrefs, setSoundPrefs } from '@/lib/replay3d/audio/prefs';
import { replayDeaths } from '@/lib/studio/deaths';
import { replayEvents } from '@/lib/studio/events';
import {
  LIVE_CAMERA_LABELS,
  LIVE_CAMERAS,
  LIVE_CLIP_DEFAULT,
  LIVE_CLIP_LENGTHS,
  LIVE_SHORTCUTS,
  LIVE_STEP_MS,
  endedAtLogout,
  followChoices,
  liveEndLine,
  liveKeyAction,
  liveMoments,
  momentAt,
  momentsSeen,
  nextCamera,
  nextFollow,
  stepMoment,
  type FollowChoice,
  type LiveCamera,
  type LiveClipLength,
  type LiveMoment,
} from '@/lib/liveViewerRules';

import LiveHostBar, { LiveHostBadge, type LiveHost, type LiveVoiceKind } from './LiveHostBar';
import LiveRail, { Diamond } from './LiveRail';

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
type Ui = { catching: boolean; reconnecting: boolean; behind: boolean; playing: boolean; done: boolean; waiting: boolean; behindS: number };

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

interface LivePlayerProps {
  initial: StreamState;
  /** Where the back button goes when the player sits inside something else (the Discord Activity), in place of the Live now page. */
  onBack?: () => void;
  /** Signed in: Clip this and chat work (signed out, they say to sign in). */
  signedIn?: boolean;
  /** Clips already cut from this stream (the rail's foot line). */
  clipCount?: number;
  /** The streamer or one of their mods (read on the server, lib/liveHost): the host bar shows. */
  host?: LiveHost | null;
}

/**
 * One player per stream: the same page handed a new stream (the streamer live again, at the same
 * /live/<name>) starts from nothing, never with the last stream's replay, interface or notices.
 */
export default function LivePlayer(props: LivePlayerProps) {
  return <StreamPlayer key={props.initial.key} {...props} />;
}

function StreamPlayer({ initial, onBack, signedIn = false, clipCount: initialClips = 0, host = null }: LivePlayerProps) {
  const key = initial.key;
  const [camera, setCamera] = useState<LiveCamera>('theirs');
  const [followKey, setFollowKey] = useState<string | null>(null);
  const [followOpen, setFollowOpen] = useState(false);
  const [follows, setFollows] = useState<FollowChoice[]>([]);
  const [hasTheirs, setHasTheirs] = useState(true);
  const [theatre, setTheatre] = useState(false);
  const [full, setFull] = useState(false);
  const [help, setHelp] = useState(false);
  // Picture in picture streams the stage's canvas into a hidden video: browsers without the video
  // PiP API (Firefox) or canvas capture don't get the button.
  const pipOk = useSyncExternalStore(noSubscribe, pipSupported, () => false);
  /** Picture in picture open: the page covers its own picture (it plays in the little window). */
  const [pip, setPip] = useState(false);
  // Where the camera controls sit, always off the game: the header (wide screens), a strip under it
  // (narrower), the control bar (full screen, where the header folds away).
  const wide = useMedia('(min-width: 1280px)');
  const midUp = useMedia('(min-width: 768px)');
  // `headMs`: the game time on screen (null before the picture starts): only moments it has played show.
  const [moments, setMoments] = useState<{ list: LiveMoment[]; firstMs: number; newestMs: number; headMs: number | null }>({ list: [], firstMs: 0, newestMs: 0, headMs: null });
  // What the rAF loop checks against: the moments held and how many of them were last shown.
  const seenRef = useRef<{ list: LiveMoment[]; n: number }>({ list: [], n: 0 });
  const [toast, setToast] = useState<ClipToast | null>(null);
  const [clipCount, setClipCount] = useState(initialClips);
  const [chatOut, setChatOut] = useState(false);
  const [slots, setSlots] = useState<[Slot | null, Slot | null]>([null, null]);
  const [active, setActive] = useState(0);
  /** Interfaces this viewer chose not to see. */
  const [hideChoices, setHideChoices] = useState<HideChoice[]>([]);
  const hideSet = useMemo(() => hiddenGroups(hideChoices), [hideChoices]);
  const [viewers, setViewers] = useState(initial.viewers);
  const [live, setLive] = useState(initial.live);
  const [over, setOver] = useState(initial.over);
  /** Over with the logout tab open: the card says they logged out. */
  const [loggedOut, setLoggedOut] = useState(false);
  const [sessionId, setSessionId] = useState(initial.sessionId);
  const [delayMs, setDelayMs] = useState(initial.delayMs);
  const [voiceKinds, setVoiceKinds] = useState<LiveVoiceKind[]>([]);
  const [ownerHeard, setOwnerHeard] = useState(false);
  const [ui, setUi] = useState<Ui>({ catching: false, reconnecting: false, behind: false, playing: false, done: initial.over, waiting: true, behindS: 0 });
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);

  const st = useRef({
    held: null as LooseReplay | null,
    cursor: null as FeedCursor | null,
    restartPending: false,
    /** Holes in the feed the picture plays across ([last tick before, first after], epoch ms). */
    holes: [] as [number, number][],
    jitter: jitterStart(0),
    /** Low latency (the streamer's setting, at No delay only): a buffer of about a second, sized by measured lateness. */
    mode: jitterModeOf(initial.lowLatency && initial.delayMs === 0),
    /** Of each feed answer that brought ticks: how long after its newest tick it came (lib/liveBuffer liveJitterMs). */
    lags: [] as number[],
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
    /** The camera preset and who it follows, put back on each new scene. */
    cam: { camera: 'theirs' as LiveCamera, followKey: null as string | null },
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
    s.jitter = jitterStart(Date.now(), s.mode);
    const vid = viewerId();
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fails = 0;
    const onFeed = (j: StreamFeed) => {
      if (j.viewers != null) setViewers(j.viewers);
      setLive(j.live);
      setDelayMs(j.delayMs);
      if (j.over && !s.over) {
        s.over = true;
        setOver(true);
        setLoggedOut(endedAtLogout((s.held?.frames ?? []) as unknown[][]));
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
        s.holes = [];
        s.lags = [];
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
      const held = s.held;
      const newest = held?.frames.length ? (held.frames[held.frames.length - 1][0] as number) : 0;
      const first = held?.frames.length ? (held.frames[0][0] as number) : 0;
      // A missing batch never stops the picture: it plays across the hole (lib/liveBuffer acceptFeed).
      const acc = acceptFeed(batches, held?.frames.length ? newest : null);
      if (!acc.take.length) return;
      // How late the newest tick came (a hole's batches excepted: their wait isn't the link's).
      const lastBatch = acc.take[acc.take.length - 1];
      if (!acc.holes.length && lastBatch.frames.length) s.lags = [...s.lags, Date.now() - Number(lastBatch.frames[lastBatch.frames.length - 1][0])].slice(-JITTER_SAMPLES);
      s.holes = [...s.holes.filter(([, to]) => to >= first), ...acc.holes];
      const scene = s.scenes[s.active];
      const cut = scene ? trimFrom(first, newest, playheadOf(scene)) : null;
      s.held = mergeFeed(held, acc.take, cut ?? -Infinity);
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
      timer = setTimeout(poll, fails ? Math.min(LIVE_POLL_MAX_BACKOFF_MS, s.mode.pollMs * 2 ** fails) : s.mode.pollMs);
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
      setHasTheirs(!!scene.cam.recorded);
      applyCamera(scene, st.current.cam.camera, st.current.cam.followKey);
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
      s.jitter = jitterSettle(s.jitter, now, s.mode);
      const target = bufferTarget(s.jitter, s.lags, s.mode);
      if (!s.following && !s.userPaused && newest - head <= target) s.following = true;
      if (s.following && !s.userPaused) {
        if (s.started && !playing && !s.stallAt) {
          s.stallAt = now;
          s.stalls++;
          s.jitter = jitterStalled(s.jitter, now, s.mode);
        }
        const m = liveMove({ playheadMs: head, newestMs: newest, playing, targetMs: target, started: s.started });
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
      const rate = s.following && !s.userPaused && playing ? catchUpRate(newest - head, target, s.mode.catchUpMax) : 1;
      if (pb.speed() !== rate) pb.setSpeed(rate);
      const done = s.over && s.started && !playing && newest - head < 1_000 && !s.mounting;
      const behindS = Math.max(0, Math.round((newest - head - target) / 1000));
      const next: Ui = {
        catching: !done && (s.mounting || (!!s.stallAt && now - s.stallAt > LIVE_STALL_NOTICE_MS)),
        reconnecting: !done && inLongHole(s.holes, head),
        behind: !s.following && newest - head > target + LIVE_BEHIND_MS,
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
      // A held moment the picture just reached shows now, not at the next 1.5 s refresh.
      const seen = seenRef.current;
      if (s.started && seen.n < seen.list.length && seen.list[seen.n].ms <= head) {
        const n = momentsSeen(seen.list, head).length;
        seenRef.current = { list: seen.list, n };
        setMoments((m) => (m.list === seen.list ? { ...m, headMs: head } : m));
      }
      if (fill.current) fill.current.style.width = `${newest > first ? Math.min(100, ((head - first) / (newest - first)) * 100) : 100}%`;
      // For checks: how far behind the game the picture is, the buffer, the stalls so far.
      if (root.current && now - lastAttr > 250) {
        lastAttr = now;
        root.current.dataset.lag = String(Math.round(now - head));
        root.current.dataset.target = String(target);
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
    scene.playback.seek(timeOf(scene, (frames[frames.length - 1][0] as number) - bufferTarget(s.jitter, s.lags, s.mode)));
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
    s.following = newest - at <= bufferTarget(s.jitter, s.lags, s.mode) + LIVE_BEHIND_MS;
    s.stallAt = 0;
    scene.playback.seek(timeOf(scene, Math.min(at, newest - (s.following ? bufferTarget(s.jitter, s.lags, s.mode) : 0))));
    if (!s.userPaused) scene.playback.play();
  };

  // ── Camera: Follow, Their camera, Free; who is followed ──────────────────────────────────────
  const pickCamera = useCallback((c: LiveCamera, who?: string | null) => {
    const scene = st.current.scenes[st.current.active];
    const target = who === undefined ? st.current.cam.followKey : who;
    st.current.cam = { camera: c, followKey: target };
    setCamera(c);
    if (who !== undefined) setFollowKey(who);
    if (scene) applyCamera(scene, c, target);
  }, []);
  const followIndex = (i: number) => {
    const c = follows[i];
    if (c) pickCamera('follow', c.key);
  };

  // ── Moments and the follow list, from what is held (every 1.5 s, cheap: ~200 ticks) ─────────
  useEffect(() => {
    // Names Player Indicators drew on screen (loaded apart: it brings the overlay settings parser).
    let named: ((frames: readonly (readonly unknown[])[]) => Map<string, string>) | null = null;
    void import('@/lib/replay3d/overlays/drawnNames').then((m) => (named = m.drawnNames)).catch(() => undefined);
    const t = setInterval(() => {
      const s = st.current;
      const held = s.held;
      const scene = s.scenes[s.active];
      if (!held?.frames.length || document.hidden) return;
      const frames = held.frames as unknown[][];
      const npcName = (npc: number) => {
        try {
          return scene?.cache.npcTypes.load(npc).name ?? null;
        } catch {
          return null;
        }
      };
      const events = replayEvents(frames, { npcName, countOpening: false });
      const list = liveMoments(frames, events);
      const headMs = scene && s.started && scene.replay.frames.length ? playheadOf(scene) : null;
      seenRef.current = { list, n: momentsSeen(list, headMs).length };
      setMoments({ list, firstMs: Number(frames[0][0]), newestMs: Number(frames[frames.length - 1][0]), headMs });
      // Who is on screen now (the picture plays behind what is held), named only as the screen has named
      // them by then: Player Indicators' names (overlays/drawnNames) and death lines in the chat box.
      let upTo = frames.length;
      if (headMs != null) {
        const after = frames.findIndex((f) => Number(f[0]) > headMs);
        if (after > 0) upTo = after;
      }
      const shown = upTo < frames.length ? frames.slice(0, upTo) : frames;
      const deaths = replayDeaths(shown, { npcName, countOpening: false });
      const names = new Map<string, string>();
      const dead = new Set<string>();
      const recent = Number(shown[shown.length - 1][0]) - 20_000;
      for (const d of deaths) {
        if (d.key && d.name && d.npcId === -1) names.set(d.key, d.name);
        if (d.key && Number(shown[d.tick]?.[0]) >= recent) dead.add(d.key);
      }
      if (named) for (const [k, v] of named(shown)) names.set(k, v);
      const next = followChoices(shown, { key: scene?.me ?? 'me', name: initial.rsn }, names, dead);
      setFollows((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
    }, 1_500);
    return () => clearInterval(t);
  }, [initial.rsn]);

  // ── Seeking ───────────────────────────────────────────────────────────────────────────────────
  const seekMs = useCallback((ms: number) => {
    const s = st.current;
    const scene = s.scenes[s.active];
    if (!scene || !scene.replay.frames.length) return;
    const frames = scene.replay.frames;
    const first = frames[0][0] as number;
    const newest = frames[frames.length - 1][0] as number;
    const at = Math.max(first, Math.min(newest, ms));
    s.following = newest - at <= bufferTarget(s.jitter, s.lags, s.mode) + LIVE_BEHIND_MS;
    s.stallAt = 0;
    scene.playback.seek(timeOf(scene, Math.min(at, newest - (s.following ? bufferTarget(s.jitter, s.lags, s.mode) : 0))));
    if (!s.userPaused) scene.playback.play();
  }, []);
  const here = () => {
    const scene = st.current.scenes[st.current.active];
    return scene && scene.replay.frames.length ? playheadOf(scene) : null;
  };
  const step = (delta: number) => {
    const at = here();
    if (at != null) seekMs(at + delta);
  };
  const toMoment = (m: LiveMoment) => seekMs(m.ms - 3_000);
  const seenMoments = useMemo(() => momentsSeen(moments.list, moments.headMs), [moments.list, moments.headMs]);

  // ── Clip this ─────────────────────────────────────────────────────────────────────────────────
  const clipBusy = useRef(false);
  const clipThis = async () => {
    if (!signedIn) {
      setToast({ kind: 'signin' });
      return;
    }
    const at = here();
    if (at == null || clipBusy.current) return;
    clipBusy.current = true;
    try {
      const r = await clanFetch(`/api/live/${key}/clip`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ at, length: LIVE_CLIP_DEFAULT }) }).catch(() => null);
      const j = r ? ((await r.json().catch(() => null)) as { clip?: ClipMade; error?: string } | null) : null;
      if (j?.clip) {
        setToast({ kind: 'made', clip: j.clip, length: LIVE_CLIP_DEFAULT });
        setClipCount((n) => n + 1);
      } else setToast({ kind: 'error', error: j?.error ?? 'Could not clip that. Try again.' });
    } finally {
      clipBusy.current = false;
    }
  };

  // ── Theatre, full screen, picture in picture ─────────────────────────────────────────────────
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', on);
    // Picture in picture streams the stage's canvas into a hidden video: browsers without the video
    // PiP API (Firefox) or canvas capture don't get the button.
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void root.current?.requestFullscreen().catch(() => undefined);
  };
  const pipVideo = useRef<HTMLVideoElement>(null);
  const pipCanvas = useRef<HTMLCanvasElement | null>(null);
  const togglePip = async () => {
    const v = pipVideo.current;
    if (!v || !pipOk) return;
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture().catch(() => undefined);
      return;
    }
    if (!captureInto(v, st.current.active)) return;
    await v.play().catch(() => undefined);
    await v.requestPictureInPicture().catch(() => undefined);
  };
  /** Streams the given slot's canvas into the picture-in-picture video; false if it has none yet. */
  const captureInto = (v: HTMLVideoElement, slot: number) => {
    const canvas = root.current?.querySelector<HTMLCanvasElement>(`[data-slot="${slot}"] canvas`);
    if (!canvas) return false;
    if (pipCanvas.current === canvas && v.srcObject) return true;
    pipCanvas.current = canvas;
    v.srcObject = canvas.captureStream(30);
    return true;
  };
  // The little window shows a capture of the stage's own canvas, so that canvas keeps drawing; the
  // page covers it while the window is open (one picture on screen, drawn once).
  useEffect(() => {
    const v = pipVideo.current;
    if (!v) return;
    const enter = () => setPip(true);
    const leave = () => setPip(false);
    v.addEventListener('enterpictureinpicture', enter);
    v.addEventListener('leavepictureinpicture', leave);
    return () => {
      v.removeEventListener('enterpictureinpicture', enter);
      v.removeEventListener('leavepictureinpicture', leave);
    };
  }, []);
  // A new scene swapped in (a teleport): the window follows it rather than freezing on the old one.
  useEffect(() => {
    const v = pipVideo.current;
    if (!pip || !v) return;
    const id = requestAnimationFrame(() => {
      if (captureInto(v, active)) void v.play().catch(() => undefined);
    });
    return () => cancelAnimationFrame(id);
  }, [pip, active]);
  const popOut = () => {
    const w = window.open(`/live/${key}/chat`, `anvil-live-chat-${key}`, 'popup,width=380,height=640');
    if (w) setChatOut(true);
  };

  // ── Keys (wait while typing; the stage keeps its own arrows while it has focus) ───────────────
  const keysRef = useRef<(e: KeyboardEvent) => void>(() => undefined);
  const onKeys = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (e.defaultPrevented || (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable))) return;
    const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
    const a = liveKeyAction(digit ?? e.key, { shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
    if (!a) return;
    if (a.kind === 'seek' && el?.tagName === 'CANVAS') return;
    e.preventDefault();
    switch (a.kind) {
      case 'play':
        return togglePlay();
      case 'seek':
        return step(a.deltaMs);
      case 'live':
        return goLive();
      case 'moment': {
        const at = here();
        const m = at != null ? stepMoment(seenMoments, at, a.dir) : null;
        return m ? toMoment(m) : undefined;
      }
      case 'clip':
        return void clipThis();
      case 'fullscreen':
        return toggleFull();
      case 'theatre':
        return setTheatre((t) => !t);
      case 'pip':
        return void togglePip();
      case 'mute':
        return setSoundPrefs({ muted: !getSoundPrefs().muted });
      case 'camera':
        return a.camera === 'theirs' && !hasTheirs ? undefined : pickCamera(a.camera);
      case 'nextCamera':
        return pickCamera(nextCamera(camera, hasTheirs));
      case 'follow':
        return followIndex(a.index);
      case 'nextFollow': {
        const k = nextFollow(follows, followKey ?? follows[0]?.key ?? null);
        return k ? pickCamera('follow', k) : undefined;
      }
      case 'popout':
        return popOut();
      case 'help':
        return setHelp((h) => !h);
    }
  };
  useEffect(() => {
    keysRef.current = onKeys;
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => keysRef.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const started = new Date(initial.startedAt);
  // Stopped: the picture plays out what it holds first.
  const ended = ui.done || (over && !slots[0] && !slots[1]);
  const delay = delayLabel(Math.round(delayMs / 1000));
  // Ended: the last picture stays under the card, bare (no interface, plugin overlays or mouse).
  const endedRef = useRef(ended);
  useEffect(() => {
    endedRef.current = ended;
  }, [ended]);
  const pointerOn = useCallback(() => !endedRef.current, []);

  const following = follows.find((c) => c.key === (followKey ?? follows[0]?.key)) ?? null;
  const showRail = !theatre && !full;
  const hasStage = !ended && !!(slots[0] || slots[1]);
  const camPlace: 'header' | 'strip' | 'footer' | null = !hasStage ? null : full ? (midUp ? 'footer' : 'strip') : wide ? 'header' : 'strip';
  const cameraControls = (up: boolean) => (
    <>
      <CameraBar camera={camera} hasTheirs={hasTheirs} onPick={(c) => pickCamera(c)} />
      <FollowMenu
        open={followOpen}
        setOpen={setFollowOpen}
        list={follows}
        up={up}
        current={camera === 'follow' ? following : null}
        onPick={(k) => {
          pickCamera('follow', k);
          setFollowOpen(false);
        }}
      />
    </>
  );

  return (
    <div ref={root} className="fixed inset-0 z-40 flex flex-col bg-background text-foreground" data-testid="live-player" data-theatre={theatre ? '1' : undefined}>
      {/* Hidden: the stage's picture, streamed in for picture in picture. */}
      <video ref={pipVideo} muted playsInline className="hidden" aria-hidden />
      <header className={`relative z-30 flex shrink-0 items-center gap-2 border-b border-card-border bg-brown-dark px-2 ${full ? 'h-0 overflow-hidden border-0' : 'h-11'}`}>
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
        {host && <LiveHostBadge role={host.role} live={!ended && live} viewers={viewers} />}
        <span className="hidden text-xs text-text-muted sm:inline" data-testid="live-delay">
          {delay}
        </span>
        <ClanLink href="/replays/plugins" className="hidden text-xs text-text-muted hover:text-gold xl:inline" title="Ask for a RuneLite plugin to show in replays and streams">
          Request a plugin
        </ClanLink>
        {camPlace === 'header' && <span className="ml-auto flex items-center gap-2">{cameraControls(false)}</span>}
        {theatre && chatOut && (
          <span className="inline-flex items-center gap-1.5 text-xs text-text-muted max-md:hidden">
            <Icon name="link" size={13} />
            Chat is in its own window
          </span>
        )}
        {/* The host's badge carries the count. */}
        <span className={`ml-auto text-xs tabular-nums text-text-muted ${host ? 'invisible' : ''}`} data-testid="live-viewers">
          {viewers === 1 ? '1 watching' : `${viewers} watching`}
        </span>
        <SoundControls heardDefault={ownerHeard} />
        <LiveVoice streamKey={key} scene={() => st.current.scenes[st.current.active]} onKinds={host?.role === 'owner' ? setVoiceKinds : undefined} />
        <span aria-hidden className="mx-1 h-5 w-px bg-card-border max-sm:hidden" />
        <span className="flex items-center gap-1.5 max-sm:hidden">
          <SquareBtn label="Theatre (T)" on={theatre} onClick={() => setTheatre((t) => !t)} testid="live-theatre">
            <svg viewBox="0 0 24 24" width={15} height={15} fill="currentColor" aria-hidden>
              <path d="M3 6h18v12H3zm2 2v8h14V8z" />
            </svg>
          </SquareBtn>
          {pipOk && (
            <SquareBtn label="Picture in picture (P)" on={pip} onClick={() => void togglePip()} testid="live-pip">
              <svg viewBox="0 0 24 24" width={15} height={15} fill="currentColor" aria-hidden>
                <path d="M3 5h18v14H3zm2 2v10h14V7zm6 4h7v5h-7z" />
              </svg>
            </SquareBtn>
          )}
          <SquareBtn label="Full screen (F)" on={full} onClick={toggleFull} testid="live-full">
            <Icon name={full ? 'exitFullscreen' : 'fullscreen'} size={15} />
          </SquareBtn>
          <SquareBtn label="Keyboard shortcuts (?)" on={help} onClick={() => setHelp((h) => !h)} testid="live-keys">
            <Icon name="keyboard" size={15} />
          </SquareBtn>
        </span>
      </header>
      {host && !full && <LiveHostBar streamKey={key} host={host} ended={ended} voice={voiceKinds} onDelay={setDelayMs} />}
      {camPlace === 'strip' && (
        <div className="relative z-30 flex h-11 shrink-0 items-center gap-2 border-b border-card-border bg-brown-dark px-2" data-testid="live-camera-strip">
          {cameraControls(false)}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <main className="relative min-h-[240px] flex-1 overflow-hidden bg-black" data-testid="live-stage">
            {slots.map((w, i) =>
              w ? (
                <div key={w.n} data-slot={i} className={`absolute inset-0 isolate ${i === active ? '' : 'pointer-events-none opacity-0'}`} aria-hidden={i !== active}>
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
                    hud={!ended}
                    plugins={!ended}
                    pointer={pointerOn}
                    cameraKey={false}
                  />
                </div>
              ) : null,
            )}
            {pip && !ended && (
              <div className="absolute inset-0 z-[15] flex flex-col items-center justify-center gap-3 bg-black px-4 text-center" data-testid="live-pip-cover">
                <svg viewBox="0 0 24 24" width={28} height={28} fill="currentColor" aria-hidden className="text-white/40">
                  <path d="M3 5h18v14H3zm2 2v10h14V7zm6 4h7v5h-7z" />
                </svg>
                <p className="text-sm font-semibold text-white">Playing in picture-in-picture</p>
                <button
                  type="button"
                  onClick={() => void document.exitPictureInPicture().catch(() => undefined)}
                  className="rounded border border-card-border px-3 py-1.5 text-xs font-semibold text-white/80 hover:border-gold/50 hover:text-gold"
                >
                  Bring it back here
                </button>
              </div>
            )}
            {toast && !ended && <ClipToastCard toast={toast} rsn={initial.rsn} onClose={() => setToast(null)} onChange={setToast} />}
            {help && <LiveShortcuts onClose={() => setHelp(false)} />}
            {ended && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/85 px-4 text-center" data-testid="live-over">
                <p className="text-sm font-semibold text-white">{liveEndLine(initial.rsn, loggedOut)}</p>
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
            {!ended && !pip && ui.reconnecting && !ui.catching && (
              <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded bg-black/70 px-2 py-1 text-[11px] text-white/80" data-testid="live-reconnecting">
                Reconnecting…
              </div>
            )}
            {!ended && !pip && (ui.catching || (ui.waiting && !slots[0] && !slots[1])) && (
              <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded bg-black/70 px-2 py-1 text-[11px] text-white/80" data-testid="live-buffering">
                {ui.waiting && !slots[0] && !slots[1] ? `Starting soon: the stream shows with ${delay.toLowerCase()}.` : 'Catching up…'}
              </div>
            )}
          </main>

          {!ended && (slots[0] || slots[1]) && (
            <footer className="relative z-20 flex h-12 shrink-0 items-center gap-2.5 border-t border-card-border bg-brown-dark px-3" data-testid="live-controls">
              <button
                type="button"
                onClick={togglePlay}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-card-border text-white/80 hover:border-gold hover:text-gold"
                aria-label={ui.playing ? 'Pause' : 'Play'}
              >
                <Icon name={ui.playing ? 'pause' : 'play'} size={13} />
              </button>
              <button
                type="button"
                onClick={() => step(-LIVE_STEP_MS)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-card-border px-2.5 text-xs text-white/80 hover:border-gold hover:text-gold"
                aria-label="Back 10 seconds"
                title="Back 10 s (left arrow)"
                data-testid="live-back10"
              >
                <BackTen />
                10 s
              </button>
              <div
                ref={bar}
                role="slider"
                aria-label="Position in the last two minutes"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={0}
                tabIndex={0}
                className="relative mx-1 h-1.5 flex-1 cursor-pointer rounded-full bg-white/10"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  seekTo(e.clientX);
                }}
                onPointerMove={(e) => e.buttons === 1 && seekTo(e.clientX)}
              >
                <div ref={fill} className="absolute inset-y-0 left-0 rounded-full bg-gold" />
                {seenMoments.map((m) => {
                  const at = momentAt(m.ms, moments.firstMs, moments.newestMs);
                  return at == null ? null : (
                    <button
                      key={`${m.kind}:${m.ms}:${m.label}`}
                      type="button"
                      title={m.label}
                      aria-label={m.label}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={() => toMoment(m)}
                      className="absolute top-1/2 -translate-x-1/2 -translate-y-[calc(50%+9px)] p-1"
                      style={{ left: `${at * 100}%` }}
                      data-testid="live-moment"
                    >
                      <Diamond kind={m.kind} size={8} />
                    </button>
                  );
                })}
              </div>
              {ui.behind ? (
                <button type="button" onClick={goLive} className="rounded-md border border-gold/50 bg-gold/10 px-2.5 py-1.5 text-xs font-semibold text-gold hover:bg-gold/20" data-testid="live-go">
                  Go to live
                </button>
              ) : (
                <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-accent-red">
                  <span aria-hidden className="h-2.5 w-2.5 rounded-full bg-gold" />
                  Live
                </span>
              )}
              {ui.behind && <span className="hidden text-xs tabular-nums text-text-muted sm:inline">{ui.behindS} s behind</span>}
              <button
                type="button"
                onClick={() => void clipThis()}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-gold px-3 text-xs font-semibold text-brown-dark hover:bg-gold-light"
                title="Clip the last 30 s (C)"
                data-testid="live-clip"
              >
                <Icon name="scissors" size={13} />
                Clip this
              </button>
              {camPlace === 'footer' ? (
                <span className="flex items-center gap-2">{cameraControls(true)}</span>
              ) : (
                !full && (
                  <span className="max-md:hidden">
                    <HideChips value={hideChoices} onChange={setHideChoices} />
                  </span>
                )
              )}
            </footer>
          )}
        </div>
        {showRail && (
          <div className="hidden w-[330px] shrink-0 lg:block">
            <LiveRail streamKey={key} moments={seenMoments} newestMs={moments.headMs ?? moments.newestMs} onMoment={toMoment} clipCount={clipCount} onPopOut={popOut} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The stream's live voice (lib/voice/liveVoice): played with the picture on screen, behind the same
 * delay (the push server holds it back), and the track mixer. Apart from the player, which is untouched.
 */
function LiveVoice({ streamKey, scene, onKinds }: { streamKey: string; scene: () => ViewerScene | null; onKinds?: (kinds: LiveVoiceKind[]) => void }) {
  // Marks this tab as the stream's watch page, so the voice page can refuse it as "PC audio" (an echo).
  useEffect(() => {
    const md = navigator.mediaDevices as (MediaDevices & { setCaptureHandleConfig?: (c: { handle: string; permittedOrigins: string[]; exposeOrigin?: boolean }) => void }) | undefined;
    try {
      md?.setCaptureHandleConfig?.({ handle: liveCaptureHandle(streamKey), permittedOrigins: [location.origin], exposeOrigin: false });
    } catch {
      // Not supported, or set already.
    }
  }, [streamKey]);
  const voice = useLiveVoice(streamKey, {
    tapeMs: () => {
      const s = scene();
      return s && s.replay.frames.length ? playheadOf(s) : null;
    },
    playing: () => !!scene()?.playback.playing(),
    speed: () => scene()?.playback.speed() ?? 1,
  });
  // The voice kinds playing now, for the host bar's "Mic on" and "PC audio on".
  const kinds = [...new Set(voice.tracks.map((t) => t.kind))].filter((k): k is LiveVoiceKind => k === 'mic' || k === 'pc').sort().join(',');
  useEffect(() => onKinds?.(kinds ? (kinds.split(',') as LiveVoiceKind[]) : []), [kinds, onKinds]);
  return (
    <>
    <PcPublicNote streamKey={streamKey} />
    <TrackMixer
      voice={voice.tracks}
      direction="down"
      report={voice.tracks.length ? { streamKey } : null}
      at={() => {
        const s = scene();
        return s && s.replay.frames.length ? playheadOf(s) : null;
      }}
    />
    </>
  );
}

const noSubscribe = () => () => undefined;
/** A media query's answer, kept current (false on the server). */
function useMedia(query: string): boolean {
  const sub = useCallback(
    (on: () => void) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', on);
      return () => m.removeEventListener('change', on);
    },
    [query],
  );
  return useSyncExternalStore(sub, () => window.matchMedia(query).matches, () => false);
}
const pipSupported = () => !!document.pictureInPictureEnabled && typeof HTMLCanvasElement.prototype.captureStream === 'function';

/** Puts a scene's camera where the preset says: the streamer's own view, orbiting behind someone, or left where it is. */
function applyCamera(scene: ViewerScene, camera: LiveCamera, followKey: string | null) {
  if (camera === 'theirs' && scene.cam.recorded) {
    scene.cam.reset();
    scene.follow(scene.me);
    scene.cam.useRecorded();
    return;
  }
  scene.cam.free = true;
  if (camera === 'free') {
    scene.follow(null);
    return;
  }
  scene.cam.reset();
  scene.follow(followKey ?? scene.me);
}

function SquareBtn({ label, on = false, onClick, children, testid }: { label: string; on?: boolean; onClick: () => void; children: React.ReactNode; testid?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={on}
      data-testid={testid}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${on ? 'border-gold/60 text-gold' : 'border-card-border text-text-muted hover:border-gold/50 hover:text-gold'}`}
    >
      {children}
    </button>
  );
}

function BackTen() {
  return (
    <svg viewBox="0 0 24 24" width={14} height={14} fill="currentColor" aria-hidden>
      <path d="M12 4a8 8 0 1 1-7.9 9.3l2-.3A6 6 0 1 0 12 6v3L7 5l5-4z" />
    </svg>
  );
}

function CameraBar({ camera, hasTheirs, onPick }: { camera: LiveCamera; hasTheirs: boolean; onPick: (c: LiveCamera) => void }) {
  return (
    <span className="inline-flex h-8 shrink-0 overflow-hidden rounded-md border border-card-border text-xs" role="group" aria-label="Camera" data-testid="live-cameras">
      {LIVE_CAMERAS.map((c, i) => {
        const disabled = c === 'theirs' && !hasTheirs;
        return (
          <button
            key={c}
            type="button"
            disabled={disabled}
            onClick={() => onPick(c)}
            title={`${LIVE_CAMERA_LABELS[c]} (${i + 1})${disabled ? ': this stream recorded no camera' : ''}`}
            aria-pressed={camera === c}
            className={`px-2.5 transition-colors sm:px-3 disabled:opacity-40 ${i ? 'border-l border-card-border' : ''} ${camera === c ? 'bg-gold/15 text-gold' : 'text-white/75 hover:text-gold'}`}
          >
            {LIVE_CAMERA_LABELS[c]}
          </button>
        );
      })}
    </span>
  );
}

/** "Following Iron Tavi": the Who to follow menu (keys 1 to 9 with shift, Tab for the next). A custom menu, never a native select. */
function FollowMenu({
  open,
  setOpen,
  list,
  up = false,
  current,
  onPick,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  list: readonly FollowChoice[];
  /** Opens upward (from the control bar under the stage). */
  up?: boolean;
  current: FollowChoice | null;
  onPick: (key: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open, setOpen]);
  if (!list.length) return null;
  return (
    <div ref={box} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="inline-flex h-8 max-w-full items-center gap-2 rounded-md border border-card-border px-2.5 text-xs text-white/60 hover:border-gold/50"
        data-testid="live-follow"
      >
        {current ? 'Following' : 'Follow someone'}
        {current && <span className="min-w-0 truncate font-semibold text-foreground">{current.name}</span>}
        <Icon name="chevronDown" size={13} />
      </button>
      {open && (
        <div role="menu" className={`absolute left-0 z-20 w-60 rounded-lg border border-card-border bg-card-bg p-1.5 shadow-2xl ${up ? 'bottom-9' : 'top-9'}`} data-testid="live-follow-menu">
          <p className="px-2 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-text-muted">Who to follow</p>
          {list.map((c, i) => (
            <button
              key={c.key}
              type="button"
              role="menuitem"
              onClick={() => onPick(c.key)}
              className={`flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left text-[13px] hover:bg-white/[0.05] ${current?.key === c.key ? 'bg-gold/[0.08]' : ''} ${c.dead ? 'opacity-50' : ''}`}
            >
              <kbd className="inline-flex h-5 w-5 items-center justify-center rounded border border-card-border font-mono text-[10px] text-text-muted">{i + 1}</kbd>
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              <span className={`text-[11px] ${c.dead ? 'text-accent-red' : 'text-gold/80'}`}>{c.dead ? 'Dead' : c.role}</span>
            </button>
          ))}
          <div className="mt-1 flex items-center gap-2.5 border-t border-card-border px-2 pb-1 pt-2 text-[13px] text-text-muted">
            <kbd className="rounded border border-card-border px-1.5 font-mono text-[10px]">Tab</kbd>
            Next player
          </div>
        </div>
      )}
    </div>
  );
}

interface ClipMade {
  id: number;
  code: string;
  path: string;
  lengthS: number;
  at: string;
}
type ClipToast = { kind: 'made'; clip: ClipMade; length: LiveClipLength; busy?: boolean; error?: string; copied?: boolean } | { kind: 'error'; error: string } | { kind: 'signin' };

/** "Clipped the last 30 s": widen it to 45 or 60 s, copy its short link. */
function ClipToastCard({ toast, rsn, onClose, onChange }: { toast: ClipToast; rsn: string; onClose: () => void; onChange: (t: ClipToast) => void }) {
  const shell = 'absolute bottom-3 right-3 z-20 w-[330px] rounded-xl border border-card-border bg-card-bg p-3.5 shadow-2xl';
  if (toast.kind !== 'made') {
    return (
      <div className={shell} role="status" data-testid="live-clip-toast">
        <div className="flex items-start gap-3">
          <p className="flex-1 text-[13px] text-foreground">
            {toast.kind === 'signin' ? (
              <>
                <ClanLink href={`/login?return=${encodeURIComponent(typeof location !== 'undefined' ? location.pathname : '/live')}`} className="text-gold hover:underline">
                  Sign in
                </ClanLink>{' '}
                to clip this stream.
              </>
            ) : (
              toast.error
            )}
          </p>
          <button type="button" onClick={onClose} aria-label="Close" className="text-text-muted hover:text-foreground">
            <Icon name="cross" size={13} />
          </button>
        </div>
      </div>
    );
  }
  const url = `${typeof location !== 'undefined' ? location.origin : ''}${toast.clip.path}`;
  const relength = async (len: LiveClipLength) => {
    if (len === toast.length || toast.busy) return;
    onChange({ ...toast, busy: true, error: undefined });
    const r = await clanFetch(`/api/clips/code/${toast.clip.code}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ length: len }) }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as { clip?: ClipMade; error?: string } | null) : null;
    onChange(j?.clip ? { ...toast, clip: j.clip, length: len, busy: false } : { ...toast, busy: false, error: j?.error ?? 'Could not change it.' });
  };
  return (
    <div className={shell} role="status" data-testid="live-clip-toast">
      <div className="flex items-center gap-2.5">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded border border-accent-green/50 text-accent-green">
          <Icon name="check" size={14} />
        </span>
        <p className="flex-1 text-sm font-semibold">Clipped the last {toast.length} s</p>
        <button type="button" onClick={onClose} aria-label="Close" className="text-text-muted hover:text-foreground">
          <Icon name="cross" size={13} />
        </button>
      </div>
      <div className="mt-3 flex items-center gap-2 text-xs text-text-muted">
        Length
        <span className="inline-flex overflow-hidden rounded-md border border-card-border" role="group" aria-label="Clip length">
          {LIVE_CLIP_LENGTHS.map((len, i) => (
            <button
              key={len}
              type="button"
              disabled={toast.busy}
              onClick={() => void relength(len)}
              aria-pressed={toast.length === len}
              className={`px-2.5 py-1 ${i ? 'border-l border-card-border' : ''} ${toast.length === len ? 'bg-gold/15 text-gold' : 'text-foreground/80 hover:text-gold'}`}
            >
              {len} s
            </button>
          ))}
        </span>
        <span className="ml-auto tabular-nums">{toast.clip.at}</span>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate rounded-md border border-card-border bg-black/30 px-2.5 py-1.5 font-mono text-[11px] text-foreground/85" data-testid="live-clip-link">
          {url.replace(/^https?:\/\//, '')}
        </span>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(url).then(() => onChange({ ...toast, copied: true }));
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-gold/50 px-2.5 py-1.5 text-xs font-semibold text-gold hover:bg-gold/10"
        >
          <Icon name="link" size={12} />
          {toast.copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
      {toast.error && <p className="mt-2 text-xs text-accent-red">{toast.error}</p>}
      <p className="mt-2.5 text-[11px] leading-relaxed text-text-muted">
        {rsn} and their mods can trim or edit it. The link plays the clip, not the live stream.{' '}
        <ClanLink href="/replays#clipped" className="text-gold/80 hover:underline">
          Your clips
        </ClanLink>
      </p>
    </div>
  );
}

/** The ? list: the studio's Keyboard dialog look (components/studio/Shortcuts), the live page's keys. */
function LiveShortcuts({ onClose }: { onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="w-full max-w-2xl rounded-xl border border-card-border bg-card-bg p-5 shadow-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Keyboard shortcuts" data-testid="live-shortcuts">
        <div className="mb-3 flex items-center gap-3">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Keyboard</h2>
          <button type="button" aria-label="Close" className="ml-auto text-text-muted hover:text-foreground" onClick={onClose}>
            <Icon name="cross" size={14} />
          </button>
        </div>
        <dl className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
          {LIVE_SHORTCUTS.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[6.5rem_1fr] items-center border-b border-card-border/60 py-2 text-[13px]">
              <dt>
                <kbd className="rounded border border-card-border bg-black/30 px-1.5 py-0.5 font-mono text-[11px] text-gold">{k}</kbd>
              </dt>
              <dd className="text-foreground/85">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-[11px] text-text-muted">On the stage: drag to turn, scroll to zoom, double-click someone to follow them. Keys wait while you type in chat.</p>
      </div>
    </div>
  );
}
