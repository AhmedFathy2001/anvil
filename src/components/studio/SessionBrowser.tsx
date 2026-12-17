'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from 'react';

import BetaTag from '@/components/BetaTag';
import FromFileTag from '@/components/replays/FromFileTag';
import Input from '@/components/Input';
import Select from '@/components/Select';
import TitleEditor from '@/components/TitleEditor';
import { sessionName } from '@/lib/replaySessionRules';
import Replay3DViewer, { noteSessionStretch, warmSessionStretch, type ViewerScene } from '@/components/Replay3DViewer';
import ReplayProblemButton from '@/components/replay3d/ReplayProblemButton';
import SoundControls from '@/components/replay3d/SoundControls';
import { clanFetch } from '@/lib/clanFetch';
import { DEFAULT_LOOK } from '@/lib/studio/effects';
import { EVENT_COLOURS, EVENT_LABELS, type ReplayEventKind } from '@/lib/studio/events';
import { cutGroups } from '@/lib/studio/findMoments';
import { formatGp } from '@/lib/itemPrices';
import { LOOT_MIN_CHOICES, LOOT_MIN_DEFAULT, lootShown } from '@/lib/studio/loot';
import { DEFAULT_ASPECT, MAX_SOURCES, type Segment } from '@/lib/studio/sequence';
import type { BufferChunk } from '@/lib/studio/sessionBuffer';
import { SessionLoader } from '@/lib/studio/sessionLoader';
import { BUILT_MAX, CUT_MAX_MS, SEEK_SETTLE_MS, STEP_MS, TICK_STEP_MS, WARM_MAX, chapterAt, chapters as chaptersOf, clampInOut, playWindow, slotFor, slotOf, toPlaybackMs, toSessionMs, wallClock, warmOrder, windowIndexAt, windowsAhead, type Chapter, type PlayWindow } from '@/lib/studio/sessionPlayer';

import TrackMixer from '@/components/voice/TrackMixer';
import { PictureButton } from '@/components/spectate/PictureControls';
import { PictureColours, PortraitOverlay, PortraitSheetFor, usePortrait, useSpectateView } from '@/components/spectate/SpectateView';
import { useRecordedVoice } from '@/components/voice/useVoice';
import { useDialog } from '@/components/Confirm';

import { makeClock, useClock, type Clock } from './clock';
import { Icon } from './icons';
import MomentFinder, { type FoundStretch } from './MomentFinder';
import { IconButton, primaryBtn, selectSm, toolBtn } from './ui';
import RecordingBar, { type RecordingView } from './RecordingBar';
import { useSequenceDraft } from './useSequenceDraft';
import { voiceOn } from '@/lib/voice/voiceDropped';

export interface SessionView {
  id: number;
  /** What it shows as: the owner's title, else its default name (lib/replayTitleRules recordingTitle). */
  name: string;
  /** The owner's title (drizzle/0384), null for the default name. */
  title?: string | null;
  raid: string | null;
  startedAt: string;
  durationMs: number;
  live: boolean;
  expiresAt: string;
  spans: [number, number][];
  /** Loot's amount is its value in gp; rare loot (a pet, raid unique, log item, clue) shows whatever it is worth. */
  moments: { at: number; kind: ReplayEventKind; label: string; amount: number | null; rare?: boolean }[];
  /** Where the player stood (lib/replaySession sessionAreas); older pages may not send it. */
  areas?: { at: number; region: number }[];
  /** Stretches already cut from it. */
  cuts?: { id: number; title: string | null; fromMs: number; toMs: number }[];
  /** Its stored chunks, [seq, from, to, stored bytes] (lib/replaySession): fetched and held by the page (lib/studio/sessionLoader). Older pages may not send it. */
  chunks?: [number, number, number, number][];
  /** Some of it was uploaded from a file (lib/replayFileRules): labelled for whoever watches. */
  fromFile?: boolean;
}

/** h:mm:ss (or m:ss): a place in a session that may run for hours. */
export function sessionClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

const KINDS: ReplayEventKind[] = ['kill', 'death', 'drop', 'level', 'hit'];
/** Where the loot threshold is remembered (this browser). */
const LOOT_MIN_KEY = 'anvil.session.lootMin';
/** The threshold for this visit when storage is blocked. */
let lootMinHere: number | null = null;
const lootMinListeners = new Set<() => void>();
function readLootMin(): number {
  if (lootMinHere != null) return lootMinHere;
  try {
    const v = Number(localStorage.getItem(LOOT_MIN_KEY));
    return (LOOT_MIN_CHOICES as readonly number[]).includes(v) ? v : LOOT_MIN_DEFAULT;
  } catch {
    return LOOT_MIN_DEFAULT;
  }
}
function onLootMin(cb: () => void): () => void {
  lootMinListeners.add(cb);
  window.addEventListener('storage', cb);
  return () => {
    lootMinListeners.delete(cb);
    window.removeEventListener('storage', cb);
  };
}
function chooseLootMin(v: number) {
  try {
    localStorage.setItem(LOOT_MIN_KEY, String(v));
    lootMinHere = null;
  } catch {
    // Storage blocked: kept for this visit only.
    lootMinHere = v;
  }
  for (const cb of lootMinListeners) cb();
}
const SPEEDS = [0.5, 1, 2, 4] as const;
/** A live session's overview is asked for again this often (new parts, moments, length). */
const LIVE_POLL_MS = 20_000;
/** Live mode sits this far behind the newest tick held (parts arrive every 45 s). */
const LIVE_LAG_MS = 5_000;
/** Seeking to within this of the end of a live session is "back to live". */
const LIVE_NEAR_MS = 15_000;
/** One-click clips: this much up to the playhead. */
/** What "Open in studio" takes when nothing is marked. */
const OPEN_DEFAULT_MS = 60_000;
const QUICK_CLIPS = [
  { ms: 30_000, label: '30 s' },
  { ms: 60_000, label: '1 min' },
  { ms: 120_000, label: '2 min' },
];

type Mark = { inMs: number; outMs: number };

type Slot = PlayWindow | null;
const same = (a: Slot, b: Slot) => !!a && !!b && a.from === b.from && a.to === b.to;
const SLOTS = Array.from({ length: BUILT_MAX }, (_, i) => i);
/** A stretch that fails to load tries again by itself this many times (1 s, 2 s, 4 s apart) before giving up. */
const STRETCH_RETRIES = 3;

/** A window's two clocks, read once per loaded scene (lib/studio/sessionPlayer). */
const clocks = new WeakMap<ViewerScene, { times: number[]; frameMs: number[] }>();
function clocksOf(s: ViewerScene) {
  let c = clocks.get(s);
  if (!c) {
    const pb = s.playback;
    c = { times: Array.from({ length: pb.ticks }, (_, i) => pb.tickTime(i)), frameMs: s.replay.frames.map((f) => f[0] as number) };
    clocks.set(s, c);
  }
  return c;
}
/**
 * A recorded session (lib/replaySession) as one player. It opens playing: a session still recording
 * at its newest moment in Live mode (following new parts as they come, the LIVE pill brings you back
 * after scrubbing), a finished one from the start. The whole session is one timeline with chapters
 * (where the player was) and moments; click or drag anywhere, hover for the time and the chapter,
 * Space and the arrows work. The server hands out a few minutes at a time, so it plays a window at a
 * time (lib/studio/sessionPlayer): the one under the playhead on screen, the next one built behind it
 * and swapped in at its end. Clip the last 30 s, 1 or 2 min in one click, or queue in/out marks and
 * open them all in the studio as one video.
 */
/** Its owner's own view: watch, edit, every version tool (what the page passes when no other is given). */
const OWNER_VIEW: RecordingView = { rights: { watch: true, edit: true, owner: true }, visibility: 'private', clanId: null, path: null, query: '', ownerName: '', versions: [], clans: [] };

/**
 * A recording (lib/replaySession, lib/recordingAccess). Watch is the default: the player, the timeline,
 * its moments. Edit (its owner and their mods only) brings the clip tools: clip the last stretch, mark
 * in and out to split it into clips, find moments, open clips in the studio. Its original is never
 * changed: clips and versions are made on top of it.
 */
export default function SessionBrowser({ session: initial, recording: rec = OWNER_VIEW }: { session: SessionView; recording?: RecordingView }) {
  const [mode, setMode] = useState<'watch' | 'edit'>('watch');
  const editing = mode === 'edit' && rec.rights.edit;
  const q = rec.query;
  const router = useRouter();
  const [, setDraft] = useSequenceDraft();
  const [session, setSession] = useState(initial);
  const dur = Math.max(1, session.durationMs);
  const startMs = useMemo(() => Date.parse(session.startedAt), [session.startedAt]);
  const firstAt = initial.live ? Math.max(0, initial.durationMs - LIVE_LAG_MS) : 0;
  const [clock] = useState<Clock>(() => {
    const c = makeClock();
    c.set(firstAt);
    return c;
  });
  const [playing, setPlaying] = useState(true);
  const [following, setFollowing] = useState(initial.live);
  const [speed, setSpeed] = useState(1);
  const [slots, setSlots] = useState<Slot[]>(() => SLOTS.map((i) => (i === 0 ? playWindow(windowIndexAt(firstAt, initial.durationMs), initial.durationMs) : null)));
  const [active, setActive] = useState(0);
  const [ready, setReady] = useState<boolean[]>(() => SLOTS.map(() => false));
  /** Where each slot's stretch is first shown (session ms): its map is built for the place there. */
  const [firstShown, setFirstShown] = useState<number[]>(() => SLOTS.map(() => firstAt));
  const [ownerHeard, setOwnerHeard] = useState(false);
  /** The slot being built to show next (its picture not there yet), for the loading note. */
  const [waiting, setWaiting] = useState<number | null>(0);
  /** The wait has gone on long enough to say so (a short one shows nothing). */
  const [slowWait, setSlowWait] = useState(false);
  useEffect(() => {
    if (waiting == null) return;
    const t = setTimeout(() => setSlowWait(true), 300);
    return () => {
      clearTimeout(t);
      setSlowWait(false);
    };
  }, [waiting]);
  /** Scrubbing, for what the page shows (scrubbing.current is what the frame loop reads). */
  const [scrubUi, setScrubUi] = useState(false);
  const [pendingIn, setPendingIn] = useState<number | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [cuts, setCuts] = useState(initial.cuts ?? []);
  const [kinds, setKinds] = useState<Set<ReplayEventKind>>(() => new Set(['kill', 'death', 'drop', 'level']));
  /** Loot worth less is left out of the list, the timeline and Find moments (rare loot always shows). */
  const lootMin = useSyncExternalStore(onLootMin, readLootMin, () => LOOT_MIN_DEFAULT);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  /** Find moments open in the side panel, and what is picked there (shown on the timeline). */
  const [finding, setFinding] = useState(false);
  const [found, setFound] = useState<FoundStretch[]>([]);

  const scenes = useRef<(ViewerScene | null)[]>(SLOTS.map(() => null));
  /** The last seek went backwards (scrubbing back): the stretch before is built too. */
  const backward = useRef(false);
  /** Slots whose stretch gave up loading (after its own tries): no longer built, so the next one may start. */
  const failed = useRef<boolean[]>(SLOTS.map(() => false));
  /** A slot still loading: where it should start (session ms). The picture on screen stays until it is ready. */
  const want = useRef<{ slot: number; ms: number } | null>(want0(firstAt));
  const live = useRef({ slots, active, playing, speed, dur, startMs, sessionLive: session.live, following, editing });
  useEffect(() => {
    live.current = { slots, active, playing, speed, dur, startMs, sessionLive: session.live, following, editing };
  });
  // A phone held upright: the portrait layout (components/spectate), and the viewer's own picture.
  const portrait = usePortrait();
  const portraitRef = useRef(portrait);
  useEffect(() => {
    portraitRef.current = portrait;
  }, [portrait]);
  const notPortrait = useCallback(() => !portraitRef.current, []);
  const activeScene = useCallback(() => scenes.current[live.current.active] ?? null, []);
  const view = useSpectateView(activeScene, { portrait, phone: portrait, followCrop: true });
  const shownHide = useMemo(() => (view.hiddenGroups.length ? new Set(view.hiddenGroups) : undefined), [view.hiddenGroups]);

  // The session's chunks, fetched and decoded by the page and held (lib/studio/sessionLoader): every
  // stretch is joined from them, so a seek waits on building the scene, never on the network. A page
  // from before the overview listed its chunks fetches each stretch whole instead.
  const byChunks = !!initial.chunks?.length;
  const [loader, setLoader] = useState<SessionLoader | null>(null);
  const loaderRef = useRef<SessionLoader | null>(null);
  /** The buffered stretches, for the timeline. */
  const [buffered, setBuffered] = useState<[number, number][]>([]);
  /** Bumped when chunks come, so a stretch waiting for them is built. */
  const [, setHeldTick] = useState(0);
  useEffect(() => {
    if (!initial.chunks?.length) return;
    const l = new SessionLoader(initial.id, bufferChunks(initial.chunks), Math.max(1, initial.durationMs), Date.parse(initial.startedAt), { url: (seq) => `/api/replays/sessions/${initial.id}/chunks/${seq}${q}` });
    let raf = 0;
    const off = l.subscribe(() => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setBuffered(l.ranges());
        setHeldTick((n) => n + 1);
      });
    });
    l.update(firstAt, 1, playWindow(windowIndexAt(firstAt, initial.durationMs), initial.durationMs));
    loaderRef.current = l;
    // Shown from the next frame (its chunks are on their way already).
    const shown = requestAnimationFrame(() => setLoader(l));
    return () => {
      off();
      cancelAnimationFrame(raf);
      cancelAnimationFrame(shown);
      l.dispose();
      loaderRef.current = null;
    };
    // One loader per session page; a live session's new chunks are handed to it as they are listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial.id]);

  const sessionMsOf = useCallback((s: ViewerScene) => {
    const c = clocksOf(s);
    return toSessionMs(c.times, c.frameMs, live.current.startMs, s.playback.time());
  }, []);
  const placeIn = useCallback((s: ViewerScene, ms: number) => {
    const c = clocksOf(s);
    s.playback.seek(toPlaybackMs(c.times, c.frameMs, live.current.startMs, ms));
  }, []);

  /** Puts window `w` in slot `i` (its viewer is built there; whatever it held goes). */
  const fill = useCallback((i: number, w: PlayWindow, at = w.from) => {
    const sl = live.current.slots;
    if (same(sl[i], w)) return;
    scenes.current[i] = null;
    failed.current[i] = false;
    setFirstShown((f) => f.map((x, k) => (k === i ? at : x)));
    setReady((r) => r.map((x, k) => (k === i ? false : x)));
    const next = sl.map((x, k) => (k === i ? w : x));
    live.current.slots = next;
    setSlots(next);
  }, []);

  /** A seek waiting for the seeks to stop before its stretch is built (SEEK_SETTLE_MS). */
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Dragging the playhead or holding an arrow: the picture is held paused, and plays again when it ends. */
  const scrubbing = useRef(false);

  /**
   * Moves the playhead to `ms`: within the window on screen, onto one built behind it (both at once),
   * or, for a stretch not built yet, holds the picture on screen (paused) and builds the one that holds
   * it once the seeks stop (SEEK_SETTLE_MS): only the latest target is built, in the slot an earlier
   * target was going to take, and a view built for an older target is never shown for a newer one.
   */
  const seek = useCallback(
    (raw: number) => {
      const { slots: sl, active: act, playing: on, dur: d } = live.current;
      const ms = Math.max(0, Math.min(d, raw));
      const run = on && !scrubbing.current;
      clock.set(ms);
      if (settle.current) {
        clearTimeout(settle.current);
        settle.current = null;
      }
      const w = playWindow(windowIndexAt(ms, d), d);
      if (!w) return;
      const cur = sl[act];
      if (cur && w.k !== cur.k) backward.current = w.k < cur.k;
      const here = scenes.current[act];
      if (same(sl[act], w) && (here || want.current?.slot === act)) {
        if (here) {
          want.current = null;
          setWaiting(null);
          placeIn(here, ms);
          if (run) here.playback.play();
          else here.playback.pause();
        } else {
          want.current = { slot: act, ms };
          setWaiting(act);
        }
        return;
      }
      const held = slotOf(sl, w);
      const there = held >= 0 ? scenes.current[held] : null;
      if (there) {
        here?.playback.pause();
        placeIn(there, ms);
        there.playback.setSpeed(live.current.speed);
        if (run) there.playback.play();
        else there.playback.pause();
        want.current = null;
        setWaiting(null);
        live.current.active = held;
        setActive(held);
        return;
      }
      // Not built yet (or still building): the picture on screen holds (paused) until it is ready.
      here?.playback.pause();
      const pending = want.current;
      // The slot an earlier target was taking (not shown yet) is reused: one stretch builds, the latest.
      const slot = held >= 0 ? held : pending && pending.slot !== act && !scenes.current[pending.slot] ? pending.slot : slotFor(sl, [act], w);
      want.current = { slot, ms };
      setWaiting(slot);
      const go = () => {
        settle.current = null;
        if (want.current?.slot !== slot || want.current.ms !== ms) return;
        fill(slot, w, ms);
        // One that gave up comes on screen with its failure and Retry button, not behind a held picture.
        if (!here || failed.current[slot]) {
          live.current.active = slot;
          setActive(slot);
        }
      };
      if (held >= 0 || !here) go();
      else settle.current = setTimeout(go, SEEK_SETTLE_MS);
    },
    [clock, placeIn, fill],
  );

  /** A drag of the playhead (or a held arrow) begins: the picture pauses and follows it. */
  const scrubStart = useCallback(() => {
    if (scrubbing.current) return;
    scrubbing.current = true;
    setScrubUi(true);
    scenes.current[live.current.active]?.playback.pause();
  }, []);
  /** It ends: the exact frame where it was let go, playing on if it was playing. */
  const scrubEnd = useCallback(() => {
    if (!scrubbing.current) return;
    scrubbing.current = false;
    setScrubUi(false);
    seek(clock.get());
  }, [clock, seek]);

  /** A seek the viewer asked for: leaves Live mode unless it lands near the live end. */
  const userSeek = useCallback(
    (ms: number) => {
      if (live.current.sessionLive) setFollowing(ms >= live.current.dur - LIVE_NEAR_MS);
      seek(ms);
    },
    [seek],
  );

  const sceneReady = useCallback(
    (slot: number, s: ViewerScene | null) => {
      scenes.current[slot] = s;
      if (s) failed.current[slot] = false;
      setReady((r) => r.map((x, k) => (k === slot ? !!s : x)));
      if (!s) return;
      if (s.audio) setOwnerHeard(s.audio.ownerHeard);
      s.playback.setSpeed(live.current.speed);
      const w = want.current;
      if (w && w.slot === slot) {
        want.current = null;
        setWaiting(null);
        placeIn(s, w.ms);
        for (const [k, o] of scenes.current.entries()) if (k !== slot) o?.playback.pause();
        live.current.active = slot;
        setActive(slot);
        if (live.current.playing && !scrubbing.current) s.playback.play();
        else s.playback.pause();
      } else if (slot === live.current.active && !w) {
        // The one on screen built again (a retry): on from where the playhead is.
        placeIn(s, clock.get());
        if (live.current.playing && !scrubbing.current) s.playback.play();
        else s.playback.pause();
      } else {
        // Built ahead: waits at its first moment for the hand-off.
        const sl = live.current.slots[slot];
        if (sl) placeIn(s, sl.from);
        s.playback.pause();
      }
    },
    [placeIn, clock],
  );
  const onScenes = useMemo(() => SLOTS.map((i) => (s: ViewerScene | null) => sceneReady(i, s)), [sceneReady]);
  const onFails = useMemo(() => SLOTS.map((i) => () => void (failed.current[i] = true)), []);

  // The frame loop: the playhead follows the picture; the next window (and after a seek back, the one
  // before) is built behind it once it plays, and swapped in at the end.
  useEffect(() => {
    let raf = 0;
    let told = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const { slots: sl, active: act, playing: on, dur: d, sessionLive } = live.current;
      // The buffer follows the playhead (and fetches the stretch to build next first).
      if (now - told > 250) {
        told = now;
        const wt = want.current;
        // A seek's target first; else a stretch being built ahead (a long session read as a window
        // fetches only so far ahead of the playhead: the next stretch's chunks are asked for whole, or it
        // could only be built once the playhead was nearly there); else the one on screen.
        const ahead = sl.find((x, k) => !!x && k !== act && !scenes.current[k] && !failed.current[k]) ?? null;
        const must = wt ? playWindow(windowIndexAt(wt.ms, d), d) : (ahead ?? sl[act]);
        loaderRef.current?.update(clock.get(), live.current.speed, must);
      }
      const s = scenes.current[act];
      const w = sl[act];
      if (!s || !w || want.current) return;
      const t = Math.min(d, sessionMsOf(s));
      clock.set(t);
      if (!on || scrubbing.current) return;
      // One built at a time, and only once the one on screen is drawing (they share the page's time).
      const building = sl.some((x, k) => !!x && k !== act && !scenes.current[k] && !failed.current[k]);
      if (!building) {
        const wanted = windowsAhead(w, t, d, backward.current);
        const todo = wanted.find((x) => slotOf(sl, x) < 0);
        // Never in place of the one on screen or another wanted one (the next, while the one before is built).
        const slot = todo ? slotFor(sl, [act, ...wanted.map((x) => slotOf(sl, x))], todo) : -1;
        if (todo && slot >= 0) fill(slot, todo);
      }
      const pb = s.playback;
      // Into the next window's time with it built: over to it now, without waiting for this one to stop.
      const nextW = playWindow(w.k + 1, d);
      const nextAt = nextW ? slotOf(sl, nextW) : -1;
      if (nextW && nextAt >= 0 && scenes.current[nextAt] && t >= nextW.from) {
        seek(t);
        return;
      }
      if (!pb.playing() && pb.time() >= pb.duration - 2) {
        // The end of this window: on to whatever holds the next moment, or wait for a live session to grow.
        const after = playWindow(windowIndexAt(t + 1, d), d);
        if (after && (after.k !== w.k || after.to > w.to + 1_000)) seek(Math.max(t, after.from));
        else if (!sessionLive) {
          live.current.playing = false;
          setPlaying(false);
        }
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [clock, seek, sessionMsOf, fill]);

  // A session still recording: its overview again every so often (longer, new stretches, moments and areas).
  useEffect(() => {
    if (!session.live) return;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const r = await clanFetch(`/api/replays/sessions/${session.id}${q}`).catch(() => null);
      const j = (await r?.json().catch(() => null)) as { session?: SessionView } | null;
      if (!j?.session) return;
      live.current.dur = Math.max(1, j.session.durationMs);
      live.current.sessionLive = j.session.live;
      if (j.session.chunks?.length) loaderRef.current?.setChunks(bufferChunks(j.session.chunks), live.current.dur);
      setSession(j.session);
      // Live mode keeps up: fallen well behind the newest part (a slow load, a long gap), it jumps to it.
      if (live.current.following && j.session.live && clock.get() < live.current.dur - 60_000) seek(live.current.dur - LIVE_LAG_MS);
    }, LIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [session.id, session.live, clock, seek, q]);

  const play = useCallback(() => {
    live.current.playing = true;
    setPlaying(true);
    const s = scenes.current[live.current.active];
    const t = clock.get();
    // From the very end of a finished session: again from the start.
    if (t >= live.current.dur - 500 && !live.current.sessionLive) seek(0);
    else if (s && !want.current) {
      if (s.playback.time() >= s.playback.duration - 2) seek(t);
      else s.playback.play();
    }
  }, [clock, seek]);

  const togglePlay = useCallback(() => {
    if (!live.current.playing) return play();
    scenes.current[live.current.active]?.playback.pause();
    live.current.playing = false;
    setPlaying(false);
    setFollowing(false);
  }, [play]);

  const goLive = () => {
    setFollowing(true);
    seek(live.current.dur - LIVE_LAG_MS);
    play();
  };

  const changeSpeed = (x: number) => {
    setSpeed(x);
    for (const s of scenes.current) s?.playback.setSpeed(x);
  };

  const markIn = useCallback(() => setPendingIn(clock.get()), [clock]);
  const markOut = useCallback(() => {
    const t = clock.get();
    // Out with no in: the 30 s before it.
    const c = clampInOut(pendingIn ?? t - 30_000, t, live.current.dur, 'out');
    setPendingIn(null);
    if (c.outMs > c.inMs) setMarks((m) => [...m, c].slice(-MAX_SOURCES));
  }, [clock, pendingIn]);

  // Keys: Space plays and pauses, the arrows move 5 s, I and O mark. Not while typing, nor while the 3D view has focus (its arrows turn the camera).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      const onCanvas = el?.tagName === 'CANVAS';
      const arrow = (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !onCanvas;
      // A held arrow scrubs: the picture follows, paused, and plays on from where it is let go.
      if (arrow && e.repeat) scrubStart();
      if (e.key === ' ' && (!el || el.tagName !== 'BUTTON')) togglePlay();
      else if (e.key === 'ArrowLeft' && !onCanvas) userSeek(clock.get() - STEP_MS);
      else if (e.key === 'ArrowRight' && !onCanvas) userSeek(clock.get() + STEP_MS);
      // A game tick back or on, while paused.
      else if ((e.key === ',' || e.key === '.') && !live.current.playing) userSeek(clock.get() + (e.key === ',' ? -TICK_STEP_MS : TICK_STEP_MS));
      else if (live.current.editing && (e.key === 'i' || e.key === 'I')) markIn();
      else if (live.current.editing && (e.key === 'o' || e.key === 'O')) markOut();
      else return;
      e.preventDefault();
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') scrubEnd();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onUp);
    };
  }, [clock, userSeek, togglePlay, markIn, markOut, scrubStart, scrubEnd]);

  const shown = useMemo(() => session.moments.filter((m) => m.kind !== 'drop' || lootShown(m.amount, m.rare, lootMin)), [session.moments, lootMin]);
  const moments = useMemo(() => shown.filter((m) => kinds.has(m.kind)), [shown, kinds]);
  const chapters = useMemo(() => chaptersOf(session.areas ?? [], dur, session.raid ? sessionName(session.raid) : null), [session.areas, dur, session.raid]);

  // The likely seek targets: where each chapter (room, place) starts, and the moments shown.
  const targets = useRef<number[]>([]);
  useEffect(() => {
    targets.current = [...chapters.map((c) => c.from), ...moments.map((m) => Math.max(0, m.at - 2_000))];
  }, [chapters, moments]);
  // The game data of the stretches ahead, behind and at the likely seek targets is fetched before any
  // view is made for them (warmSessionStretch), one at a time and never while a view is being built,
  // so building one later finds it all held.
  useEffect(() => {
    if (!loader) return;
    const ac = new AbortController();
    const warmed = new Set<number>();
    const noted = new Set<number>();
    let busy = false;
    const timer = setInterval(() => {
      if (busy || document.hidden) return;
      const { slots: sl, active: act, dur: d } = live.current;
      const w = sl[act];
      // First, every held stretch's replay loc slots noted (nothing fetched or built: a few ms each),
      // as soon as the first stretch has loaded, so every map built from then on serves every stretch
      // (Replay3DViewer noteSessionStretch).
      const unnoted: { j: number; r: NonNullable<ReturnType<typeof loader.stretch>> }[] = [];
      if (scenes.current.some((x) => !!x))
        for (let j = 0; playWindow(j, d); j++) {
          if (noted.has(j)) continue;
          const pw = playWindow(j, d)!;
          const rr = loader.stretch(pw.from, pw.to, false);
          if (rr) unnoted.push({ j, r: rr });
          if (unnoted.length >= 12) break;
        }
      if (unnoted.length) {
        busy = true;
        (async () => {
          // Once each, noted or not (a stretch its viewer builds notes its own).
          for (const { j, r: rr } of unnoted) {
            noted.add(j);
            await noteSessionStretch(`session:${session.id}`, rr, ac.signal);
            await new Promise((done) => setTimeout(done, 0));
          }
        })()
          .catch(() => undefined)
          .finally(() => {
            busy = false;
          });
        return;
      }
      if (!w || !scenes.current[act]) return;
      if (sl.some((x, k) => !!x && !scenes.current[k] && !failed.current[k])) return;
      // Each stretch held (a long session reads only some at a time), once.
      let k: number | null = null;
      let r: ReturnType<typeof loader.stretch> = null;
      for (const j of warmOrder(w.k, targets.current, d, WARM_MAX, true)) {
        if (warmed.has(j) || sl.some((x) => x?.k === j)) continue;
        const pw = playWindow(j, d);
        r = pw ? loader.stretch(pw.from, pw.to, false) : null;
        if (r) {
          k = j;
          break;
        }
      }
      if (k == null || !r) return;
      busy = true;
      warmed.add(k);
      // Its places' maps built too (in slices, kept for every stretch's viewer: lib/replay3d prebuildPlaces).
      warmSessionStretch(`session:${session.id}`, r, ac.signal, { build: true })
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
    }, 1_000);
    return () => {
      clearInterval(timer);
      ac.abort();
    };
  }, [loader, session.id]);

  const back = () => {
    if (window.history.length > 1) router.back();
    else router.push('/');
  };

  /** Cuts a stretch into a replay of its own (the session's cut route); its id, or null with the reason shown. */
  const cut = async (m: Mark, name: string | null): Promise<number | null> => {
    const r = await clanFetch(`/api/replays/sessions/${session.id}/cut`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: Math.round(m.inMs), to: Math.round(m.outMs), title: name || undefined }),
    }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { id?: number; error?: string } | null;
    if (!r?.ok || !j?.id) {
      setMsg(j?.error ?? 'Couldn’t keep that stretch. Try again.');
      return null;
    }
    setCuts((c) => [{ id: j.id!, title: name, fromMs: m.inMs, toMs: m.outMs }, ...c]);
    return j.id;
  };

  const quickClip = async (len: number) => {
    const t = clock.get();
    const m = clampInOut(t - len, t, dur, 'out');
    if (m.outMs <= m.inMs) return;
    setMsg(null);
    setBusy(true);
    const id = await cut(m, title.trim() || null);
    setBusy(false);
    if (id) {
      setMsg(`Clipped ${sessionClock(m.inMs)} to ${sessionClock(m.outMs)}. It is in Clips from this session.`);
      setTitle('');
    }
  };

  /**
   * Stretches cut, then one video of them in the studio (the sequence draft it opens with): the
   * queued marks (a cut each), or the moments picked in Find moments (`shared`: neighbours share a
   * cut, lib/studio/findMoments cutGroups, each still its own clip, named by its `label`).
   */
  const openStretches = async (list: (Mark & { label?: string })[], shared = false) => {
    if (!list.length) return;
    setMsg(null);
    setBusy(true);
    const name = title.trim() || null;
    const groups = shared ? cutGroups(list) : list.map((m) => ({ inMs: m.inMs, outMs: m.outMs, parts: [m] }));
    const ids: number[] = [];
    for (const [i, g] of groups.entries()) {
      if (groups.length > 1) setMsg(`Cutting ${i + 1} of ${groups.length}…`);
      const id = await cut(g, name ? (groups.length > 1 ? `${name} ${i + 1}` : name) : g.parts.length === 1 ? (g.parts[0].label ?? null) : null);
      if (!id) break;
      ids.push(id);
    }
    setBusy(false);
    if (ids.length !== groups.length) return;
    const parts = groups.flatMap((g, gi) => g.parts.map((m) => ({ m, from: g.inMs, id: ids[gi] })));
    const segments: Segment[] = parts.map(({ m, from, id }, i) => ({
      replayId: id,
      inMs: Math.max(0, m.inMs - from),
      outMs: Math.max(600, m.outMs - from),
      effects: [],
      look: DEFAULT_LOOK,
      camera: 'game',
      hud: true,
      transition: i ? 'fade' : 'cut',
      label: m.label ?? `${session.name}, ${sessionClock(m.inMs)}`,
    }));
    setDraft({ title: name ?? `${session.name}, ${started.toLocaleDateString(undefined, { dateStyle: 'medium' })}`, aspect: DEFAULT_ASPECT, segments, savedId: null, sessionId: session.id });
    router.push(`/replay/${ids[0]}`);
  };

  /** Every queued mark cut, then one video of them in the studio; nothing marked, the minute up to the playhead (so the button always does something). */
  const openAll = () => {
    const t = clock.get();
    const take = marks.length ? marks : [clampInOut(t - OPEN_DEFAULT_MS, t, dur, 'out')];
    if (take[0].outMs <= take[0].inMs) return;
    return openStretches(take);
  };

  /** The moments picked in Find moments, each cut as a clip of its own into Clips from this session; the keys cut. */
  const cutEach = async (list: (Mark & { key: string; label: string })[]): Promise<string[]> => {
    if (!list.length) return [];
    setBusy(true);
    const name = title.trim() || null;
    const done: string[] = [];
    for (const [i, m] of list.entries()) {
      setMsg(`Cutting ${i + 1} of ${list.length}…`);
      const id = await cut(m, name ? (list.length > 1 ? `${name} ${i + 1}` : name) : m.label);
      if (!id) break;
      done.push(m.key);
    }
    setBusy(false);
    if (done.length === list.length) {
      setMsg(`${done.length === 1 ? 'One clip' : `${done.length} clips`} made. ${done.length === 1 ? 'It is' : 'They are'} in Clips from this session.`);
      setTitle('');
    }
    return done;
  };

  /** Every marked stretch cut as a clip of its own (Edit's split), the marks cleared once all are kept. */
  const splitMarks = async () => {
    if (!marks.length) return;
    const list = marks.map((m, i) => ({ ...m, key: String(i), label: `${session.name}, ${sessionClock(m.inMs)} to ${sessionClock(m.outMs)}` }));
    const done = await cutEach(list);
    if (done.length === list.length) setMarks([]);
  };

  const del = async () => {
    if (!sure) {
      setSure(true);
      return;
    }
    const r = await clanFetch(`/api/replays/sessions/${session.id}`, { method: 'DELETE' }).catch(() => null);
    if (r?.ok) back();
    else setMsg('Couldn’t delete it. Try again.');
  };

  const started = new Date(session.startedAt);
  // Its owner titles it (PATCH /api/replays/sessions/:id/title): the error to show, or null when saved.
  const renameSession = async (next: string | null): Promise<string | null> => {
    const r = await clanFetch(`/api/replays/sessions/${session.id}/title`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: next }) }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as { error?: string; title?: string | null; name?: string } | null) : null;
    if (!r?.ok || !j?.name) return j?.error ?? 'Could not reach Anvil.';
    setSession((cur) => ({ ...cur, title: j.title ?? null, name: j.name! }));
    return null;
  };
  const waitingFor = waiting != null ? slots[waiting] : null;
  const chunksFailed = !!(loader && waitingFor && loader.failed(waitingFor.from, waitingFor.to));
  // While a stretch is made the last picture stays up with a small spinner on it at once, its word
  // only once the wait has gone on a moment; never while scrubbing (the picture held is the answer then).
  const buffering = waiting != null && !scrubUi && (ready[active] || (waitingFor != null && byChunks && !loader?.has(waitingFor.from, waitingFor.to)));

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-background text-foreground" data-testid="session-browser">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-card-border bg-brown-dark px-2">
        <button type="button" onClick={back} className="inline-flex h-8 items-center gap-1.5 rounded px-2 text-xs text-text-muted hover:bg-white/[0.05] hover:text-foreground" title="Back">
          <Icon name="back" size={15} />
          <span className="max-sm:hidden">Back</span>
        </button>
        <span aria-hidden className="h-5 w-px bg-card-border" />
        <span className="ml-1 hidden text-[11px] font-semibold uppercase tracking-[0.12em] text-gold md:inline">Session</span>
        {rec.rights.owner ? (
          <TitleEditor
            as="h1"
            value={session.title ?? null}
            shown={session.name}
            placeholder={session.name}
            label="Title"
            onSave={renameSession}
            textClassName="text-sm font-semibold"
            testid="session-title"
          />
        ) : (
          <h1 className="min-w-0 truncate text-sm font-semibold">{session.name}</h1>
        )}
        <BetaTag />
        {session.fromFile && <FromFileTag />}
        <span className="hidden text-xs tabular-nums text-text-muted sm:inline">
          {started.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}, {sessionClock(session.durationMs)}
        </span>
        {session.live && (
          <span className="inline-flex items-center gap-1.5 rounded bg-accent-red/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent-red" data-testid="session-recording">
            <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-red" />
            Recording
          </span>
        )}
        <RecordingBar sessionId={session.id} rec={rec} mode={mode} onMode={setMode} />
        {editing && rec.rights.owner && (
          <button type="button" onClick={del} onBlur={() => setSure(false)} className={`${toolBtn} ${sure ? 'border-accent-red/60 text-accent-red' : ''}`}>
            <Icon name="cross" size={11} />
            {sure ? 'Delete the whole session?' : 'Delete'}
          </button>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <PictureColours v={view} />
        <main className={`relative overflow-hidden bg-black ${portrait ? 'h-[50vh] min-h-[300px] shrink-0' : 'min-h-[240px] flex-1'}`} data-testid="session-stage" data-picture-stage="">
          {slots.map((w, i) => {
            if (!w) return null;
            // From the held chunks; not built until they are all in (the buffering note shows meanwhile).
            // The same replay each time while the slot holds this stretch (the loader keeps the last few
            // joined, and every render asks for the slots' own), so its view is never built again.
            const data = byChunks ? (loader?.stretch(w.from, w.to) ?? null) : undefined;
            if (data === null) return null;
            return (
              <div key={i} className={`absolute inset-0 ${i === active ? '' : 'pointer-events-none opacity-0'}`} aria-hidden={i !== active}>
                <Replay3DViewer
                  key={`${w.from}-${w.to}`}
                  id={0}
                  src={`/api/replays/sessions/${session.id}/replay?from=${w.from}&to=${w.to}${q ? `&${q.slice(1)}` : ''}`}
                  data={data}
                  fixture={false}
                  bare
                  autoplay={false}
                  idle={i !== active && i !== waiting}
                  shareKey={`session:${session.id}`}
                  startAt={startMs + firstShown[i]}
                  onScene={onScenes[i]}
                  hud={view.recordedHud}
                  hide={shownHide}
                  fillFrame={portrait}
                  pointer={notPortrait}
                  retries={STRETCH_RETRIES}
                  onFailed={onFails[i]}
                />
              </div>
            );
          })}
          {chunksFailed ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center" data-testid="session-failed">
              <p className="text-sm text-white/80">Couldn’t load this part of the session.</p>
              <button type="button" className={toolBtn} onClick={() => loader?.retry()}>
                Try again
              </button>
            </div>
          ) : (
            buffering && (
              <div className="pointer-events-none absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-1.5 rounded bg-black/70 px-2 py-1 text-[11px] text-white/80" data-testid="session-loading" role="status">
                <span aria-hidden className="h-2.5 w-2.5 animate-spin rounded-full border border-white/30 border-t-white/90" />
                {slowWait ? 'Buffering' : <span className="sr-only">Buffering</span>}
              </div>
            )
          )}
          {portrait && <PortraitOverlay v={view} rsn={rec.ownerName || session.name} camera="Camera follows" />}
        </main>
        {portrait && <PortraitSheetFor v={view} />}

        <aside className="flex max-h-[45vh] w-full shrink-0 flex-col border-t border-card-border bg-brown-dark lg:max-h-none lg:w-72 lg:border-l lg:border-t-0" aria-label="Moments and clips">
          {finding && editing ? (
            <MomentFinder
              moments={shown}
              durationMs={dur}
              busy={busy}
              onSeek={userSeek}
              onClose={() => setFinding(false)}
              onPicked={setFound}
              onOpenTogether={(list) => void openStretches(list, true)}
              onCutEach={cutEach}
            />
          ) : (
            <>
              {editing && (
              <div className="border-b border-card-border p-2">
                <button type="button" className={`${toolBtn} w-full`} onClick={() => setFinding(true)} disabled={!session.moments.length} data-testid="session-find" title="Proposes stretches worth clipping from the whole session">
                  <Icon name="sparkle" size={12} />
                  Find moments to clip
                </button>
              </div>
              )}
              <div className="flex flex-wrap gap-1 border-b border-card-border p-2">
                {KINDS.map((k) => {
                  const on = kinds.has(k);
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setKinds((s) => {
                        const n = new Set(s);
                        if (on) n.delete(k);
                        else n.add(k);
                        return n;
                      })}
                      className={`inline-flex h-6 items-center gap-1.5 rounded border px-1.5 text-[11px] ${on ? 'border-gold/50 text-foreground' : 'border-card-border text-text-dim'}`}
                    >
                      <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: EVENT_COLOURS[k] }} />
                      {k === 'hit' ? 'Big hits' : EVENT_LABELS[k]}
                    </button>
                  );
                })}
                {editing && kinds.has('drop') && (
                  <div className="flex w-full items-center gap-2 pt-1 text-[11px] text-text-dim" title="Pets, raid uniques, collection log items and clue scrolls show whatever they are worth">
                    <span className="shrink-0">Loot worth at least</span>
                    <Select
                      ariaLabel="Loot worth at least"
                      value={String(lootMin)}
                      onChange={(v) => chooseLootMin(Number(v))}
                      options={LOOT_MIN_CHOICES.map((c) => ({ value: String(c), label: `${formatGp(c)} gp` }))}
                      searchable={false}
                      className={`${selectSm} min-w-0 flex-1`}
                    />
                  </div>
                )}
              </div>
              <ol className="min-h-0 flex-1 overflow-y-auto p-1">
                {chapters.length > 1 &&
                  chapters.map((c, i) => (
                    <li key={`c${i}`}>
                      <button type="button" onClick={() => userSeek(c.from)} className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs text-text-muted hover:bg-white/[0.04]">
                        <Icon name="bookmark" size={10} className="shrink-0 text-gold/70" />
                        <span className="min-w-0 flex-1 truncate">{c.label}</span>
                        <span className="shrink-0 tabular-nums text-[10px] text-text-dim">{sessionClock(c.from)}</span>
                      </button>
                    </li>
                  ))}
                {moments.length === 0 && <li className="px-2 py-3 text-[11px] text-text-dim">No moments of these kinds. The timeline still holds the whole session.</li>}
                {moments.slice(0, 500).map((m, i) => (
                  <li key={i}>
                    <button type="button" onClick={() => userSeek(m.at - 2_000)} className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-white/[0.04]">
                      <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: EVENT_COLOURS[m.kind] }} />
                      <span className="min-w-0 flex-1 truncate">{m.label}</span>
                      <span className="shrink-0 tabular-nums text-[10px] text-text-dim">{sessionClock(m.at)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </>
          )}
          {rec.rights.edit && (
          <section className="max-h-[40%] shrink-0 overflow-y-auto border-t border-card-border p-1" aria-label="Clips from this session" data-testid="session-cuts">
            <h2 className="px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-text-dim">Clips from this session</h2>
            {cuts.length === 0 && <p className="px-2 pb-2 text-[11px] text-text-dim">None yet. Clip the last 30 s, 1 or 2 min from the playhead, or mark in and out.</p>}
            <ul>
              {cuts.map((c) => (
                <li key={c.id} className="flex items-center gap-1 rounded px-1 hover:bg-white/[0.04]">
                  <button type="button" onClick={() => userSeek(c.fromMs)} className="flex min-w-0 flex-1 items-center gap-2 px-1 py-1 text-left text-xs" title="Go to it in the session">
                    <Icon name="film" size={11} className="shrink-0 text-gold/70" />
                    <span className="min-w-0 flex-1 truncate">{c.title || `${sessionClock(c.fromMs)} to ${sessionClock(c.toMs)}`}</span>
                    <span className="shrink-0 tabular-nums text-[10px] text-text-dim">{sessionClock(c.toMs - c.fromMs)}</span>
                  </button>
                  <button type="button" onClick={() => router.push(`/replay/${c.id}`)} className="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-gold hover:bg-gold/10">
                    Studio
                  </button>
                </li>
              ))}
            </ul>
          </section>
          )}
        </aside>
      </div>

      <footer className="shrink-0 border-t border-card-border bg-brown-dark px-3 pb-3 pt-2">
        <Timeline clock={clock} dur={dur} startMs={startMs} session={session} chapters={chapters} moments={moments} marks={marks} found={found} pendingIn={pendingIn} loaded={slots} buffered={byChunks ? buffered : null} onSeek={userSeek} onScrubStart={scrubStart} onScrubEnd={scrubEnd} />

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? 'Pause' : 'Play'}
            title={`${playing ? 'Pause' : 'Play'} (Space)`}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-gold text-brown-dark hover:bg-gold-light"
            data-testid="session-play"
          >
            <Icon name={playing ? 'pause' : 'play'} size={16} />
          </button>
          <IconButton icon="stepBack" label="5 seconds back" kbd="←" onClick={() => userSeek(clock.get() - STEP_MS)} size="sm" />
          <IconButton icon="stepFwd" label="5 seconds on" kbd="→" onClick={() => userSeek(clock.get() + STEP_MS)} size="sm" />
          <TimeReadout clock={clock} dur={dur} startMs={startMs} />
          {session.live && (
            <button
              type="button"
              onClick={goLive}
              aria-pressed={following}
              title={following ? 'Following the recording as it comes in' : 'Back to live'}
              className={`inline-flex h-6 items-center gap-1.5 rounded px-1.5 text-[10px] font-semibold uppercase tracking-wider ${following ? 'bg-accent-red text-white' : 'border border-accent-red/60 text-accent-red hover:bg-accent-red/10'}`}
              data-testid="session-live"
            >
              <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${following ? 'animate-pulse bg-white' : 'bg-accent-red'}`} />
              Live
            </button>
          )}
          <div role="group" aria-label="Speed" className="inline-flex overflow-hidden rounded border border-card-border">
            {SPEEDS.map((x) => (
              <button key={x} type="button" aria-pressed={speed === x} onClick={() => changeSpeed(x)} className={`h-7 px-2 font-mono text-[11px] tabular-nums ${speed === x ? 'bg-gold/15 text-gold' : 'text-text-muted hover:text-foreground'}`}>
                {x}x
              </button>
            ))}
          </div>
          <SoundControls heardDefault={ownerHeard} />
          {!portrait && <PictureButton rsn={rec.ownerName || 'the player'} settings={view.settings} state={view.picture} />}
          {rec.rights.owner && voiceOn() && <SessionVoice sessionId={session.id} startMs={startMs} clock={clock} scene={() => scenes.current[live.current.active] ?? null} speed={() => live.current.speed} />}
          <ReplayProblemButton scene={() => scenes.current[live.current.active] ?? null} sessionId={session.id} at={sessionMsOf} surface="session" />
          {editing && (
          <div role="group" aria-label="Clip the last" className="inline-flex items-center overflow-hidden rounded border border-card-border">
            <span className="px-2 text-[11px] text-text-dim">
              <Icon name="scissors" size={11} className="mr-1 inline" />
              Clip last
            </span>
            {QUICK_CLIPS.map((q) => (
              <button key={q.ms} type="button" disabled={busy} onClick={() => quickClip(q.ms)} className="h-7 border-l border-card-border px-2 text-[11px] text-foreground/85 hover:bg-gold/10 hover:text-gold disabled:opacity-40">
                {q.label}
              </button>
            ))}
          </div>
          )}

          {editing && (
          <div className="ml-auto flex flex-wrap items-center gap-2" data-testid="session-edit-tools">
            <button type="button" className={toolBtn} onClick={markIn} title="Mark in at the playhead (I)">
              <Icon name="inPoint" size={12} />
              {pendingIn == null ? 'Mark in' : `In ${sessionClock(pendingIn)}`}
            </button>
            <button type="button" className={toolBtn} onClick={markOut} title="Mark out at the playhead (O)">
              <Icon name="outPoint" size={12} />
              Mark out
            </button>
            {marks.map((m, i) => (
              <span key={i} className="inline-flex h-7 items-center gap-1 rounded border border-gold/40 bg-gold/10 pl-2 text-[11px] tabular-nums text-gold">
                <button type="button" onClick={() => userSeek(m.inMs)} title="Go to it">
                  {sessionClock(m.inMs)} to {sessionClock(m.outMs)}
                </button>
                <button type="button" onClick={() => setMarks((x) => x.filter((_, j) => j !== i))} aria-label="Remove this stretch" className="px-1.5 text-gold/70 hover:text-gold">
                  <Icon name="cross" size={9} />
                </button>
              </span>
            ))}
            <Input aria-label="Name for the clip" placeholder="Name it (optional)" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} className="h-8 w-40 px-2 py-0 text-xs" />
            <button type="button" className={primaryBtn} onClick={openAll} disabled={busy} title={marks.length ? undefined : 'Opens the last minute; mark in and out to pick a stretch'} data-testid="session-open">
              <Icon name="scissors" size={13} />
              {busy ? 'Keeping it…' : marks.length > 1 ? `Open all ${marks.length} in studio` : marks.length ? 'Open in studio' : 'Open last minute in studio'}
            </button>
            {marks.length > 0 && (
              <button type="button" className={toolBtn} onClick={() => void splitMarks()} disabled={busy} title="Each marked stretch becomes a clip of its own, in Clips from this session" data-testid="session-split">
                <Icon name="scissors" size={12} />
                {marks.length > 1 ? `Split into ${marks.length} clips` : 'Keep as a clip'}
              </button>
            )}
          </div>
          )}
        </div>
        <p className="mt-1.5 text-[11px] text-text-dim" role="status">
          {!editing ? (msg ?? (rec.rights.edit ? 'Watching. Switch to Edit to cut clips from it; the recording itself is never changed.' : `Recorded by ${rec.ownerName}.`)) : msg ??
            (marks.length
              ? `${marks.length} of ${MAX_SOURCES} stretches marked. They open in the studio as one video, each kept as your own replay.`
              : `Mark in and out (each up to ${CUT_MAX_MS / 60_000} min, ${MAX_SOURCES} at most) to cut stretches. Kept until ${new Date(session.expiresAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}; what you cut stays after that.`)}
        </p>
      </footer>
    </div>
  );
}

/** The first window's slot starts where the player opens (its picture is not there yet). */
/** The overview's chunk rows as the buffer reads them. */
function bufferChunks(rows: readonly [number, number, number, number][]): BufferChunk[] {
  return rows.map(([seq, from, to, bytes]) => ({ seq, from, to, bytes }));
}

function want0(ms: number) {
  return { slot: 0, ms };
}

function TimeReadout({ clock, dur, startMs }: { clock: Clock; dur: number; startMs: number }) {
  const t = useClock(clock);
  return (
    <span className="whitespace-nowrap font-mono text-xs tabular-nums" data-testid="session-time" title={`Played at ${wallClock(startMs, t)}`}>
      <span className="text-foreground">{sessionClock(t)}</span>
      <span className="text-text-dim"> / {sessionClock(dur)}</span>
    </span>
  );
}

/** The whole session as one bar: chapters, held stretches, moments, marks, what is loaded, the playhead; click or drag to seek, hover for the time and the chapter. */
function Timeline({
  clock,
  dur,
  startMs,
  session,
  chapters,
  moments,
  marks,
  found,
  pendingIn,
  loaded,
  buffered,
  onSeek,
  onScrubStart,
  onScrubEnd,
}: {
  clock: Clock;
  dur: number;
  startMs: number;
  session: SessionView;
  chapters: Chapter[];
  moments: SessionView['moments'];
  marks: Mark[];
  /** Picked in Find moments. */
  found: Mark[];
  pendingIn: number | null;
  /** Stretches built to play at once. */
  loaded: Slot[];
  /** Stretches fetched and held (null: the page fetches each stretch whole, the built ones show instead). */
  buffered: [number, number][] | null;
  onSeek: (ms: number) => void;
  /** A press on the bar starts a scrub (the picture follows the drag), letting go ends it. */
  onScrubStart: () => void;
  onScrubEnd: () => void;
}) {
  const t = useClock(clock);
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  const [hover, setHover] = useState<{ x: number; ms: number } | null>(null);
  const pct = (ms: number) => `${(Math.max(0, Math.min(dur, ms)) / dur) * 100}%`;
  const at = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = bar.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return null;
    const x = Math.max(0, Math.min(r.width, e.clientX - r.left));
    return { x, ms: (x / r.width) * dur };
  };
  const near = hover ? moments.find((m) => Math.abs(m.at - hover.ms) < dur / 150) : null;
  const chapter = hover ? chapterAt(chapters, hover.ms) : null;
  return (
    <div
      ref={bar}
      role="slider"
      tabIndex={0}
      aria-label="Playhead"
      aria-valuemin={0}
      aria-valuemax={Math.round(dur / 1000)}
      aria-valuenow={Math.round(t / 1000)}
      aria-valuetext={sessionClock(t)}
      data-testid="session-timeline"
      onPointerDown={(e) => {
        const p = at(e);
        if (!p) return;
        drag.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        onScrubStart();
        onSeek(p.ms);
      }}
      onPointerMove={(e) => {
        const p = at(e);
        setHover(p);
        if (drag.current && p) onSeek(p.ms);
      }}
      onPointerUp={() => {
        if (!drag.current) return;
        drag.current = false;
        onScrubEnd();
      }}
      onPointerCancel={() => {
        if (!drag.current) return;
        drag.current = false;
        onScrubEnd();
      }}
      onPointerLeave={() => setHover(null)}
      className="relative h-14 cursor-pointer touch-none select-none rounded border border-card-border bg-black/40 outline-none focus-visible:border-gold/60"
    >
      {chapters.map((c, i) => (
        <span
          key={i}
          aria-hidden
          className={`absolute top-0 flex h-4 items-center overflow-hidden border-r border-black/60 px-1 text-[9px] leading-none ${i % 2 ? 'bg-white/[0.07]' : 'bg-white/[0.12]'} text-foreground/70`}
          style={{ left: pct(c.from), width: pct(c.to - c.from) }}
        >
          <span className="truncate">{c.label}</span>
        </span>
      ))}
      {session.spans.map(([f, to], i) => (
        <span key={i} aria-hidden className="absolute bottom-4 top-6 bg-white/[0.08]" style={{ left: pct(f), width: pct(Math.max(to - f, dur / 1000)) }} />
      ))}
      {buffered?.map(([f, to], i) => <span key={`b${i}`} aria-hidden className="absolute bottom-0 h-[3px] bg-white/25" style={{ left: pct(f), width: pct(to - f) }} data-testid="session-buffered" />)}
      {loaded.map((w, i) => (w ? <span key={i} aria-hidden className={`absolute bottom-0 h-[3px] ${buffered ? 'bg-gold/50' : 'bg-white/20'}`} style={{ left: pct(w.from), width: pct(w.to - w.from) }} /> : null))}
      <span aria-hidden className="absolute bottom-4 left-0 top-6 bg-gold/25" style={{ width: pct(t) }} />
      {marks.map((m, i) => (
        <span key={i} aria-hidden className="absolute bottom-0 top-4 border-x-2 border-gold bg-gold/15" style={{ left: pct(m.inMs), width: pct(m.outMs - m.inMs) }} />
      ))}
      {found.map((m, i) => (
        <span key={`f${i}`} aria-hidden className="absolute bottom-0 top-4 border-x border-dashed border-gold/70 bg-gold/10" style={{ left: pct(m.inMs), width: pct(m.outMs - m.inMs) }} data-testid="session-found" />
      ))}
      {pendingIn != null && <span aria-hidden className="absolute bottom-0 top-4 w-0.5 bg-gold" style={{ left: pct(pendingIn) }} />}
      {moments.map((m, i) => (
        <span key={i} aria-hidden className="absolute top-[18px] h-2.5 w-[2px] -translate-x-1/2 rounded-sm" style={{ left: pct(m.at), background: EVENT_COLOURS[m.kind] }} />
      ))}
      <span aria-hidden className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white" style={{ left: pct(t) }} data-testid="session-playhead" />
      {hover && (
        <span
          aria-hidden
          className="pointer-events-none absolute -top-12 z-10 -translate-x-1/2 whitespace-nowrap rounded border border-card-border bg-black/90 px-2 py-1 text-[10px] leading-tight text-white"
          style={{ left: Math.max(60, hover.x) }}
          data-testid="session-hover"
        >
          <span className="block font-mono tabular-nums">
            {sessionClock(hover.ms)}, {wallClock(startMs, hover.ms)}
          </span>
          <span className="block text-white/70">{near ? near.label : (chapter?.label ?? '')}</span>
        </span>
      )}
      <span aria-hidden className="absolute bottom-0.5 left-1.5 text-[10px] tabular-nums text-text-dim">0:00</span>
      <span aria-hidden className="absolute bottom-0.5 right-1.5 text-[10px] tabular-nums text-text-dim">{sessionClock(dur)}</span>
    </div>
  );
}

/**
 * The session's voice (lib/voice): its mic and PC audio tracks played with the picture, and the
 * track mixer. Kept apart from the player so the player's own work stays untouched.
 */
function SessionVoice({ sessionId, startMs, clock, scene, speed }: { sessionId: number; startMs: number; clock: Clock; scene: () => ViewerScene | null; speed: () => number }) {
  const { confirm } = useDialog();
  const voice = useRecordedVoice({ sessionId }, { tapeMs: () => startMs + clock.get(), playing: () => !!scene()?.playback.playing(), speed });
  if (!voice.tracks.length) return <TrackMixer voice={[]} />;
  const remove = async () => {
    if (!(await confirm({ title: 'Delete the voice of this recording?', body: 'Its mic and PC audio go for good. The replay stays.', confirmLabel: 'Delete', tone: 'danger' }))) return;
    await fetch(`/api/replays/sessions/${sessionId}/voice`, { method: 'DELETE' }).catch(() => null);
    voice.reload();
  };
  return <TrackMixer voice={voice.tracks} onDeleteVoice={() => void remove()} />;
}
