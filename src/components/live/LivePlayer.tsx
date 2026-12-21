'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import ActionMenu from '@/components/ActionMenu';
import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import { useClanHref } from '@/lib/useClanPath';
import { compactCount } from '@/lib/contentViewLabels';
import Replay3DViewer, { warmSessionStretch, type ViewerScene } from '@/components/Replay3DViewer';
import SoundControls from '@/components/replay3d/SoundControls';
import HideChips from '@/components/replay3d/HideChips';
import { hiddenGroups, type HideChoice } from '@/lib/replay3d/privacy';
import PcPublicNote from '@/components/voice/PcPublicNote';
import TrackMixer from '@/components/voice/TrackMixer';
import { useLiveVoice } from '@/components/voice/useVoice';
import { Icon } from '@/components/studio/icons';
import LiveAvatar from '@/components/live/LiveAvatar';
import LiveFollowButton from '@/components/live/LiveFollowButton';
import { useNextStream } from '@/components/live/useNextStream';
import type { LiveWho } from '@/lib/liveViewerMeta';
import type { BroadcastEntry } from '@/lib/broadcast';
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
  debtBoost,
  debtStep,
  extendWait,
  frameMotion,
  LIVE_DEBT_BOOST_MAX,
  LIVE_DEBT_SEEK_MS,
  liveStatsNote,
  noteBatch,
  noteFrame,
  statsSummary,
  statsWindow,
  frameDiff,
  jitterSettle,
  jitterStalled,
  feedStalled,
  handoverDue,
  mountOverdue,
  remountWait,
  jitterStart,
  leavesAt,
  liveMove,
  mergeFeed,
  carryChat,
  feedDue,
  feedRevoked,
  LIVE_PUSH_WAKE_MS,
  pushStep,
  pushTake,
  trimFrom,
  type FeedBatchLike,
  type Jitter,
  type JitterMode,
  type LiveStatsWindow,
} from '@/lib/liveBuffer';
import { startLiveSocket, type PushBatch } from '@/lib/liveSocket';
import type { StreamFeed, StreamState } from '@/lib/liveStream';
import { delayLabel, LIVE_LEAD_MS, type FeedCursor } from '@/lib/liveStreamRules';
import type { Replay3D } from '@/lib/replay3d';
import { playheadOf, timeOf } from '@/lib/replay3d/sceneClock';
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
  livePath,
  momentAt,
  liveBarAt,
  liveBarMs,
  momentsSeen,
  nextCamera,
  nextFollow,
  stepMoment,
  type FollowChoice,
  type LiveCamera,
  type LiveClipLength,
  type LiveMoment,
} from '@/lib/liveViewerRules';

import type { LiveLayerSlots } from '@/components/liveLayer/slots';
import { PictureButton } from '@/components/spectate/PictureControls';
import { PictureColours, PortraitOverlay, PortraitSheetFor, usePortrait, useSpectateView, withHidden } from '@/components/spectate/SpectateView';
import StreamerPointer from '@/components/spectate/StreamerPointer';
import { spectateLine } from '@/lib/spectateRules';

import LiveHostBar, { LiveHostBadge, type LiveHost, type LiveVoiceKind } from './LiveHostBar';
import { InstantReplayButton, InstantReplayStage, InstantReplayStatus, useInstantReplay } from './InstantReplay';
import { LivePollOverlay } from './LivePolls';
import LiveRail, { Diamond, LIVE_REPORT_EVENT } from './LiveRail';
import { voiceOn } from '@/lib/voice/voiceDropped';
import { KEEP_END_GRACE_MS } from '@/lib/liveKeepRules';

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

type Slot = { n: number; data: Replay3D };
/** What Stats for nerds reads off the player's state (LiveStats). */
interface LiveStatsSource {
  scenes: [ViewerScene | null, ViewerScene | null];
  active: number;
  held: LooseReplay | null;
  jitter: Jitter;
  lags: number[];
  mode: JitterMode;
  stats: LiveStatsWindow;
  net: { push: boolean; ups: number; resyncs: number; lastBatchAt: number };
  stalls: number;
  jumps: number;
}
type Ui = { catching: boolean; reconnecting: boolean; behind: boolean; playing: boolean; done: boolean; waiting: boolean; behindS: number };

/**
 * A live stream on its watch page (/live/<key>): the rebuilt game, a few seconds behind the
 * streamer (plus their delay). Each batch comes over the push socket as it passes the delay (lib/liveSocket;
 * without one it polls the live feed about every 1.2 s for the ticks that came since: the server never
 * hands one newer than the delay) and is added to the replay already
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
  /** Who is streaming, for this viewer (lib/liveViewerMeta liveWho): picture, clan, follow. */
  who?: LiveWho | null;
  /** The Anvil layer's mount points (components/liveLayer/slots): stats, inspect, Catch me up, an embedded video. */
  layer?: LiveLayerSlots;
  /** Framed in another page (an event's broadcast, components/broadcast): picture only, no header, rail or voice. */
  embed?: boolean;
  /** Reached by the streamer's name (/live/<name>): when this stream ends the page moves to their next one by itself (useNextStream). */
  followName?: string | null;
  /** Everyone who has watched it (counted once a day each, lib/contentViews) and the most at once, beside the watching count. */
  views?: LiveViews | null;
  /** Event boards this streamer is on that this viewer may see (lib/broadcast): linked under the title. */
  boards?: readonly BroadcastEntry[];
  /** Under the player and the chat (the watch page's clips, more from this streamer, related lives); not in a frame or the Activity. */
  below?: React.ReactNode;
}

export interface LiveViews {
  total: number;
  peak: number;
}

/** "212 viewers so far, 40 at most": the stream's own stats beside its live count. Null before anyone. */
function viewsLine(v: LiveViews | null | undefined, watching: number): string | null {
  if (!v || v.total <= 0) return null;
  const peak = Math.max(v.peak, watching);
  return `${compactCount(v.total)} ${v.total === 1 ? 'viewer' : 'viewers'} so far${peak > 0 ? `, ${compactCount(peak)} at most` : ''}`;
}

/**
 * One player per stream: the same page handed a new stream (the streamer live again, at the same
 * /live/<name>) starts from nothing, never with the last stream's replay, interface or notices.
 */
export default function LivePlayer(props: LivePlayerProps) {
  return <StreamPlayer key={props.initial.key} {...props} />;
}

function StreamPlayer({ initial, onBack, signedIn = false, clipCount: initialClips = 0, host = null, who = null, layer, embed = false, followName = null, views = null, boards = [], below = null }: LivePlayerProps) {
  const key = initial.key;
  const sharePath = livePath(initial);
  const [camera, setCamera] = useState<LiveCamera>('theirs');
  const [followKey, setFollowKey] = useState<string | null>(null);
  const [followOpen, setFollowOpen] = useState(false);
  const [follows, setFollows] = useState<FollowChoice[]>([]);
  const [hasTheirs, setHasTheirs] = useState(true);
  const [theatre, setTheatre] = useState(embed);
  const [full, setFull] = useState(false);
  const [help, setHelp] = useState(false);
  // Stats for nerds (N, or under Picture): the buffer, the batches, the frames, and which of them is at fault.
  const [nerd, setNerd] = useState(false);
  // Picture in picture streams the stage's canvas into a hidden video: browsers without the video
  // PiP API (Firefox) or canvas capture don't get the button.
  const pipOk = useSyncExternalStore(noSubscribe, pipSupported, () => false);
  /** Picture in picture open: the page covers its own picture (it plays in the little window). */
  const [pip, setPip] = useState(false);
  // Where the camera controls sit, always off the game: the header (wide screens), a strip under it
  // (narrower), the control bar (full screen, where the header folds away).
  const wide = useMedia('(min-width: 1280px)');
  const midUp = useMedia('(min-width: 768px)');
  // Phones: Follow, Share and sound move under the picture (one copy at a time, so sound has one owner).
  const phone = useMedia('(max-width: 639px)');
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
  // Ended, on a page that follows the streamer by name: their next stream takes this one's place by itself.
  useNextStream(followName, initial.key, over);
  /** Over with the logout tab open: the card says they logged out. */
  const [loggedOut, setLoggedOut] = useState(false);
  const [sessionId, setSessionId] = useState(initial.sessionId);
  const [delayMs, setDelayMs] = useState(initial.delayMs);
  // The streamer's title (lib/replayTitle), as the page read it; the host bar changes it here when they rename.
  const [title, setTitle] = useState(initial.title ?? null);
  const [voiceKinds, setVoiceKinds] = useState<LiveVoiceKind[]>([]);
  const [ui, setUi] = useState<Ui>({ catching: false, reconnecting: false, behind: false, playing: false, done: initial.over, waiting: true, behindS: 0 });
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  // A phone held upright: the portrait layout (components/spectate), its own interface over a tall crop.
  const portrait = usePortrait() && !full;
  const portraitRef = useRef(portrait);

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
    /**
     * A new place's scene built while the old one still plays up to where they left it: swapped in by the frame
     * loop once the old picture reaches the new one's first tick, playing on from there (no wait to refill the
     * buffer from scratch, no frozen first frame).
     */
    pendingSlot: null as number | null,
    /** When the scene in pendingSlot was ready (lib/liveBuffer handoverDue: it goes on screen by then at the latest). */
    pendingSince: 0,
    /** The slot being built and since when (mountOverdue), and the builds that failed in a row (remountWait). */
    mountSlot: -1,
    mountSince: 0,
    mountFails: 0,
    remountTimer: 0 as ReturnType<typeof setTimeout> | 0,
    pumping: false,
    dirty: false,
    /** When ticks were last added to the scene, and the wait for the next run (lib/liveBuffer extendWait). */
    extendedAt: 0,
    extendTimer: 0 as ReturnType<typeof setTimeout> | 0,
    over: initial.over,
    n: 0,
    polls: 0,
    rejoin: false,
    prevNow: 0,
    prevHead: 0,
    debt: 0,
    /** Times the picture was moved on to keep to the clock or the edge (a jump the viewer sees). */
    jumps: 0,
    /** Drawn frames that held the picture or jumped it on (lib/liveBuffer frameMotion), all told. */
    uneven: 0,
    /** The speed the edge asked for last frame, before what makes a debt good (lib/liveBuffer debtBoost). */
    baseRate: 1,
    /** Stats for nerds (LiveStats): the link, the batches, how the picture's frames went. */
    net: { push: false, ups: 0, resyncs: 0, lastBatchAt: 0 },
    stats: statsWindow(),
    /** Unhooks the stats from the scene's frames (sceneReady). */
    unFrame: null as (() => void) | null,
    /** The camera preset and who it follows, put back on each new scene. */
    cam: { camera: 'theirs' as LiveCamera, followKey: null as string | null },
    /** An instant replay plays (components/live/InstantReplay): the speed it holds; the edge isn't followed. */
    replay: null as number | null,
  });

  const mount = useCallback((data: LooseReplay) => {
    const s = st.current;
    const slot = s.scenes[s.active] ? 1 - s.active : s.active;
    s.mounting = true;
    s.mountSlot = slot;
    s.mountSince = Date.now();
    const w: Slot = { n: ++s.n, data: { ...(data as unknown as Replay3D) } };
    setSlots((cur) => (slot === 0 ? [w, cur[1]] : [cur[0], w]));
  }, []);

  /** The pump, for its own wait to call again (a ref: a callback can't name itself). */
  const pumpLater = useRef<() => Promise<void>>(async () => undefined);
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
        // Playing with plenty ahead: the new ticks wait to be added with the next few (one long task, not one a tick).
        if (!restart && s.started && scene.playback.playing()) {
          const shown = scene.replay.frames;
          const lead = shown.length ? Number(shown[shown.length - 1][0]) - playheadOf(scene) : 0;
          const wait = extendWait(lead, Date.now() - s.extendedAt);
          if (wait > 0) {
            if (!s.extendTimer)
              s.extendTimer = setTimeout(() => {
                s.extendTimer = 0;
                void pumpLater.current();
              }, wait);
            break;
          }
        }
        s.extendedAt = Date.now();
        const ok = await scene.extend(held as unknown as Replay3D, d.dropped, d.added);
        if (!ok) {
          // Off the map built (a teleport, a raid's next room): a new scene from where they went.
          const fresh = held.frames.slice(held.frames.length - d.added);
          const from = leavesAt(fresh, scene.view.map.bounds) ?? (fresh[0]?.[0] as number | undefined) ?? -Infinity;
          // The ticks before the cut go with it as its lead: the plugin redraws keep what they showed across the new scene.
          s.held = assembleWindow([held], from, Infinity, -Infinity, true, LIVE_LEAD_MS) ?? held;
          mount(s.held);
          break;
        }
        if (restart) s.started = false;
      } while (s.dirty);
    } finally {
      s.pumping = false;
    }
  }, [mount]);
  useEffect(() => {
    pumpLater.current = pump;
  }, [pump]);
  useEffect(() => {
    const s = st.current;
    return () => clearTimeout(s.extendTimer || undefined);
  }, []);

  // The stream's batches: over the push socket as each passes the delay (lib/liveSocket), the feed asked now
  // and then beside it (it counts the viewer, reads live/over and fills what the socket missed); with no
  // socket, the feed about every 1.2 s (0.5 s at Low latency) while the tab shows, as before.
  useEffect(() => {
    const s = st.current;
    s.jitter = jitterStart(Date.now(), s.mode);
    const vid = viewerId();
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fails = 0;
    /** The socket is up (its room said hello), and when it last brought anything; when the feed was last asked. */
    let pushUp = false;
    let pushAt = 0;
    let askedAt = 0;
    /** A feed request is out: socket batches wait for it, so nothing lands out of order. */
    let asking = false;
    let askAgain = false;
    let queue: PushBatch[] = [];
    /** Batches held for a fill: applied after it either way (pushStep). */
    const filled = new WeakSet<PushBatch>();
    let closeSocket: (() => void) | null = null;
    const addBatches = (batches: FeedBatchLike[]) => {
      if (!batches.length) return;
      const held = s.held;
      const newest = held?.frames.length ? (held.frames[held.frames.length - 1][0] as number) : 0;
      const first = held?.frames.length ? (held.frames[0][0] as number) : 0;
      // A missing batch never stops the picture: it plays across the hole (lib/liveBuffer acceptFeed).
      const acc = acceptFeed(batches, held?.frames.length ? newest : null);
      if (!acc.take.length) return;
      s.net.lastBatchAt = Date.now();
      noteBatch(s.stats, s.net.lastBatchAt);
      // How late the newest tick came (a hole's batches excepted: their wait isn't the link's).
      const lastBatch = acc.take[acc.take.length - 1];
      if (!acc.holes.length && lastBatch.frames.length) s.lags = [...s.lags, Date.now() - Number(lastBatch.frames[lastBatch.frames.length - 1][0])].slice(-JITTER_SAMPLES);
      s.holes = [...s.holes.filter(([, to]) => to >= first), ...acc.holes];
      const scene = s.scenes[s.active];
      const cut = scene ? trimFrom(first, newest, playheadOf(scene)) : null;
      s.held = mergeFeed(held, acc.take, cut ?? -Infinity);
      void pump();
    };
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
        // Back from a hidden tab: the chatbox keeps what it had (the join's holds only what came since its key batch).
        s.held = carryChat(s.held, j.join);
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
      addBatches((j.batches ?? []) as FeedBatchLike[]);
    };
    /** One batch off the socket, in order after anything the feed brought. */
    const onPush = (b: PushBatch) => {
      pushAt = Date.now();
      if (document.hidden || s.over) return;
      if (asking || !s.held) {
        if (s.held || asking) queue.push(b);
        return;
      }
      if (pushStep(s.cursor, b, filled.has(b)) === 'fill') {
        // The batch before it never came by socket: the feed fills it first (it waits on a late one as the room does).
        filled.add(b);
        queue.push(b);
        ask();
        return;
      }
      const take = pushTake(b, s.cursor);
      if (take) {
        s.cursor = { seq: b.seq, after: take.frames[take.frames.length - 1][0] as number };
        addBatches([take]);
      } else if (s.cursor && b.seq > s.cursor.seq) s.cursor = { seq: b.seq, after: s.cursor.after };
      // The streamer's last batch: read the stream's state now, not at the next beat.
      if (b.end) ask();
    };
    const drain = () => {
      const q = queue;
      queue = [];
      for (const b of q) {
        if (asking) {
          queue.push(b);
          continue;
        }
        onPush(b);
      }
    };
    /** Asks the feed now (a fill, the socket up or down), not at the next beat. */
    const ask = () => {
      if (stop) return;
      if (asking) {
        askAgain = true;
        return;
      }
      clearTimeout(timer);
      void poll(true);
    };
    const poll = async (now = false) => {
      if (stop) return;
      if (document.hidden) {
        timer = setTimeout(poll, 500);
        return;
      }
      // The socket up: only at its beat (or when it went quiet); this wake asks nothing.
      const at = Date.now();
      if (!now && !fails && !s.rejoin && !feedDue({ pushUp, holding: !!s.held, quietMs: at - pushAt, sinceAskMs: at - askedAt, pollMs: s.mode.pollMs })) {
        timer = setTimeout(poll, LIVE_PUSH_WAKE_MS);
        return;
      }
      askedAt = at;
      if (s.rejoin) {
        s.rejoin = false;
        s.cursor = null;
        queue = [];
      }
      const qs = new URLSearchParams();
      if (s.cursor) {
        qs.set('seq', String(s.cursor.seq));
        qs.set('after', String(s.cursor.after));
      }
      // Counted at every beat while the socket is up (they are 15 s apart), else every few polls.
      if (vid && (pushUp || s.polls++ % LIVE_COUNT_EVERY === 0)) qs.set('v', vid);
      asking = true;
      const r = await clanFetch(`/api/live/${key}/feed?${qs}`, { cache: 'no-store' }).catch(() => null);
      const j = r?.ok ? ((await r.json().catch(() => null)) as StreamFeed | null) : null;
      asking = false;
      if (stop) return;
      // Not this viewer's to watch any more (removed from the clan, the stream narrowed, banned): the socket
      // goes and the picture stops, at once. No falling back to polling.
      if (r && feedRevoked(r.status, closeSocket != null)) {
        closeSocket?.();
        closeSocket = null;
        pushUp = false;
        queue = [];
        s.over = true;
        s.following = false;
        s.userPaused = true;
        s.scenes[s.active]?.playback.pause();
        setLive(false);
        setOver(true);
        return;
      }
      if (j) {
        fails = 0;
        onFeed(j);
      } else fails++;
      drain();
      // Stopped and played out: nothing more will come. A page following the streamer by name keeps the socket:
      // its room says when they go live again (useNextStream).
      if (s.over && (!s.cursor || (j?.batches && !j.batches.length && j.join === undefined))) {
        if (!followName) {
          closeSocket?.();
          closeSocket = null;
        }
        return;
      }
      if (askAgain) {
        askAgain = false;
        timer = setTimeout(() => void poll(true), 0);
        return;
      }
      const pace = pushUp ? LIVE_PUSH_WAKE_MS : s.mode.pollMs;
      timer = setTimeout(poll, fails ? Math.min(LIVE_POLL_MAX_BACKOFF_MS, s.mode.pollMs * 2 ** fails) : pace);
    };
    const openSocket = () => {
      if (closeSocket || stop || s.over) return;
      closeSocket = startLiveSocket(key, (u) => clanFetch(u, { cache: 'no-store' }), {
        up: (on) => {
          pushUp = on;
          s.net.push = on;
          if (on) s.net.ups++;
          pushAt = Date.now();
          // Up: catch up from the cursor over HTTP (what passed before the room had us). Down: back to polling now.
          ask();
        },
        batch: onPush,
        resync: () => {
          s.net.resyncs++;
          ask();
        },
        denied: ask,
      });
    };
    if (!initial.over) {
      void poll();
      openSocket();
    }
    // Back to a tab hidden a while: straight to the live edge, not minutes of catching up. A hidden tab
    // lets the socket go (nothing it brings would be shown) and opens it again on its return.
    const onVis = () => {
      const scene = s.scenes[s.active];
      if (document.hidden) {
        scene?.playback.pause();
        closeSocket?.();
        closeSocket = null;
        pushUp = false;
        s.net.push = false;
      } else if (!s.over) {
        s.rejoin = true;
        openSocket();
        ask();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop = true;
      clearTimeout(timer);
      closeSocket?.();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [key, initial.over, pump, followName]);

  /** Puts a built scene on screen; `atMs`: play straight on from there (a new place mid-stream), else wait for the buffer. */
  const activate = useCallback(
    (slot: number, atMs: number | null) => {
      const s = st.current;
      const scene = s.scenes[slot];
      s.pendingSlot = null;
      s.pendingSince = 0;
      if (!scene) return;
      s.mountSince = 0;
      s.mountFails = 0;
      const old = s.active;
      if (old !== slot && s.scenes[old]) {
        s.scenes[old]?.playback.pause();
        s.scenes[old] = null;
        setSlots((cur) => (old === 0 ? [null, cur[1]] : [cur[0], null]));
      }
      s.active = slot;
      setActive(slot);
      // Each drawn frame: how far it moved the picture against the time it took (Stats for nerds).
      s.unFrame?.();
      let prevAt = 0;
      let prevMs = 0;
      const pb = scene.playback;
      s.unFrame = pb.onFrame((ms) => {
        const at = Date.now();
        if (prevAt && pb.playing()) {
          const m = frameMotion(ms - prevMs, at - prevAt, pb.speed());
          if (m === 'held' || m === 'jump') s.uneven++;
          noteFrame(s.stats, at, at - prevAt, m);
        }
        prevAt = at;
        prevMs = ms;
      });
      s.mounting = false;
      setHasTheirs(!!scene.cam.recorded);
      applyCamera(scene, st.current.cam.camera, st.current.cam.followKey);
      if (atMs != null) {
        pb.seek(timeOf(scene, atMs));
        pb.play();
        s.started = true;
        s.stallAt = 0;
      } else {
        s.started = false;
      }
      void pump();
    },
    [pump],
  );

  const sceneReady = useCallback(
    (slot: number, scene: ViewerScene | null) => {
      const s = st.current;
      s.scenes[slot] = scene;
      if (!scene) return;
      scene.playback.pause();
      const old = s.scenes[s.active];
      // Mid-stream (a teleport, an instance entered): the old picture plays on to where they left, then this one
      // carries on from there (the frame loop swaps them). Paused, an instant replay or a join: on screen now.
      if (old && s.active !== slot && s.started && !s.userPaused && s.replay == null && s.following) {
        s.pendingSlot = slot;
        s.pendingSince = Date.now();
        return;
      }
      activate(slot, null);
    },
    [activate],
  );
  /**
   * A scene that couldn't be built (a throw while drawing it, its game data not loading) or took too long: dropped,
   * and built again after a wait from the newest ticks held (so the picture comes back at the live edge). The old
   * picture, if any, plays on meanwhile; never left waiting on a scene that won't come ("Catching up" for good).
   */
  const sceneFailed = useCallback(
    (slot: number) => {
      const s = st.current;
      if (!s.mounting || s.mountSlot !== slot) return;
      s.mounting = false;
      s.mountSince = 0;
      s.mountSlot = -1;
      if (s.pendingSlot === slot) {
        s.pendingSlot = null;
        s.pendingSince = 0;
      }
      s.scenes[slot] = null;
      if (s.active === slot) s.started = false;
      setSlots((cur) => (slot === 0 ? [null, cur[1]] : [cur[0], null]));
      s.mountFails++;
      if (s.remountTimer) clearTimeout(s.remountTimer);
      s.remountTimer = setTimeout(() => {
        const t = st.current;
        t.remountTimer = 0;
        if (!t.mounting && t.held) mount(t.held);
      }, remountWait(s.mountFails));
    },
    [mount],
  );
  useEffect(
    () => () => {
      const t = st.current.remountTimer;
      if (t) clearTimeout(t);
    },
    [],
  );
  const onFailed0 = useCallback(() => sceneFailed(0), [sceneFailed]);
  const onFailed1 = useCallback(() => sceneFailed(1), [sceneFailed]);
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
      // A build that never finishes is given up (built again from the newest ticks).
      if (s.mounting && s.pendingSlot == null && mountOverdue(s.mountSince, now)) sceneFailed(s.mountSlot);
      if (s.pendingSlot != null) {
        const next = s.scenes[s.pendingSlot];
        const nextFirst = next?.replay.frames.length ? (next.replay.frames[0][0] as number) : null;
        const oldHead = scene?.replay.frames.length ? playheadOf(scene) : null;
        const atEdge = !scene || !scene.playback.playing();
        const due = handoverDue(s.pendingSince, now);
        if (next && nextFirst != null && (oldHead == null || oldHead >= nextFirst || atEdge || due)) {
          activate(s.pendingSlot, Math.max(nextFirst, oldHead ?? nextFirst));
          return;
        }
        // Waited its longest with nothing to play from: on screen anyway, waiting for the buffer like a join.
        if (due) {
          if (next) activate(s.pendingSlot, null);
          else sceneFailed(s.pendingSlot);
          return;
        }
      }
      if (!scene || !scene.replay.frames.length) return;
      const pb = scene.playback;
      const frames = scene.replay.frames;
      const newest = frames[frames.length - 1][0] as number;
      let head = playheadOf(scene);
      let playing = pb.playing();
      s.jitter = jitterSettle(s.jitter, now, s.mode);
      const target = bufferTarget(s.jitter, s.lags, s.mode);
      if (s.replay == null && !s.following && !s.userPaused && newest - head <= target) s.following = true;
      if (s.following && !s.userPaused) {
        if (s.started && !playing && !s.stallAt) {
          s.stallAt = now;
          s.stalls++;
          // Only the feed running dry grows the buffer (lib/liveBuffer feedStalled), not a scene being built.
          const held = s.held?.frames;
          if (feedStalled(held?.length ? (held[held.length - 1][0] as number) : null, newest, s.mounting)) s.jitter = jitterStalled(s.jitter, now, s.mode);
        }
        const m = liveMove({ playheadMs: head, newestMs: newest, playing, targetMs: target, started: s.started });
        if (m.kind === 'play' || m.kind === 'skip') {
          if (m.kind === 'skip') s.jumps++;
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
      // What it owes is counted both ways against the speed the edge asked for (the boost on top pays it
      // back) and made good by playing faster for a moment, not by a jump (lib/liveBuffer debtStep).
      const edge = s.following && !s.userPaused && playing;
      if (edge && s.prevNow) {
        s.debt = debtStep(s.debt, (now - s.prevNow) * s.baseRate - (head - s.prevHead));
        if (s.debt > LIVE_DEBT_SEEK_MS) {
          s.jumps++;
          pb.seek(timeOf(scene, head + s.debt));
          head += s.debt;
          s.debt = 0;
        }
      } else s.debt = 0;
      s.prevNow = now;
      s.prevHead = head;
      // Behind the buffer: a little faster until caught up; the viewer's own scrubbing plays at real speed.
      s.baseRate = edge ? catchUpRate(newest - head, target, s.mode.catchUpMax) : 1;
      const rate = s.replay ?? (edge ? Math.min(Math.max(s.mode.catchUpMax, 1 + LIVE_DEBT_BOOST_MAX), s.baseRate + debtBoost(s.debt)) : 1);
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
      // Full at the live edge; behind it, a fixed two-minute scale anchored at the edge (liveBarAt).
      if (fill.current) fill.current.style.width = `${liveBarAt(head, newest, !next.behind) * 100}%`;
      // For checks: how far behind the game the picture is, the buffer, the stalls so far.
      if (root.current && now - lastAttr > 250) {
        lastAttr = now;
        root.current.dataset.lag = String(Math.round(now - head));
        root.current.dataset.head = String(Math.round(head));
        root.current.dataset.target = String(target);
        root.current.dataset.edge = String(Math.round(now - newest));
        root.current.dataset.stalls = String(s.stalls);
        root.current.dataset.jumps = String(s.jumps);
        root.current.dataset.uneven = String(s.uneven);
        root.current.dataset.fps = String(Math.round(pb.stats().fps));
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [activate, sceneFailed]);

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
    const at = liveBarMs((clientX - r.left) / r.width, newest, first);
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
  // The Anvil layer reads the tape lazily (components/liveLayer): what is held, the picture's game time, a seek.
  const layerAttach = layer?.attach;
  useEffect(() => {
    if (!layerAttach) return;
    return layerAttach({
      frames: () => (st.current.held?.frames ?? []) as unknown[][],
      looks: () => st.current.held?.looks,
      headMs: () => {
        const s = st.current;
        const scene = s.scenes[s.active];
        return scene && s.started && scene.replay.frames.length ? playheadOf(scene) : null;
      },
      seek: seekMs,
      npcName: (id) => {
        try {
          return st.current.scenes[st.current.active]?.cache.npcTypes.load(id).name ?? null;
        } catch {
          return null;
        }
      },
    });
  }, [layerAttach, seekMs]);
  const seenMoments = useMemo(() => momentsSeen(moments.list, moments.headMs), [moments.list, moments.headMs]);

  // ── Clip this ─────────────────────────────────────────────────────────────────────────────────
  const clipBusy = useRef(false);
  const clipThis = async (atMs?: number) => {
    if (!signedIn) {
      setToast({ kind: 'signin' });
      return;
    }
    const at = atMs ?? here();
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

  // ── Instant replay (components/live/InstantReplay): the last kill or death from what is held ────
  const replay = useInstantReplay({
    scene: () => st.current.scenes[st.current.active],
    headMs: here,
    firstMs: () => {
      const sc = st.current.scenes[st.current.active];
      return sc && sc.replay.frames.length ? Number(sc.replay.frames[0][0]) : null;
    },
    following: () => st.current.following,
    hold: (speed) => {
      const s = st.current;
      s.replay = speed;
      if (speed != null) {
        s.following = false;
        s.userPaused = false;
        s.stallAt = 0;
      }
    },
    seekGame: (ms) => {
      const sc = st.current.scenes[st.current.active];
      if (!sc) return;
      sc.playback.seek(timeOf(sc, ms));
      sc.playback.play();
    },
    goLive: () => goLive(),
    restoreCamera: () => {
      const sc = st.current.scenes[st.current.active];
      if (sc) applyCamera(sc, st.current.cam.camera, st.current.cam.followKey);
    },
    clip: (at) => void clipThis(at),
    startedAt: initial.startedAt,
    hasTheirs,
    moments: seenMoments,
  });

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
      case 'stats':
        return setNerd((n) => !n);
      case 'replay':
        return replay.toggle();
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
  // Portrait: the recorded mouse belongs to the player's landscape window, not the tall crop.
  useEffect(() => {
    portraitRef.current = portrait;
  }, [portrait]);
  const pointerOn = useCallback(() => !endedRef.current && !portraitRef.current, []);
  // The viewer's picture (components/spectate): settings applied to the scene, the portrait crop and interface.
  const activeScene = useCallback(() => st.current.scenes[st.current.active], []);
  const view = useSpectateView(activeScene, { portrait, phone, followCrop: camera === 'theirs' });
  const shownHide = useMemo(() => withHidden(hideSet, view.hiddenGroups), [hideSet, view.hiddenGroups]);

  const following = follows.find((c) => c.key === (followKey ?? follows[0]?.key)) ?? null;
  const showRail = !theatre && !full;
  // The watch page (a streaming-site page: the picture, the title and streamer under it, the chat beside it, more below). In a frame, the Activity or full screen it stays the one full-window player.
  const flow = !embed && !onBack && !full;
  const hasStage = !ended && !!(slots[0] || slots[1]);
  const camPlace: 'header' | 'strip' | 'footer' | null = !hasStage ? null : full ? (midUp ? 'footer' : 'strip') : wide && !embed ? 'header' : 'strip';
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

  const moreMenu = (
    <ActionMenu
      ariaLabel="More"
      triggerClassName="inline-flex h-8 w-8 items-center justify-center rounded-md border border-card-border text-text-muted hover:border-gold/50 hover:text-gold"
      label={
        <svg viewBox="0 0 24 24" width={15} height={15} fill="currentColor" aria-hidden>
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      }
      items={[
        { label: 'Keyboard shortcuts', onClick: () => setHelp((h) => !h) },
        { label: 'Ask for a RuneLite plugin to show', onClick: () => window.open('/replays/plugins', '_blank', 'noopener') },
        ...(signedIn && showRail && host?.role !== 'owner' ? [{ label: 'Report this stream', separatorBefore: true, variant: 'danger' as const, onClick: () => window.dispatchEvent(new Event(LIVE_REPORT_EVENT)) }] : []),
      ]}
    />
  );
  const statePill =
    !ended && live ? (
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded bg-accent-red px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white" data-testid="live-pill">
        <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
        Live
      </span>
    ) : (
      <span className="shrink-0 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted" data-testid="live-ended">
        {ended ? 'Ended' : 'Ending'}
      </span>
    );

  return (
    <div ref={root} className={flow ? 'bg-background text-foreground' : 'fixed inset-0 z-40 flex flex-col bg-background text-foreground'} data-testid="live-player" data-flow={flow ? '1' : undefined} data-theatre={theatre ? '1' : undefined}>
      {/* Hidden: the stage's picture, streamed in for picture in picture. */}
      <video ref={pipVideo} muted playsInline className="hidden" aria-hidden />
      <PictureColours v={view} />
      <header className={`relative z-30 flex shrink-0 items-center gap-2 border-b border-card-border bg-brown-dark px-2 sm:gap-3 ${full || embed || (portrait && hasStage) ? 'h-0 overflow-hidden border-0' : flow ? 'h-12' : 'h-14'}`} data-testid="live-header">
        {onBack ? (
          <button type="button" onClick={onBack} className="inline-flex h-8 items-center gap-1.5 rounded px-2 text-xs text-text-muted hover:bg-white/[0.05] hover:text-foreground" title="What’s on">
            <Icon name="back" size={15} />
            <span className="max-lg:hidden">What’s on</span>
          </button>
        ) : (
          <ClanLink href="/live" className="inline-flex h-8 items-center gap-1.5 rounded px-2 text-xs text-text-muted hover:bg-white/[0.05] hover:text-foreground" title="Live now">
            <Icon name="back" size={15} />
            <span className={flow ? '' : 'max-lg:hidden'}>{flow ? 'Watch' : 'Live now'}</span>
          </ClanLink>
        )}
        {flow && (
          <div className="flex min-w-0 items-center gap-2" data-testid="live-flow-state">
            {statePill}
            <span className="truncate text-xs text-text-muted max-sm:hidden" data-testid="live-delay">
              {[delay, host || ended ? null : viewers === 1 ? '1 watching' : `${viewers} watching`].filter(Boolean).join(', ')}
            </span>
          </div>
        )}
        {!flow && (
          <>
        <LiveAvatar name={initial.rsn} avatar={who?.avatar} rankIcon={who?.rankIcon} size={34} className="max-sm:hidden" />
        <div className="min-w-0 max-sm:flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="min-w-0 truncate text-[15px] font-semibold leading-tight">
              {!layer?.video && <span className="font-normal text-text-muted max-sm:hidden">Spectate </span>}
              {initial.rsn}
              {title && (
                <span className="ml-2 font-normal text-foreground/80" data-testid="live-title">
                  {title}
                </span>
              )}
            </h1>
            {!ended && live ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded bg-accent-red px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white" data-testid="live-pill">
                <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                Live
              </span>
            ) : (
              <span className="shrink-0 rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted" data-testid="live-ended">
                {ended ? 'Ended' : 'Ending'}
              </span>
            )}
            <BetaTag />
          </div>
          <p className="flex min-w-0 items-center gap-1.5 truncate text-xs leading-tight text-text-muted">
            {who?.clan && (
              <ClanLink href={`/c/${who.clan.slug}`} className="shrink-0 hover:text-gold" title={`${who.clan.name} on Anvil`}>
                {who.clan.name}
                <span className="max-sm:hidden">,</span>
              </ClanLink>
            )}
            <span className="truncate max-sm:hidden lg:hidden" data-testid="live-delay">
              {[who?.clan ? delay.toLowerCase() : delay, host || ended ? null : viewers === 1 ? '1 watching' : `${viewers} watching`].filter(Boolean).join(', ')}
            </span>
            {/* What Spectate is, plainly (lib/spectateRules): the game only, no camera, no voice. Not on a page with their own video. */}
            {!layer?.video && (
              <span className="hidden truncate lg:inline" data-testid="spectate-line">
                {spectateLine(initial.rsn)}
              </span>
            )}
          </p>
        </div>
          </>
        )}
        <span className={`hidden shrink-0 items-center gap-1.5 rounded-full border border-card-border px-2.5 py-0.5 text-xs text-text-muted ${flow ? '' : 'lg:inline-flex'}`}>
          {[delay, host || ended ? null : viewers === 1 ? '1 watching' : `${viewers} watching`, viewsLine(views, viewers)].filter(Boolean).join(', ')}
        </span>
        {host && <LiveHostBadge role={host.role} live={!ended && live} viewers={viewers} />}
        {layer?.header}
        {camPlace === 'header' && !layer?.hideControls && <span className="ml-2 flex items-center gap-2">{cameraControls(false)}</span>}
        {theatre && chatOut && (
          <span className="inline-flex items-center gap-1.5 text-xs text-text-muted max-md:hidden">
            <Icon name="link" size={13} />
            Chat is in its own window
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          {phone ? null : (
            <>
              {!flow && who && !who.own && <LiveFollowButton target={{ key }} initial={who.follow} signedIn={signedIn} compact={!midUp} />}
              {!flow && <ShareButton path={host?.path ?? sharePath} />}
              {!layer?.hideControls && <SoundControls />}
            </>
          )}
          {/* Voice is dropped (lib/voice/voiceDropped): Spectate has no voice. */}
          {!embed && voiceOn() && <LiveVoice streamKey={key} scene={() => st.current.scenes[st.current.active]} onKinds={host?.role === 'owner' ? setVoiceKinds : undefined} />}
          <span aria-hidden className="mx-0.5 h-5 w-px bg-card-border max-sm:hidden" />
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
          </span>
          {!flow && moreMenu}
        </span>
      </header>
      {host && !full && !embed && <LiveHostBar streamKey={key} host={host} ended={ended} voice={voiceKinds} onDelay={setDelayMs} onTitle={setTitle} />}
      {camPlace === 'strip' && (
        <div className="relative z-30 flex h-11 shrink-0 items-center gap-2 border-b border-card-border bg-brown-dark px-2" data-testid="live-camera-strip">
          {cameraControls(false)}
        </div>
      )}

      <div className={`flex ${flow ? 'mx-auto w-full max-w-[1760px] lg:gap-4 lg:px-5 lg:pt-4' : 'min-h-0 flex-1'} ${showRail ? 'max-lg:flex-col' : ''}`}>
        <div className={`flex min-w-0 flex-col ${showRail ? 'max-lg:flex-none lg:flex-1' : 'flex-1'}`}>
          <main
            className={`relative overflow-hidden bg-black ${portrait && hasStage ? 'h-[50vh] min-h-[300px] shrink-0' : flow ? 'aspect-video w-full shrink-0 lg:max-h-[74dvh]' : showRail ? 'max-lg:aspect-video max-lg:max-h-[45vh] lg:min-h-[240px] lg:flex-1' : 'min-h-[240px] flex-1'}`}
            data-testid="live-stage"
            data-picture-stage=""
          >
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
                    onFailed={i === 0 ? onFailed0 : onFailed1}
                    hide={shownHide}
                    hud={!ended && view.recordedHud}
                    fillFrame={portrait}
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
            {!ended && !pip && <InstantReplayStage r={replay} />}
            {!ended && !pip && <LivePollOverlay streamKey={key} />}
            {portrait && hasStage && (
              <PortraitOverlay
                v={view}
                rsn={initial.rsn}
                camera={camera === 'theirs' ? 'Camera follows' : camera === 'follow' ? `Following ${following?.name ?? 'someone'}` : 'Free camera'}
                back={
                  onBack ? (
                    <button type="button" onClick={onBack} aria-label="What’s on" className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white">
                      <Icon name="back" size={16} />
                    </button>
                  ) : (
                    <ClanLink href="/live" aria-label="Live now" className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white">
                      <Icon name="back" size={16} />
                    </ClanLink>
                  )
                }
              />
            )}
            {toast && !ended && <ClipToastCard toast={toast} rsn={initial.rsn} onClose={() => setToast(null)} onChange={setToast} />}
            {help && <LiveShortcuts onClose={() => setHelp(false)} />}
            {nerd && !ended && !pip && <LiveStats st={st} live={live} onClose={() => setNerd(false)} />}
            {ended && <EndedCard streamKey={key} rsn={initial.rsn} title={title} who={who} signedIn={signedIn} loggedOut={loggedOut} started={started} sessionId={sessionId} />}
            {!ended && !pip && ui.reconnecting && !ui.catching && (
              <StageNote testid="live-reconnecting" tone="warn">
                Reconnecting. The picture carries on from where it was.
              </StageNote>
            )}
            {!ended && !pip && ui.waiting && !slots[0] && !slots[1] && (
              <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 px-6 text-center" data-testid="live-buffering">
                <LiveAvatar name={initial.rsn} avatar={who?.avatar} rankIcon={who?.rankIcon} size={56} />
                <p className="text-sm font-semibold text-white">Building {initial.rsn}’s game</p>
                <p className="max-w-xs text-xs text-text-muted">The stream shows {delay.toLowerCase()}, so it starts a moment after you arrive.</p>
                <span aria-hidden className="h-1 w-40 overflow-hidden rounded-full bg-white/10">
                  <span className="block h-full w-1/3 animate-pulse rounded-full bg-gold/70" />
                </span>
              </div>
            )}
            {!ended && !pip && ui.catching && !(ui.waiting && !slots[0] && !slots[1]) && <StageNote testid="live-buffering">Catching up…</StageNote>}
            {!ended && layer?.stage}
          </main>
          {!ended && layer?.underStage}
          {portrait && hasStage && <PortraitSheetFor v={view} />}

          {!ended && (slots[0] || slots[1]) && !layer?.hideControls && (
            <footer className="relative z-20 shrink-0 border-t border-card-border bg-brown-dark px-3 pb-2 pt-1.5" data-testid="live-controls">
              <div
                ref={bar}
                role="slider"
                aria-label="Position in the last two minutes"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={0}
                tabIndex={0}
                className="group relative mb-2 h-1.5 cursor-pointer rounded-full bg-white/10 hover:h-2"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  seekTo(e.clientX);
                }}
                onPointerMove={(e) => e.buttons === 1 && seekTo(e.clientX)}
              >
                <div ref={fill} className="absolute inset-y-0 left-0 rounded-full bg-gold">
                  {/* The playhead knob, as on any video player: shown on hover and while dragging. */}
                  <span aria-hidden className="absolute right-0 top-1/2 h-3 w-3 -translate-y-1/2 translate-x-1/2 scale-0 rounded-full bg-gold shadow transition-transform group-hover:scale-100 group-active:scale-100" />
                </div>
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
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-card-border text-foreground/85 hover:border-gold hover:text-gold"
                  aria-label={ui.playing ? 'Pause' : 'Play'}
                >
                  <Icon name={ui.playing ? 'pause' : 'play'} size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => step(-LIVE_STEP_MS)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-card-border px-2.5 text-xs text-foreground/85 hover:border-gold hover:text-gold"
                  aria-label="Back 10 seconds"
                  title="Back 10 s (left arrow)"
                  data-testid="live-back10"
                >
                  <BackTen />
                  10 s
                </button>
                {replay.phase === 'playing' ? (
                  <InstantReplayStatus r={replay} />
                ) : ui.behind ? (
                  <button type="button" onClick={goLive} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gold/50 px-2.5 text-xs font-semibold text-gold hover:bg-gold/10" data-testid="live-go">
                    Go to live
                    <span className="font-normal tabular-nums text-text-muted max-sm:hidden">{ui.behindS} s behind</span>
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-[#ee8075]">
                    <span aria-hidden className="h-2 w-2 rounded-full bg-accent-red" />
                    Live
                  </span>
                )}
                <span className="ml-auto flex items-center gap-2">
                  {camPlace === 'footer' && <span className="flex items-center gap-2">{cameraControls(true)}</span>}
                  <InstantReplayButton r={replay} />
                  {!full && <HideMenu value={hideChoices} onChange={setHideChoices} />}
                  {!portrait && (
                    <PictureButton
                      rsn={initial.rsn}
                      settings={view.settings}
                      state={view.picture}
                      extra={
                        <button type="button" onClick={() => setNerd((n) => !n)} className="mt-3 inline-flex h-8 items-center text-[13px] text-foreground/85 hover:text-gold" data-testid="live-stats-toggle">
                          {nerd ? 'Hide stats for nerds' : 'Stats for nerds'}
                          <kbd className="ml-2 rounded border border-card-border bg-black/30 px-1 font-mono text-[10px] text-text-muted">N</kbd>
                        </button>
                      }
                    />
                  )}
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
                </span>
              </div>
            </footer>
          )}
          {phone && !full && (
            <div className="flex shrink-0 items-center gap-2 border-t border-card-border bg-brown-dark px-3 py-2" data-testid="live-phone-actions">
              {!flow && who && !who.own && <LiveFollowButton target={{ key }} initial={who.follow} signedIn={signedIn} compact />}
              {!flow && <ShareButton path={host?.path ?? sharePath} />}
              <SoundControls align="left" className="ml-auto" />
            </div>
          )}
          {flow && (
            <StreamBar
              title={title}
              rsn={initial.rsn}
              who={who}
              signedIn={signedIn}
              streamKey={key}
              watchLine={[delay, host || ended ? null : viewers === 1 ? '1 watching' : `${viewers} watching`, viewsLine(views, viewers)].filter(Boolean).join(', ')}
              startedAtMs={started.getTime()}
              live={!ended && live}
              clipCount={clipCount}
              boards={boards}
              share={<ShareButton path={host?.path ?? sharePath} />}
              more={moreMenu}
            />
          )}
        </div>
        {showRail && (
          <div className={`flex w-full flex-col max-lg:border-t max-lg:border-card-border ${flow ? 'max-lg:h-[min(52dvh,420px)] lg:relative lg:w-[340px] lg:shrink-0 lg:overflow-hidden lg:rounded-xl lg:border lg:border-card-border' : 'min-h-0 max-lg:flex-1 lg:w-[330px] lg:shrink-0'}`} data-testid="live-rail-box">
            <div className={flow ? 'min-h-0 flex-1 lg:absolute lg:inset-0' : 'min-h-0 flex-1'}>
              <LiveRail streamKey={key} moments={seenMoments} newestMs={moments.headMs ?? moments.newestMs} onMoment={toMoment} clipCount={clipCount} onPopOut={popOut} extraTabs={ended ? undefined : layer?.railTabs} initialExtra={layer?.railInitialTab} />
            </div>
            {/* Streamers belong on their own platform (lib/spectateRules): the way to link a channel. */}
            {!phone && host?.role !== 'owner' && !layer?.video && <StreamerPointer compact className="m-2 max-lg:hidden lg:border-l lg:border-card-border" />}
          </div>
        )}
      </div>
      {flow && below && <div className="mx-auto w-full max-w-[1760px] px-3 pb-10 pt-6 lg:px-5">{below}</div>}
    </div>
  );
}

/** Under the picture (the watch page): the title, who is streaming with Follow, the count, and Share, Clips and More. */
function StreamBar({
  title,
  rsn,
  who,
  signedIn,
  streamKey,
  watchLine,
  startedAtMs,
  live,
  clipCount,
  boards,
  share,
  more,
}: {
  title: string | null;
  rsn: string;
  who: LiveWho | null;
  signedIn: boolean;
  streamKey: string;
  watchLine: string;
  startedAtMs: number;
  live: boolean;
  clipCount: number;
  boards: readonly BroadcastEntry[];
  share: React.ReactNode;
  more: React.ReactNode;
}) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const t = window.setInterval(tick, 30_000);
    return () => window.clearInterval(t);
  }, []);
  const mins = now == null ? null : Math.max(0, Math.floor((now - startedAtMs) / 60_000));
  const liveFor = mins == null ? null : mins < 60 ? `${mins} m` : `${Math.floor(mins / 60)} h ${mins % 60} m`;
  const followers = who?.follow?.followers ?? 0;
  const sub = [who?.clan?.name ?? null, followers > 0 ? `${compactCount(followers)} ${followers === 1 ? 'follower' : 'followers'}` : null].filter(Boolean).join(', ');
  return (
    <section className="flex flex-col gap-3 px-3 pb-2 pt-3.5 lg:px-0" data-testid="live-streambar" aria-label="About this stream">
      <h1 className="text-lg font-extrabold leading-snug sm:text-[22px]" data-testid="live-title">
        {title ?? `${rsn} live`}
      </h1>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <LiveAvatar name={rsn} avatar={who?.avatar} rankIcon={who?.rankIcon} size={44} className="ring-2 ring-accent-red/80" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-[15px] font-extrabold leading-tight">{rsn}</span>
          {sub && (
            <span className="truncate text-[13px] text-text-muted">
              {who?.clan ? (
                <ClanLink href={`/c/${who.clan.slug}`} className="hover:text-gold">
                  {who.clan.name}
                </ClanLink>
              ) : null}
              {who?.clan && followers > 0 ? ', ' : ''}
              {followers > 0 ? `${compactCount(followers)} ${followers === 1 ? 'follower' : 'followers'}` : ''}
            </span>
          )}
        </span>
        {who && !who.own && <LiveFollowButton target={{ key: streamKey }} initial={who.follow} signedIn={signedIn} compact />}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {share}
          {clipCount > 0 && (
            <a href="#stream-clips" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-card-border px-2.5 text-xs font-semibold text-foreground/85 hover:border-gold/50 hover:text-gold" data-testid="live-clips-link">
              Clips ({clipCount})
            </a>
          )}
          {more}
        </span>
      </div>
      <p className="text-[13px] text-text-muted" data-testid="live-meta">
        {[watchLine, live && liveFor ? `Live for ${liveFor}` : null].filter(Boolean).join(', ')}
      </p>
      {boards.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]" data-testid="live-boards">
          <span className="text-text-muted">On event boards:</span>
          {boards.map((b) => (
            <ClanLink key={b.path} href={b.path} className="text-gold hover:underline">
              {b.name}
            </ClanLink>
          ))}
        </div>
      )}
    </section>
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

/** Share the stream: the phone's share sheet where there is one, else the link copied (its canonical, clan-prefixed address). */
function ShareButton({ path }: { path: string }) {
  const href = useClanHref();
  const [done, setDone] = useState(false);
  const share = async () => {
    const url = `${window.location.origin}${href(path)}`;
    const nav = navigator as Navigator & { share?: (d: { url: string }) => Promise<void> };
    if (nav.share && window.matchMedia('(pointer: coarse)').matches) {
      await nav.share({ url }).catch(() => undefined);
      return;
    }
    const ok = await navigator.clipboard?.writeText(url).then(() => true, () => false);
    if (!ok) {
      window.prompt('Copy the stream’s link', url);
      return;
    }
    setDone(true);
    window.setTimeout(() => setDone(false), 1800);
  };
  return (
    <button
      type="button"
      onClick={() => void share()}
      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-card-border px-2.5 text-xs font-semibold text-foreground/85 hover:border-gold/50 hover:text-gold"
      title="Copy the stream’s link"
      data-testid="live-share"
    >
      <Icon name={done ? 'check' : 'share'} size={13} />
      <span className="max-md:hidden">{done ? 'Copied' : 'Share'}</span>
    </button>
  );
}

/** What this viewer chose not to see, folded into one button: its chips open above the bar. */
function HideMenu({ value, onChange }: { value: HideChoice[]; onChange: (next: HideChoice[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', off);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', off);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <span ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs ${value.length ? 'border-gold/50 text-gold' : 'border-card-border text-foreground/85 hover:border-gold/50 hover:text-gold'}`}
        data-testid="live-hide"
      >
        <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
          <path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z" />
          <path d="M4 4l16 16" />
        </svg>
        Hide{value.length ? ` (${value.length})` : ''}
      </button>
      {open && (
        <span className="absolute bottom-10 right-0 z-30 w-72 rounded-lg border border-card-border bg-card-bg p-3 shadow-lg shadow-black/40">
          <span className="mb-2 block text-xs text-text-muted">Only on your screen. The streamer sees everything.</span>
          <HideChips value={value} onChange={onChange} />
        </span>
      )}
    </span>
  );
}

/** A short line over the top of the picture (catching up, reconnecting); never covers the game. */
/**
 * Stats for nerds: what the picture and the link are doing, read four times a second from the player's own
 * state. Its last line says whether a stutter is the batches (the stream or the link) or the frames (this
 * machine). Over the top left of the stage, small; never covers the middle of the game.
 */
function LiveStats({ st, live, onClose }: { st: React.RefObject<LiveStatsSource>; live: boolean; onClose: () => void }) {
  const [rows, setRows] = useState<{ k: string; v: string }[]>([]);
  const [note, setNote] = useState('');
  useEffect(() => {
    const read = () => {
      const s = st.current;
      if (!s) return;
      const now = Date.now();
      const scene = s.scenes[s.active];
      const frames = scene?.replay.frames ?? [];
      const head = scene && frames.length ? playheadOf(scene) : null;
      const newest = s.held?.frames.length ? Number(s.held.frames[s.held.frames.length - 1][0]) : null;
      const target = bufferTarget(s.jitter, s.lags, s.mode);
      const x = statsSummary(s.stats, now);
      const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
      setRows([
        { k: 'Buffer', v: head != null && newest != null ? `${sec(newest - head)} held, aims for ${sec(target)}` : 'filling' },
        { k: 'Behind the game', v: head != null ? `${sec(now - head)} (by this computer's clock)` : '...' },
        { k: 'Last batch', v: x.batchAgeMs < 0 ? 'none yet' : `${sec(x.batchAgeMs)} ago, longest wait ${sec(x.batchGapMs)} (30 s)` },
        { k: 'Link', v: `${s.net.push ? 'Push socket' : 'Asking every second'}, ${Math.max(0, s.net.ups - 1)} reconnects, ${s.net.resyncs} resyncs` },
        { k: 'Frames', v: `${x.fps} fps, ${x.slow} slow, ${x.uneven} uneven of ${x.frames} (10 s)` },
        { k: 'Speed', v: `${(scene?.playback.speed() ?? 1).toFixed(2)}x, ${s.stalls} stalls, ${s.jumps} jumps` },
      ]);
      setNote(liveStatsNote(x, live, target));
    };
    read();
    const t = setInterval(read, 250);
    return () => clearInterval(t);
  }, [st, live]);
  return (
    <div className="absolute left-2 top-2 z-20 w-[22rem] max-w-[calc(100%-1rem)] rounded-md border border-white/10 bg-black/80 px-3 py-2 font-mono text-[11px] leading-[1.5] text-white/85 backdrop-blur-sm" data-testid="live-stats">
      <div className="mb-1 flex items-center">
        <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-text-muted">Stats for nerds</span>
        <button type="button" aria-label="Close stats" className="ml-auto text-text-muted hover:text-foreground" onClick={onClose}>
          <Icon name="cross" size={12} />
        </button>
      </div>
      <dl>
        {rows.map((r) => (
          <div key={r.k} className="grid grid-cols-[7.5rem_1fr] gap-2">
            <dt className="text-text-muted">{r.k}</dt>
            <dd className="tabular-nums">{r.v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1.5 border-t border-white/10 pt-1.5 font-sans text-[11.5px] text-gold" data-testid="live-stats-note">
        {note}
      </p>
    </div>
  );
}

function StageNote({ children, testid, tone = 'plain' }: { children: React.ReactNode; testid: string; tone?: 'plain' | 'warn' }) {
  return (
    <div
      className={`pointer-events-none absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-md border px-2.5 py-1 text-[11px] backdrop-blur-sm ${tone === 'warn' ? 'border-gold/40 bg-black/75 text-gold' : 'border-white/10 bg-black/70 text-white/85'}`}
      data-testid={testid}
    >
      {children}
    </div>
  );
}

interface AfterStream {
  clips: { path: string; title: string; lengthS: number | null; by: string | null }[];
  replay: string | null;
}

/**
 * The stream is over: the last picture stays under this card. Who it was and when, Follow, the replay
 * when the streamer kept one (GET /api/live/:key/after, held to the recording's own gate), clips cut
 * from it, the streamer's own recording for them, and who else is live.
 */
function EndedCard({ streamKey, rsn, title, who, signedIn, loggedOut, started, sessionId }: { streamKey: string; rsn: string; title: string | null; who: LiveWho | null; signedIn: boolean; loggedOut: boolean; started: Date; sessionId: number | null }) {
  const [after, setAfter] = useState<AfterStream | null>(null);
  useEffect(() => {
    let off = false;
    const ask = () =>
      clanFetch(`/api/live/${streamKey}/after`)
        .then((r) => (r.ok ? (r.json() as Promise<AfterStream>) : null))
        .then((j) => {
          if (!off && j) setAfter(j);
          return j;
        })
        .catch(() => null);
    // A replay the stream saved is shared a few seconds after it ends (lib/liveKeep): asked once more then.
    let again: number | undefined;
    void ask().then((j) => {
      if (!off && j && !j.replay) again = window.setTimeout(() => void ask(), KEEP_END_GRACE_MS + 4_000);
    });
    return () => {
      off = true;
      if (again) window.clearTimeout(again);
    };
  }, [streamKey]);
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center overflow-y-auto bg-black/80 px-4 py-6" data-testid="live-over">
      <div className="w-full max-w-md rounded-xl border border-card-border bg-card-bg/95 p-5 text-left shadow-xl shadow-black/50">
        <div className="flex items-center gap-3">
          <LiveAvatar name={rsn} avatar={who?.avatar} rankIcon={who?.rankIcon} size={44} />
          <div className="min-w-0">
            <p className="text-[15px] font-semibold text-foreground">{liveEndLine(rsn, loggedOut)}</p>
            {title && (
              <p className="truncate text-sm text-foreground/85" data-testid="live-over-title">
                {title}
              </p>
            )}
            <p className="text-xs text-text-muted">Started {started.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
          </div>
        </div>
        {who && !who.own && (
          <div className="mt-4 flex items-center gap-3 rounded-lg border border-card-border bg-brown-dark/60 p-3">
            <p className="flex-1 text-xs text-text-muted">Hear when {rsn} goes live again, here and in Discord.</p>
            <LiveFollowButton target={{ key: streamKey }} initial={who.follow} signedIn={signedIn} compact />
          </div>
        )}
        {after && after.clips.length > 0 && (
          <div className="mt-4">
            <p className="mb-1.5 text-xs font-semibold text-text-muted">Clipped from this stream</p>
            <ul className="space-y-1">
              {after.clips.map((c) => (
                <li key={c.path}>
                  <ClanLink href={c.path} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground hover:bg-white/[0.04] hover:text-gold">
                    <Icon name="scissors" size={12} />
                    <span className="min-w-0 flex-1 truncate">{c.title}</span>
                    {c.by && <span className="shrink-0 text-xs text-text-muted">by {c.by}</span>}
                  </ClanLink>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="mt-5 flex flex-wrap gap-2">
          {after?.replay && (
            <ClanLink href={after.replay} className="inline-flex h-9 items-center gap-1.5 rounded-md bg-gold px-3.5 text-xs font-semibold text-brown-dark hover:bg-gold-light" data-testid="live-replay">
              <Icon name="play" size={12} />
              Watch the replay
            </ClanLink>
          )}
          {sessionId != null && (
            <ClanLink href={`/replay/session/${sessionId}`} className="inline-flex h-9 items-center rounded-md border border-gold/50 px-3.5 text-xs font-semibold text-gold hover:bg-gold/10">
              Watch your recording
            </ClanLink>
          )}
          <ClanLink href="/live" className="inline-flex h-9 items-center rounded-md border border-card-border px-3.5 text-xs font-semibold text-foreground/85 hover:border-gold/50 hover:text-gold">
            Who else is live
          </ClanLink>
        </div>
      </div>
    </div>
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

/** "Watching Iron Tavi": the Who to watch menu (keys 1 to 9 with shift, Tab for the next). A custom menu, never a native select. */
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
        data-testid="live-watch"
      >
        {current ? 'Watching' : 'Watch someone'}
        {current && <span className="min-w-0 truncate font-semibold text-foreground">{current.name}</span>}
        <Icon name="chevronDown" size={13} />
      </button>
      {open && (
        <div role="menu" className={`absolute left-0 z-20 w-60 rounded-lg border border-card-border bg-card-bg p-1.5 shadow-2xl ${up ? 'bottom-9' : 'top-9'}`} data-testid="live-watch-menu">
          <p className="px-2 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-text-muted">Who to watch</p>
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
