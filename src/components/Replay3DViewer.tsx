'use client';

import { lazy, Suspense, type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import HudOverlay from '@/components/replay3d/HudOverlay';
import SoundControls from '@/components/replay3d/SoundControls';
import ClipVoice from '@/components/voice/ClipVoice';
import Switch from '@/components/Switch';
import { clanFetch } from '@/lib/clanFetch';
import type { FlatStore, GameCamera, Playback, Replay3D, Replay3DView, ReplayCache } from '@/lib/replay3d';
import type { ReplayAudioHandle } from '@/lib/replay3d/audio';
import type { HudWorld, MapTiles, MinimapIcon, MinimapImage, RecordedLocs } from '@/lib/replay3d/hud';
import { liveLeavesScene } from '@/lib/liveBuffer';
import { boxOfAspect, canvasesByTick, clientSize, fitClient, viewportIn, type Rect } from '@/lib/replay3d/clientFrame';
import { gameViews } from '@/lib/replay3d/gameView';
import { brbAt, pauseAt } from '@/lib/replay3d/overlays/hub';
import { hiddenGroups, type HideChoice } from '@/lib/replay3d/privacy';
import PausedCard from '@/components/replay3d/PausedCard';
import BrbCard from '@/components/replay3d/BrbCard';
import HideChips from '@/components/replay3d/HideChips';
import PluginsMenu from '@/components/replay3d/PluginsMenu';
import { DEFAULT_PLUGIN_PREFS, parsePluginPrefs, PLUGIN_PREFS_KEY, serializePluginPrefs, type LookChoice, type PluginPrefs } from '@/lib/replay3d/pluginPrefs';
import { voiceOn } from '@/lib/voice/voiceDropped';

// The clip maker (camera direction + video export) loads only when asked for.
const Director = lazy(() => import('./replay3d/Director'));

type Status = { kind: 'loading'; text: string; progress?: number } | { kind: 'ready'; text: string } | { kind: 'error'; text: string; retry?: boolean };

/**
 * The loading steps in the order prefetchScene reports them (its onPhase fires as each ends), then
 * the hitsplats and the interface, with their rough share of a replay's game data.
 */
const LOAD_STEPS = [
  { label: 'the map', share: 15 },
  { label: 'the models', share: 45 },
  { label: 'textures and animations', share: 25 },
  { label: 'skeletons', share: 7 },
  { label: 'hitsplats', share: 2 },
  { label: 'the interface', share: 6 },
];

const SPEEDS = [0.5, 1, 2];

/** Lets the page draw a frame before the next long step of a load. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Builds a seek is waiting on (a session stretch shown as soon as it is made) under way now. Work done
 * in idle time (stretches built behind the one playing, places built ahead: warmSessionStretch) holds
 * off while there are any, so the one wanted gets the main thread to itself.
 */
let awaitedBuilds = 0;
/** A turn for idle-time work: a frame drawn, then as long as an awaited build runs. */
const idleTurn = async (stillIdle: () => boolean = () => true) => {
  await breathe();
  // At most a few seconds a turn (a build that never said it was done can't hold idle work for good).
  for (let i = 0; i < 75 && awaitedBuilds > 0 && stillIdle(); i++) await new Promise<void>((r) => setTimeout(r, 40));
};

/**
 * What the viewers of one recorded session share (their `shareKey`): the game data already fetched
 * (each stretch the session player loads needs much the same files, and they come in batches whose
 * addresses differ, so the browser's own cache rarely has them) and the last few stretches' replays,
 * so a seek back, or to a part seen before, fetches nothing again. One session at a time.
 */
type Shared = { key: string; store: FlatStore | null; making?: Promise<unknown>; replays: Map<string, Replay3D> };
let shared: Shared | null = null;
const SHARED_REPLAYS_MAX = 6;
/** How many other places' maps are fetched at once while a replay loads (nearest the start first). */
const AREAS_AT_ONCE = 2;
/** Other places' maps a session's stretch keeps built (lib/replay3d followAreas `keep`). */
const PLACES_KEPT = 3;
/** Main-thread time a slice of a session stretch a seek waits for may take (one behind the playing one takes lib BUILD_SLICE_MS). */
const SEEK_SLICE_MS = 24;
const sharedFor = (key: string): Shared => (shared?.key === key ? shared : (shared = { key, store: null, replays: new Map() }));

/**
 * The cache for a replay over its session's shared store: the first made makes the store, and any
 * asked for meanwhile wait for it (two stretches loading at once made two stores, so neither found
 * the other's game data or built maps).
 */
async function sharedCache(lib: typeof import('@/lib/replay3d'), sh: ReturnType<typeof sharedFor> | null, replay: Replay3D, signal: AbortSignal) {
  if (sh && !sh.store && sh.making) await sh.making.catch(() => undefined);
  const making = lib.cacheForReplay(replay, signal, { musicLater: true, ...(sh?.store ? { store: sh.store } : {}) });
  if (sh && !sh.store)
    sh.making = making.then((c) => {
      sh.store ??= c.store;
    });
  const cache = await making;
  // A session spanning a game update goes on with the newer build's store.
  if (sh && (!sh.store || sh.store.cacheId !== cache.store.cacheId)) sh.store = cache.store;
  return cache;
}

/**
 * Fetches the game data a stretch of a session will draw (its places' maps, models, animations,
 * hitsplats, overheads and interface) into the session's shared store, before any viewer is made for
 * it (the session player warms the stretches ahead and the likely seek targets): when one is, its
 * load finds everything held and goes straight to building. Nothing is drawn here; with `build`, its places' maps are built and kept (lib/replay3d prebuildPlaces).
 */
export async function warmSessionStretch(shareKey: string, replay: Replay3D, signal: AbortSignal, opts: { build?: boolean } = {}): Promise<void> {
  const lib = await import('@/lib/replay3d');
  const sh = sharedFor(shareKey);
  const cache = await sharedCache(lib, sh, replay, signal);
  const places = lib.sceneAreas(replay.frames, replay.looks);
  const all = lib.replayNeedsAll(replay.frames, replay.looks);
  const [first, ...rest] = places.areas;
  await Promise.all([
    first ? lib.prefetchScene(cache, { ...all, area: first.needs.area, instances: first.needs.instances }, { signal }) : lib.prefetchScene(cache, all, { signal }),
    lib.inTurns(rest, 1, (a) => lib.prefetchScene(cache, a.needs, { signal }), signal),
    lib.prefetchHitsplats(cache, lib.hitTypesOf(replay), signal),
    lib.prefetchOverheads(cache, replay.frames, signal),
    replay.frames.some((f) => f[5] != null) ? lib.prefetchHud(cache, replay.frames, { signal, looks: replay.looks }) : null,
  ]);
  // Then every place it visits built and kept (a few milliseconds at a time), so a seek there only
  // copies the map onto its viewer's GPU.
  // Its sounds fetched and rendered ahead too (the banks share them), so its viewer plays them at once.
  await (await import('@/lib/replay3d/audio')).prefetchReplaySound(replay.frames, cache, signal, { render: true });
  if (opts.build) await lib.prebuildPlaces(cache, replay.frames, replay.looks, { signal, yieldTo: () => idleTurn() });
}

/**
 * Notes the replay loc slots of a session's stretch (lib/replay3d noteReplacedSlots) without fetching
 * or building anything: done for every stretch early, so the first maps built already hold apart what
 * every stretch needs and serve them all. False until the session's store is there (a viewer made it).
 */
export async function noteSessionStretch(shareKey: string, replay: Replay3D, signal: AbortSignal): Promise<boolean> {
  const sh = sharedFor(shareKey);
  if (!sh.store) return false;
  const lib = await import('@/lib/replay3d');
  const cache = await sharedCache(lib, sh, replay, signal);
  // The loc configs are in once a stretch has loaded (the slots' layers come from them).
  if (!cache.store.holds(lib.IDX.CONFIGS, lib.CONFIG.LOC)) return false;
  lib.noteReplacedSlots(cache, replay.frames);
  return true;
}

/** What the viewer hands a page that drives it (the replay studio): the loaded scene and its controls. */
export interface ViewerScene {
  view: Replay3DView;
  replay: Replay3D;
  cache: ReplayCache;
  playback: Playback;
  cam: GameCamera;
  /** The recording player's key (what "Follow me" follows). */
  me: string | null;
  /** Follows `key` (snapping the camera onto it) or stops following (null). */
  follow: (key: string | null) => void;
  /** What the HUD's minimap shows now (null until its map is ready). */
  world: () => HudWorld | null;
  /** The replay's game sound, playing along with the playback (null: it recorded none). */
  audio: ReplayAudioHandle | null;
  /**
   * A live stream's replay grew (components/live/LivePlayer): `next` is the whole replay now, its
   * oldest `dropped` ticks gone and `added` new ones at the end. What the new ticks draw is fetched,
   * then the scene plays on from the same moment. False (nothing changed) when the new ticks leave the
   * map that was built (a teleport, the next room of a raid): the page builds the scene again there.
   */
  extend: (next: Replay3D, dropped: number, added: number) => Promise<boolean>;
}

/**
 * The 3D replay view: fetches the replay (or uses the built-in sample), then in one loading phase
 * every cache group the whole replay needs (map, models, animations, hitsplats, the interface), draws
 * the map around everyone and plays it (lib/replay3d/playback.ts), the camera following the player,
 * with the player's interface on top following the same clock. Drag to orbit, scroll to zoom.
 * "Make a clip" opens the Director on the same playback. three.js and the cache decoders load only
 * here, on the client.
 */
export default function Replay3DViewer({
  id,
  src,
  data,
  fixture,
  bare = false,
  hud = true,
  plugins,
  hiddenPlugins,
  look,
  autoplay = true,
  onScene,
  pointer,
  frameAspect,
  fillFrame = false,
  idle = false,
  shareKey,
  startAt,
  retries = 0,
  onFailed,
  hide,
  cameraKey = true,
}: {
  id: number;
  /** C takes the camera back to the player's while it is steered; false where the page's own C means something else (the live page's Clip this). */
  cameraKey?: boolean;
  /** Interfaces not to draw, chosen by the page around a bare view (a live stream's viewer). */
  hide?: ReadonlySet<number>;
  /** Where to load the replay from instead of /api/replays/:id (a stretch of a recorded session). */
  src?: string;
  /** A replay already in hand, played instead of loading one (a live stream's, components/live/LivePlayer). */
  data?: Replay3D;
  fixture: boolean;
  /** Just the 3D view filling its parent (no card, controls or clip maker): a page around it drives it through `onScene`. */
  bare?: boolean;
  /** Draw the player's interface over the scene. */
  hud?: boolean;
  /** Draw the player's RuneLite plugin overlays (bare: the page's switch; else the viewer's own, on by default). */
  plugins?: boolean;
  /** Bare: plugins the page draws as though off (overlays/catalog ids; a studio segment's choice). */
  hiddenPlugins?: readonly string[];
  /** Bare: the page's Look (else the viewer's own). */
  look?: LookChoice;
  /** Start playing once loaded. */
  autoplay?: boolean;
  /** Called once the scene is ready (and with null when it goes away). */
  onScene?: (scene: ViewerScene | null) => void;
  /**
   * Read each frame: whether to draw the recorded mouse and click crosses (default: always). They sit
   * in the game window's pixels, so a page that moves the camera off the player's own view hides them.
   */
  pointer?: () => boolean;
  /**
   * Fit the client into the largest box of this shape (width / height) in the view, as a video of that
   * shape would (the studio's 9:16 and 1:1). Default: the whole view.
   */
  frameAspect?: number;
  /**
   * Fill that box with the scene instead (the studio's filled 9:16 and 1:1, studio/reel.ts): no client
   * fitted in it, the page drives the camera.
   */
  fillFrame?: boolean;
  /** Built ahead and off screen (the session player's next stretch): drawn once, then not until it is shown. */
  idle?: boolean;
  /** Tries again by itself after a failure that may pass (the connection, the server): this many times, 1 s, 2 s, 4 s… apart. */
  retries?: number;
  /** Called once it has given up (the failure stays shown, with its Retry button). */
  onFailed?: () => void;
  /** Viewers with the same key share their fetched game data and replays (the stretches of one session). */
  shareKey?: string;
  /**
   * Where it will first be shown (the recorded wall-clock ms of a tick; read once the replay is in): the
   * map is built for the place and instance there, not the first tick's (a raid's later room built twice).
   */
  startAt?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const outer = useRef<HTMLDivElement>(null);
  /** The client's canvas and its game view on it (client pixels), once the replay is in (clientFrame.ts). */
  const [shape, setShape] = useState<{ client: readonly [number, number]; view: Rect } | null>(null);
  /** Where the client sits in the view (CSS pixels): always its recorded size, scaled whole, black bars round it. */
  const [frameAt, setFrameAt] = useState<Rect | null>(null);
  useEffect(() => {
    const el = outer.current;
    if (!el || !shape) return;
    const place = () => {
      const b = boxOfAspect(el.clientWidth, el.clientHeight, frameAspect ?? 0);
      if (fillFrame) {
        const r = { x: Math.round(b.x), y: Math.round(b.y), w: Math.max(1, Math.round(b.w)), h: Math.max(1, Math.round(b.h)) };
        setFrameAt((o) => (o && o.x === r.x && o.y === r.y && o.w === r.w && o.h === r.h ? o : r));
        return;
      }
      const f = fitClient(b.w, b.h, shape.client);
      const x = Math.round(b.x + f.x);
      const y = Math.round(b.y + f.y);
      const w = Math.max(1, Math.round(shape.client[0] * f.scale));
      const h = Math.max(1, Math.round(shape.client[1] * f.scale));
      setFrameAt((o) => (o && o.x === x && o.y === y && o.w === w && o.h === h ? o : { x, y, w, h }));
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [shape, frameAspect, fillFrame]);
  const overlayHost = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const [scene, setScene] = useState<ViewerScene | null>(null);
  /** Bumped each time a live stream's replay grows, so the interface reads its new ticks. */
  const [grown, setGrown] = useState(0);
  /** The browser draws WebGL without the graphics card (hardware acceleration off): said, as it plays slowly. */
  const [softwareGl, setSoftwareGl] = useState(false);
  const sceneSink = useRef(onScene);
  const startRef = useRef(startAt);
  const idleRef = useRef(idle);
  const pointerGate = useRef(pointer);
  useEffect(() => {
    sceneSink.current = onScene;
    startRef.current = startAt;
    idleRef.current = idle;
    pointerGate.current = pointer;
  });
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [tickMs, setTickMs] = useState(0);
  const [status, setStatus] = useState<Status>({
    kind: 'loading',
    text: 'Loading the replay…',
  });
  const [directing, setDirecting] = useState(false);
  /** Showing the player's own recorded camera (until they steer). */
  const [ownView, setOwnView] = useState(false);
  /** Bumped by the Retry button: runs the whole load again (the browser keeps what already came). */
  const [attempt, setAttempt] = useState(0);
  /** The tries made by itself since the last success (see `retries`). */
  const autoTries = useRef(0);
  const failedSink = useRef(onFailed);
  useEffect(() => {
    failedSink.current = onFailed;
  });
  useEffect(() => {
    if (status.kind === 'ready') autoTries.current = 0;
    if (status.kind !== 'error') return;
    if (!status.retry || autoTries.current >= retries) {
      failedSink.current?.();
      return;
    }
    const wait = 1_000 * 2 ** autoTries.current++;
    const t = setTimeout(() => {
      setStatus({ kind: 'loading', text: 'Loading the replay…' });
      setAttempt((a) => a + 1);
    }, wait);
    return () => clearTimeout(t);
  }, [status, retries]);
  /** The actor the camera follows (null: free). */
  const [following, setFollowing] = useState<string | null>(null);
  /** The viewer's own Plugins menu, kept in this browser (a bare view follows its page's `plugins`, `hiddenPlugins`, `look`). */
  const [prefs, setPrefs] = useState<PluginPrefs>(DEFAULT_PLUGIN_PREFS);
  useEffect(() => {
    try {
      setPrefs(parsePluginPrefs(localStorage.getItem(PLUGIN_PREFS_KEY)));
    } catch {
      // Storage blocked: the defaults for this visit.
    }
  }, []);
  const savePrefs = useCallback((p: PluginPrefs) => {
    setPrefs(p);
    try {
      localStorage.setItem(PLUGIN_PREFS_KEY, serializePluginPrefs(p));
    } catch {
      // Storage blocked or full: kept for this visit only.
    }
  }, []);
  const showPlugins = bare ? plugins !== false : prefs.on;
  const hiddenList = bare ? hiddenPlugins : prefs.hidden;
  const hiddenKey = (hiddenList ?? []).join(',');
  const hiddenIds = useMemo(() => new Set(hiddenKey ? hiddenKey.split(',') : []), [hiddenKey]);
  const lookNow: LookChoice = bare ? (look ?? 'recorded') : prefs.look;
  useEffect(() => {
    scene?.playback.setHiddenPlugins(hiddenIds);
  }, [scene, hiddenIds]);
  useEffect(() => {
    scene?.playback.setLook(lookNow);
  }, [scene, lookNow]);
  /** Interfaces this viewer chose not to see (lib/replay3d/privacy). */
  const [hideChoices, setHideChoices] = useState<HideChoice[]>([]);
  const hideSet = useMemo(() => hiddenGroups(hideChoices), [hideChoices]);
  useEffect(() => {
    scene?.playback.setPluginOverlays(showPlugins);
  }, [scene, showPlugins]);
  /** "Smooth animations": frames tweened as RuneLite's Animation Smoothing draws them (on by default). */
  const [smoothOn, setSmoothOn] = useState(true);
  useEffect(() => {
    scene?.playback.setAnimationSmoothing(smoothOn);
  }, [scene, smoothOn]);
  useEffect(() => {
    if (!scene) return;
    scene.view.renderer.setPaused(idle);
  }, [scene, idle]);
  /** The camera was steered away from the player's recorded one: offer the way back. */
  const steered = !!scene?.cam.recorded && !ownView;
  const playerCamera = useCallback(() => {
    if (!scene) return;
    scene.cam.reset();
    scene.follow(scene.me);
    scene.cam.useRecorded();
  }, [scene]);
  // C goes back to the player's camera while it is steered (wherever focus is, but not while typing).
  // Caught first, so a page's own C (the studio's next shot) applies only when there is no way back to offer.
  useEffect(() => {
    if (!steered || idle || !cameraKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'c' && e.key !== 'C') return;
      const el = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      playerCamera();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [steered, idle, playerCamera, cameraKey]);

  useEffect(() => {
    const abort = new AbortController();
    let dispose: (() => void) | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let loaded = false;
    const loadStart = performance.now();
    // Rendering problems go to Anvil staff (lib/replay3d/problemWatch); set once the replay is known.
    let watch: typeof import('@/lib/replay3d/problemWatch') | null = null;
    let where: import('@/lib/replay3d/problemWatch').WatchWhere | null = null;
    (async () => {
      const [lib, audioLib, problems] = await Promise.all([import('@/lib/replay3d'), import('@/lib/replay3d/audio'), import('@/lib/replay3d/problemWatch')]);
      watch = problems;
      if (!lib.webgl2Supported()) {
        setStatus({
          kind: 'error',
          text: 'This browser can’t draw 3D (WebGL2 is off or missing). Try another browser, or turn on hardware acceleration.',
        });
        return;
      }
      if (lib.softwareWebgl()) setSoftwareGl(true);
      let replay: Replay3D;
      const sh = shareKey && !fixture ? sharedFor(shareKey) : null;
      // The game builds list, asked for while the replay comes (it is kept for the page).
      if (!fixture) void lib.fetchCacheVersions();
      if (fixture) {
        const sample = (await import('@/lib/replay3d/fixture')).FIXTURE_REPLAY;
        // With made-up sound effects and music, until real recordings carry them.
        replay = { ...sample, frames: (await import('@/lib/replay3d/audio/fixtureSound')).withFixtureSound(sample.frames) };
      } else if (data) {
        replay = data;
      } else if (sh && src && sh.replays.has(src)) {
        replay = sh.replays.get(src)!;
        // The most recently used stay longest.
        sh.replays.delete(src);
        sh.replays.set(src, replay);
      } else {
        const r = await clanFetch(src ?? `/api/replays/${id}`, { signal: abort.signal });
        if (!r.ok) {
          setStatus({
            kind: 'error',
            text: r.status === 404 ? 'This replay isn’t there, or isn’t yours to see.' : `Couldn’t load the replay (${r.status}).`,
            // The server busy or down: it may answer the next time.
            retry: r.status >= 500 || r.status === 429,
          });
          return;
        }
        replay = (await r.json()) as Replay3D;
        if (sh && src) {
          sh.replays.set(src, replay);
          while (sh.replays.size > SHARED_REPLAYS_MAX) sh.replays.delete(sh.replays.keys().next().value!);
        }
      }
      where = problems.viewerWhere({ id, src, bare, fixture, replay: replay as Replay3D & { plugin?: unknown } });
      const first = replay.frames[0];
      if (!first) {
        setStatus({ kind: 'error', text: 'This replay has no ticks.' });
        return;
      }
      // The client as recorded: the scene and the interface are laid out at its size, then fitted whole.
      const client = clientSize(replay.frames);
      setShape({ client, view: viewportIn(client, gameViews(replay.frames)[0]) });

      // One loading phase for everything the replay draws, with a running readout and a bar. Each
      // step's groups are only known once the step before has landed, so the bar gives every step a
      // fixed share (roughly its share of the bytes) and fills that share as its groups arrive.
      // Where the recording player goes (a raid's rooms, a teleport): a map for each place, the first built first.
      const places = lib.sceneAreas(replay.frames, replay.looks);
      const at = startRef.current;
      let tick0 = 0;
      if (at != null) while (tick0 + 1 < replay.frames.length && (replay.frames[tick0 + 1][0] as number) <= at) tick0++;
      // Past the area cap some ticks have no map (never another place's): noted, and if the start is
      // one of them the nearest place is built first (followAreas hides it there).
      if (places.capped > 0 && where) problems.reportProblem('scene_area_cap', `over ${lib.SCENE_AREAS_MAX}`, { areas: places.areas.length, ticks: places.capped }, where);
      const nearest = lib.areasByNearness(places.byTick, places.areas.length, tick0);
      const area0 = (places.byTick[tick0] ?? 0) >= 0 ? (places.byTick[tick0] ?? 0) : (nearest[0] ?? 0);
      const place0 = places.areas[area0];
      const all = lib.replayNeedsAll(replay.frames, replay.looks);
      const needs = place0 ? { ...all, area: place0.needs.area, instances: place0.needs.instances } : all;
      // The game build it was recorded on (and newer ones for anything that build lacks); a session's
      // viewers share what was already fetched from that build.
      const cache = await sharedCache(lib, sh, replay, abort.signal);
      const store = cache.store;
      const hasHud = replay.frames.some((f) => f[5] != null);
      const steps = LOAD_STEPS.filter((st) => st.label !== 'the interface' || hasHud);
      const total = steps.reduce((n, st) => n + st.share, 0);
      let step = 0;
      let before = 0;
      let base = { planned: 0, loaded: 0 };
      let shown = 0;
      const next = () => {
        before += steps[step]?.share ?? 0;
        step = Math.min(step + 1, steps.length - 1);
        base = { planned: store.groupsPlanned, loaded: store.groupsLoaded };
      };
      const show = () => {
        const planned = store.groupsPlanned - base.planned;
        const within = planned > 0 ? (store.groupsLoaded - base.loaded) / planned : 0;
        // Never backwards: the other loads add files to the count as they go.
        const done = (shown = Math.max(shown, (before + (steps[step]?.share ?? 0) * Math.min(1, within)) / total));
        const kb = Math.round(store.bytesFetched / 1024);
        setStatus({
          kind: 'loading',
          text: `Loading the game data: ${steps[step]?.label ?? ''} (${kb} KB, ${store.groupsLoaded} of ${store.groupsPlanned} files)…`,
          progress: Math.min(1, Math.max(0, done)),
        });
      };
      show();
      poll = setInterval(show, 200);
      // Everything is asked for at once: the first place's map (its steps drive the readout), the other
      // places' maps (most of their models and animations are the first's; a few at a time, nearest the
      // start first), the hitsplats, overheads and the interface. Each is a few round trips that wait on the one before; side by side they overlap
      // (the store asks for a file once however many want it).
      // The sounds fetched alongside (not waited for: the picture never waits on them), so they are in
      // when it is.
      if (!fixture) void audioLib.prefetchReplaySound(replay.frames, cache, abort.signal);
      const [stats] = await Promise.all([
        lib.prefetchScene(cache, needs, {
          signal: abort.signal,
          onPhase: () => {
            next();
            show();
          },
        }),
        lib.inTurns(
          nearest.filter((a) => a !== area0).map((a) => places.areas[a]),
          AREAS_AT_ONCE,
          (a) => lib.prefetchScene(cache, a.needs, { signal: abort.signal }),
          abort.signal,
        ),
        lib.prefetchHitsplats(cache, lib.hitTypesOf(replay), abort.signal),
        lib.prefetchOverheads(cache, replay.frames, abort.signal),
        hasHud ? lib.prefetchHud(cache, replay.frames, { signal: abort.signal, looks: replay.looks }) : null,
        cache.musicLoaded,
      ]);
      clearInterval(poll);
      loaded = true;
      if (abort.signal.aborted || !canvas.current) return;

      // In an instance (a raid room, a boss), the map is built as the one in force at the shown tick.
      // Built behind the one playing (idle: the session player's next stretch), a slice at a time so
      // the picture on screen keeps moving; else all at once, nothing else on screen to keep moving.
      // A session's stretch is built in slices even when it is the one awaited (a seek): the last
      // picture stays up and moving (its spinner turning) rather than the page freezing for the build;
      // longer slices then, it is the one thing wanted.
      const sliced = idleRef.current || !!sh;
      const sliceMs = idleRef.current ? lib.BUILD_SLICE_MS : SEEK_SLICE_MS;
      // Awaited (not built behind): idle-time work waits for it. Idle: it waits for any awaited one,
      // unless it becomes the one awaited itself.
      const awaited = sliced && !idleRef.current;
      if (awaited) awaitedBuilds++;
      let counted = awaited;
      const done = () => {
        if (counted) awaitedBuilds--;
        counted = false;
      };
      abort.signal.addEventListener('abort', done);
      const turn = () => idleTurn(() => idleRef.current);
      let view: Awaited<ReturnType<typeof lib.mountReplay3DSliced>>;
      try {
        view = sliced
          ? await lib.mountReplay3DSliced(canvas.current, cache, needs, stats.bounds, place0?.instances[tick0] ?? null, replay.frames, { signal: abort.signal, sliceMs, yieldTo: turn })
          : lib.mountReplay3D(canvas.current, cache, needs, stats.bounds, place0?.instances[tick0] ?? null, replay.frames);
      } catch (e) {
        done();
        throw e;
      }
      // The GPU let go of everything (memory short, a driver reset): the session's other kept maps go too.
      if (sh) view.renderer.canvas.addEventListener('webglcontextlost', () => lib.shedKeptMaps(cache.store), { signal: abort.signal });
      // A stretch built behind the one playing: the page draws a frame between the big steps.
      await breathe();
      if (abort.signal.aborted) {
        view.renderer.dispose();
        return;
      }
      const me = first[2].find((a) => a[0] === 'me') ?? first[2][0];
      if (me) view.renderer.lookAt(me[2], me[3], first[1]);
      // Built behind the one playing (or awaited by a seek): its first moment's actors a few at a time,
      // the page drawing between.
      const behind = sliced;
      const playback = lib.createPlayback(view, replay, {
        follow: me?.[0] ?? null,
        overlayParent: overlayHost.current,
        deferFirstFrame: behind,
      });
      if (behind) {
        const at = playback.tickTime(tick0);
        for (;;) {
          await breathe();
          if (abort.signal.aborted) {
            playback.dispose();
            view.renderer.dispose();
            return;
          }
          if (playback.prepare(at, performance.now() + sliceMs)) break;
          await turn();
        }
        // Its actors' meshes to the GPU too, a few a frame (else its first draw, or the switch to it,
        // uploads them all at once).
        for (;;) {
          await breathe();
          if (abort.signal.aborted) {
            playback.dispose();
            view.renderer.dispose();
            return;
          }
          if (view.renderer.warmRest(performance.now() + sliceMs)) break;
          await turn();
        }
      }
      done();
      // The game's camera controls (drag/keys turn, wheel/pinch zoom, right- or shift-drag pans and
      // lets go, double-click an actor to follow it). Placed after the playback moved the target.
      const { renderer } = view;
      renderer.controls.enabled = false;
      const follow = (key: string | null) => {
        const at = key ? playback.actorPosition(key) : null;
        if (at) renderer.controls.target.set(at.x, at.y + 1, at.z);
        playback.follow(at ? key : null);
        setFollowing(at ? key : null);
      };
      const pick = (x: number, y: number) => {
        const w = renderer.canvas.clientWidth;
        const h = renderer.canvas.clientHeight;
        let best: string | null = null;
        let bestD = 48 * 48;
        for (const key of renderer.actors.keys()) {
          const p = playback.actorPosition(key);
          if (!p) continue;
          p.y += 0.8;
          p.project(renderer.camera);
          if (p.z < -1 || p.z > 1) continue;
          const d = ((p.x * 0.5 + 0.5) * w - x) ** 2 + ((-p.y * 0.5 + 0.5) * h - y) ** 2;
          if (d < bestD) {
            bestD = d;
            best = key;
          }
        }
        if (best) follow(best);
      };
      const cam = new lib.GameCamera(renderer.camera, renderer.controls.target, renderer.canvas, {
        onPan: () => {
          playback.follow(null);
          setFollowing(null);
        },
        onPick: pick,
        onTakeOver: () => setOwnView(false),
        onRecorded: () => setOwnView(true),
      });
      cam.reset();
      // The player's own camera, as recorded (gameView.ts): from where it stood, or back from the
      // followed player by the client's own distance. Used until the user steers.
      const meKey = me?.[0] ?? null;
      // Where the player's camera stood at `ms` (its view at that moment, the player as drawn now).
      const recordedPose = (ms?: number) => {
        const feet = meKey ? playback.actorPosition(meKey) : null;
        if (!feet) return null;
        const v = playback.gameView(ms);
        const c = lib.clientCamera(v, { x: 0, y: 0, h: 0 });
        // Scene axes: x east, y up, z south (client h is down +, y north).
        const forward = feet.clone().set(c.forward.x, -c.forward.h, -c.forward.y);
        const position =
          v.camX != null
            ? renderer.clientToScene(v.camX, v.camY!, v.camZ!)
            : feet.clone().setY(feet.y + lib.FOCAL_HEIGHT / 128).addScaledVector(forward, -lib.cameraDistance(v.pitch) / 128);
        return { position, forward, fov: lib.fitFov(v, renderer.camera.aspect) };
      };
      if (replay.frames.some((f) => lib.frameCam(f))) {
        cam.recorded = () => recordedPose();
        setOwnView(true);
      }
      // The player's field of view (gameView.ts): the recorded one, else fixed mode's.
      const placeCamera = (now: number) => {
        const fov = lib.fitFov(playback.gameView(), renderer.camera.aspect);
        if (Math.abs(renderer.camera.fov - fov) > 0.01) {
          renderer.camera.fov = fov;
          renderer.camera.updateProjectionMatrix();
        }
        cam.update(now);
      };
      renderer.beforeRender.add(placeCamera);
      // The game's sound effects and music, fetched behind the picture and played along with it.
      const audio = audioLib.startReplayAudio(replay.frames, playback, cache);
      // The sound a live stream started later (extend) is the one to stop.
      const audioRef = { audio };
      let unfollow: (() => void) | null = null;
      const unwatch = where ? problems.watchView(view, playback, meKey, where) : null;
      if (where) problems.reportLoadTime(performance.now() - loadStart, where);
      dispose = () => {
        unwatch?.();
        unfollow?.();
        audioRef.audio?.dispose();
        renderer.beforeRender.delete(placeCamera);
        cam.dispose();
        playback.dispose();
        view.renderer.dispose();
      };
      playback.onFrame((ms) => {
        if (fill.current) fill.current.style.width = `${(ms / playback.duration) * 100}%`;
        if (clock.current) clock.current.textContent = `${(ms / 1000).toFixed(1)}s / ${(playback.duration / 1000).toFixed(1)}s`;
        setPlaying((p) => (p === playback.playing() ? p : playback.playing()));
      });
      // The client as it was at the shown tick (a window resized mid-recording): the scene's frame and view
      // follow its canvas, as the interface does (HudOverlay fits each tick's canvas).
      let canvases = canvasesByTick(replay.frames);
      let views = gameViews(replay.frames);
      let framesSeen = replay.frames;
      playback.onTick((i, ms) => {
        setTickMs(ms);
        if (framesSeen !== replay.frames) {
          framesSeen = replay.frames;
          canvases = canvasesByTick(replay.frames);
          views = gameViews(replay.frames);
        }
        const c = canvases[i];
        if (!c) return;
        const v = viewportIn(c, views[i]);
        setShape((o) => (o && o.client[0] === c[0] && o.client[1] === c[1] && o.view.x === v.x && o.view.y === v.y && o.view.w === v.w && o.view.h === v.h ? o : { client: c, view: v }));
      });
      view.renderer.start();
      if (autoplay) playback.play();
      // The HUD's minimap: the scene drawn the client's way once per plane the player stands on (when its
      // sprites have arrived; drawn again when the plane changes, the map reloads or the recorded locs change) with
      // its map function icons, then the player's spot, the camera yaw, everyone's dots, the ground items
      // and the walk-to flag each frame, in world units.
      let built = renderer.builtScene;
      const mapImages = new Map<number, MinimapImage | null>();
      // The map each plane's image was drawn from and the recorded locs it was drawn with: drawn again
      // from the same map when they change (a house's walls and furniture come once it has loaded).
      const mapTiles = new Map<number, MapTiles>();
      const mapLocsDrawn = new Map<number, string>();
      let locsFrames: unknown = null;
      let locsLength = -1;
      let locsByTick: RecordedLocs[] = [];
      const mapIcons = new Map<number, MinimapIcon[]>();
      // Planes whose icons came from the minimap's wider map (the scene's own, if later, don't replace them).
      const wideIcons = new Set<number>();
      // The map was built again (another place, or another instance there): so is the minimap.
      // A session's stretch keeps its other rooms built (a scrub back and forth swaps maps, never builds one).
      unfollow = lib.followAreas(
        view,
        places,
        playback,
        area0,
        () => {
          built = renderer.builtScene;
          mapImages.clear();
          mapTiles.clear();
          mapLocsDrawn.clear();
          mapIcons.clear();
          wideIcons.clear();
        },
        { keep: shareKey ? PLACES_KEPT : 0 },
      );
      const iconsOf = (plane: number): MinimapIcon[] => {
        if (!mapIcons.has(plane)) {
          mapIcons.set(plane, []);
          if (built && hud) void hud.loadMinimapIcons(cache, built, plane, abort.signal).then((icons) => !wideIcons.has(plane) && mapIcons.set(plane, icons), () => undefined);
        }
        return mapIcons.get(plane)!;
      };
      let hud: typeof import('@/lib/replay3d/hud') | null = null;
      let itemTiles: { x: number; y: number; plane: number }[][] = [];
      let flags: ({ x: number; y: number } | null)[] = [];
      let expandedLoading: boolean[] = [];
      let pohIcons: ReturnType<typeof import('@/lib/replay3d/hud').pohIconsByTick> = [];
      void import('@/lib/replay3d/hud').then((m) => {
        hud = m;
        itemTiles = m.groundItemTilesByTick(replay.frames);
        flags = m.destinationsByTick(replay.frames);
        expandedLoading = m.expandedLoadingByTick(replay.frames);
        pohIcons = m.pohIconsByTick(replay.frames);
      });
      const clickSpots = new Map<string, ReturnType<typeof lib.clickSpot>>();
      const toWorld = (p: { x: number; z: number }) => (built ? { x: p.x * 128 + built.bounds.baseX * 128, y: -p.z * 128 + built.bounds.baseY * 128 } : null);
      // Who gets a dot: npcs the client marks (not pets and other unclickable ones), players by team cape.
      const npcDot = new Map<number, boolean>();
      const teams = new Map<string, number>();
      const teamOf = (look: string) => {
        if (!teams.has(look)) {
          let t = 0;
          try {
            t = hud?.lookTeam(replay.looks?.[look], (id) => cache.objTypes.load(id)?.team ?? 0) ?? 0;
          } catch {
            t = 0;
          }
          teams.set(look, t);
        }
        return teams.get(look)!;
      };
      const world = (): HudWorld | null => {
        if (!built || !hud) return null;
        const tick = playback.tickAt(playback.time());
        const plane = replay.frames[tick]?.[1] ?? first[1];
        if (locsFrames !== replay.frames || locsLength !== replay.frames.length) {
          locsFrames = replay.frames;
          locsLength = replay.frames.length;
          locsByTick = hud.recordedLocsByTick(replay.frames);
        }
        const locs = locsByTick[tick];
        if (!mapImages.has(plane)) {
          if (!cache.store.holds(lib.IDX.SPRITES, 317)) return null;
          mapImages.set(plane, hud.minimapImage(cache, built, plane, locs));
          mapTiles.set(plane, { scene: built.scene, bounds: built.bounds });
          mapLocsDrawn.set(plane, locs ? hud.recordedLocsKey(locs) : '');
          // Then the client's wider image (the scene's own is only as big as the camera needs) once its
          // map squares are in, unless the map was built again meanwhile.
          const b = built;
          void hud.wideMinimapImage(cache, b, plane, abort.signal, locs).then(
            async (wide) => {
              if (!wide || built !== b) return;
              mapImages.set(plane, wide.image);
              mapTiles.set(plane, wide.map);
              mapLocsDrawn.set(plane, locs ? hud!.recordedLocsKey(locs) : '');
              // Its map function icons too: the wider image shows banks and shops the scene's own misses.
              const icons = await hud!.loadMinimapIcons(cache, wide.map, plane, abort.signal);
              if (built !== b) return;
              mapIcons.set(plane, icons);
              wideIcons.add(plane);
            },
            () => undefined,
          );
        }
        else if (locs && mapLocsDrawn.get(plane) !== hud.recordedLocsKey(locs)) {
          const tiles = mapTiles.get(plane);
          if (tiles) mapImages.set(plane, hud.minimapImageOf(cache, tiles, plane, locs));
          mapLocsDrawn.set(plane, hud.recordedLocsKey(locs));
        }
        const feet = me ? playback.actorPosition(me[0]) : null;
        const rows = new Map<string, unknown[]>();
        for (const a of replay.frames[tick]?.[2] ?? []) rows.set(a[0], a as unknown[]);
        const meRow = me ? rows.get(me[0]) : undefined;
        const ourTeam = meRow ? teamOf(lib.lookKeyOf(meRow)) : 0;
        const dots: HudWorld['dots'] = [];
        for (const key of renderer.actors.keys()) {
          if (key === me?.[0]) continue;
          const p = playback.actorPosition(key);
          const w = p && toWorld(p);
          if (!w) continue;
          const row = rows.get(key);
          if (key.startsWith('n')) {
            const id = typeof row?.[1] === 'number' ? (row[1] as number) : -1;
            if (!npcDot.has(id)) {
              let shown = true;
              try {
                const t = id >= 0 ? cache.npcTypes.load(id) : null;
                shown = !t || (t.drawMapDot && t.isInteractable);
              } catch {
                shown = true;
              }
              npcDot.set(id, shown);
            }
            if (npcDot.get(id)) dots.push({ ...w, kind: hud.DOT.NPC });
          } else dots.push({ ...w, kind: hud.playerDot(row ? teamOf(lib.lookKeyOf(row)) : 0, ourTeam) });
        }
        for (const t of itemTiles[tick] ?? []) if (t.plane === plane) dots.push({ x: t.x * 128 + 64, y: t.y * 128 + 64, kind: hud.DOT.ITEM });
        const flag = flags[tick];
        // The minimap turns with the camera on screen (the recorded one, or the viewer's once they steer).
        // Scene x east, z south; the client's yaw faces (-sin, cos) in (east, north), 2048 a turn.
        // The camera looks down its -z axis: forward = -(third column of its world matrix).
        const m = renderer.camera.matrixWorld.elements;
        const yaw = ((Math.atan2(m[8], m[10]) * 1024) / Math.PI + 2048) % 2048;
        return {
          map: mapImages.get(plane) ?? null,
          me: feet ? toWorld(feet) : null,
          yaw,
          dots,
          icons: iconsOf(plane),
          flag: flag ? { x: flag.x * 128 + 64, y: flag.y * 128 + 64 } : null,
          expandedScene: hud.expandedSceneOf(built.bounds, expandedLoading[tick] ?? false),
          pluginIcons: (pohIcons[tick] ?? []).flatMap((p) => {
            const sprite = hud!.pluginImage(cache, p.hash);
            return sprite ? [{ x: p.x, y: p.y, sprite }] : [];
          }),
          pointerAt: (t: number) => {
            const i = Math.max(0, Math.min(playback.ticks - 1, Math.floor(t)));
            const t0 = playback.tickTime(i);
            const t1 = i + 1 < playback.ticks ? playback.tickTime(i + 1) : playback.duration;
            return playback.pointer(t0 + (t - i) * (t1 - t0));
          },
          // Seen from another camera than the player's (turned by the viewer, or none recorded): click crosses where
          // they landed in the world, the mouse only over the interface (hud/draw.ts shownMouse).
          pointer: pointerGate.current?.() === false ? null : cam.free || !cam.recorded ? lib.freePointer(playback.pointer(playback.time()), playback.time(), renderer.camera, { eyeAt: recordedPose, hit: (o, d) => renderer.clickHit(o, d), actorAt: (k) => renderer.actors.get(k)?.root.position ?? null, view: (() => { const i = playback.tickAt(playback.time()); return viewportIn(canvases[i] ?? client, views[i]); })() }, clickSpots) : playback.pointer(),
        };
      };
      // A live stream: new ticks are added to the playing replay (lib/liveBuffer has the rules).
      const heldInstances = new Set((needs.instances ?? []).map((t) => t.key));
      // Every id the scene has fetched for (what a live stream's new ticks may need anew).
      const seen = new Set<string>([
        ...needs.npcIds.map((id) => `n${id}`),
        ...needs.seqIds.map((id) => `q${id}`),
        ...needs.spotAnimIds.map((id) => `s${id}`),
        ...(needs.locIds ?? []).map((id) => `c${id}`),
        ...(needs.objIds ?? []).map((id) => `o${id}`),
        ...(needs.modelIds ?? []).map((id) => `m${id}`),
        ...needs.looks.map((l) => `l${JSON.stringify(l)}`),
        ...lib.hitTypesOf(replay).map((id) => `h${id}`),
        ...(lib.hasOverheads(replay.frames) ? ['overheads'] : []),
      ]);
      const bounds = view.map.bounds;
      let extending = Promise.resolve(true);
      const extend = (next: Replay3D, dropped: number, added: number): Promise<boolean> =>
        (extending = extending.then(async () => {
          if (abort.signal.aborted) return false;
          const fresh = next.frames.slice(Math.max(0, next.frames.length - added));
          if (fresh.length) {
            if (liveLeavesScene(fresh, bounds)) return false;
            const more = lib.replayNeedsAll(fresh, next.looks);
            if ((more.instances ?? []).some((t) => !heldInstances.has(t.key))) return false;
            // What the new ticks draw that nothing before did (models, animations, hitsplats, the
            // interface's items): usually nothing, then nothing is fetched or worked out again.
            const newIds = (kind: string, list: number[] | undefined) => (list ?? []).filter((id) => !seen.has(`${kind}${id}`) && (seen.add(`${kind}${id}`), true));
            const looks = more.looks.filter((l) => {
              const k = `l${JSON.stringify(l)}`;
              return !seen.has(k) && (seen.add(k), true);
            });
            const fetch = {
              area: needs.area,
              instances: [],
              npcIds: newIds('n', more.npcIds),
              seqIds: newIds('q', more.seqIds),
              spotAnimIds: newIds('s', more.spotAnimIds),
              locIds: newIds('c', more.locIds),
              objIds: newIds('o', more.objIds),
              modelIds: newIds('m', more.modelIds),
              looks,
            };
            if (fetch.npcIds.length || fetch.seqIds.length || fetch.spotAnimIds.length || fetch.locIds.length || fetch.objIds.length || fetch.modelIds.length || looks.length) {
              // A new player's gear plays the animations already seen too: theirs are asked for with them.
              await lib.prefetchScene(cache, looks.length ? { ...fetch, seqIds: [...new Set([...fetch.seqIds, ...more.seqIds])] } : fetch, { signal: abort.signal, mapHeld: true });
            }
            const hits = newIds('h', lib.hitTypesOf({ ...next, frames: fresh }));
            if (hits.length) await lib.prefetchHitsplats(cache, hits, abort.signal);
            // Health bars of a scale not shown before: their types and sprites (the join's window may have had none).
            const scales = newIds('b', lib.healthScalesOf(fresh));
            if (scales.length) await lib.prefetchHealthBars(cache, fresh, abort.signal);
            if (!seen.has('overheads') && lib.hasOverheads(fresh)) {
              seen.add('overheads');
              await lib.prefetchOverheads(cache, fresh, abort.signal);
            }
            if (fresh.some((f) => f[5] != null)) {
              // The interface's items, sprites and models: fetched again only when something new shows.
              const hn = hud?.hudNeeds(fresh);
              // A new chat line's rank icon or recorded icon picture (a clan mate's rank, the Anvil flair) counts too:
              // drawn from the tick it shows, not only once something else new comes.
              const icons = hud ? hud.chatIconKeys(fresh) : [];
              const fresh2 = hn ? [...hn.objIds.map((id) => `i${id}`), ...hn.spriteIds.map((id) => `p${id}`), `m${JSON.stringify(hn.models)}`, ...(hn.pin ? ['pin'] : []), ...icons].filter((k) => !seen.has(k) && (seen.add(k), true)) : null;
              if (!fresh2 || fresh2.length) await lib.prefetchHud(cache, fresh, { signal: abort.signal, looks: next.looks });
            }
          }
          if (abort.signal.aborted) return false;
          const shift = dropped > 0 ? playback.tickTime(dropped) : 0;
          replay.frames = next.frames;
          replay.looks = next.looks;
          playback.extend(dropped);
          if (ready.audio) ready.audio.extend(replay.frames, shift);
          else {
            ready.audio = audioLib.startReplayAudio(replay.frames, playback, cache);
            audioRef.audio = ready.audio;
          }
          if (hud) {
            itemTiles = hud.groundItemTilesByTick(replay.frames);
            flags = hud.destinationsByTick(replay.frames);
            expandedLoading = hud.expandedLoadingByTick(replay.frames);
            pohIcons = hud.pohIconsByTick(replay.frames);
          }
          unfollow?.();
          unfollow = lib.followInstances(view, replay.frames, playback, () => {
            built = renderer.builtScene;
            mapImages.clear();
            mapTiles.clear();
            mapLocsDrawn.clear();
            mapIcons.clear();
            wideIcons.clear();
          });
          setGrown((g) => g + 1);
          return true;
        }));
      const ready: ViewerScene = { view, replay, cache, playback, cam, me: me?.[0] ?? null, follow, world, audio, extend };
      setScene(ready);
      sceneSink.current?.(ready);
      setFollowing(me?.[0] ?? null);
      const kb = Math.round(cache.store.bytesFetched / 1024);
      setStatus({
        kind: 'ready',
        text: `${replay.frames.length} ticks. ${kb} KB of game data in ${cache.store.requests} requests.`,
      });
      if (!bare) (window as unknown as { __replay3d?: unknown }).__replay3d = {
        bytes: cache.store.bytesFetched,
        requests: cache.store.requests,
        playback,
        view,
        cam,
      };
    })().catch((e: unknown) => {
      clearInterval(poll);
      if (abort.signal.aborted) return;
      console.error('[replay3d]', e);
      if (where) watch?.reportProblem('load_failed', loaded ? 'drawing the scene' : 'loading the game data', e, where);
      setStatus({
        kind: 'error',
        text: loaded ? 'Couldn’t draw this replay in 3D.' : 'Couldn’t load the game data. Check your connection and try again.',
        retry: true,
      });
    });
    return () => {
      abort.abort();
      clearInterval(poll);
      if (dispose) sceneSink.current?.(null);
      dispose?.();
    };
    // `bare`, `autoplay` and `shareKey` are read once per load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, src, data, fixture, attempt]);

  const pb = scene?.playback ?? null;
  // The streamer hid this tick (Be right back): a card over the whole view, nothing of the game.
  const tickNow = scene && pb ? (scene.replay.frames[pb.tickAt(tickMs)] as readonly unknown[] | undefined) : undefined;
  const brb = brbAt(tickNow);
  // Logged out or hopping worlds (a live stream's pause tick): the last picture stays under a calmer card.
  const paused = pauseAt(tickNow);
  // The interface reads the playback's clock on every frame it draws (as lib/replay3d tickPosition,
  // inlined so this file doesn't pull three.js into the page bundle).
  // The interface is drawn no more often than the 3D picture (the viewer's Plain or Light cap).
  const sceneRenderer = scene?.view.renderer;
  const hudMaxFps = useCallback(() => sceneRenderer?.maxFps ?? 0, [sceneRenderer]);
  const hudClock = useCallback(() => {
    if (!pb) return 0;
    const ms = pb.time();
    const i = pb.tickAt(ms);
    const t0 = pb.tickTime(i);
    const t1 = i + 1 < pb.ticks ? pb.tickTime(i + 1) : pb.duration;
    return i + (t1 > t0 ? Math.min(1, Math.max(0, (ms - t0) / (t1 - t0))) : 0);
  }, [pb]);

  const seekTo = (clientX: number) => {
    if (!pb || !bar.current) return;
    const r = bar.current.getBoundingClientRect();
    pb.seek(((clientX - r.left) / r.width) * pb.duration);
  };

  // The client's frame in the view, and its game view in the frame (the whole frame until the replay is in).
  const frameStyle: CSSProperties = frameAt ? { left: frameAt.x, top: frameAt.y, width: frameAt.w, height: frameAt.h } : { inset: 0 };
  const viewStyle: CSSProperties = shape && !fillFrame
    ? {
        left: `${(shape.view.x / shape.client[0]) * 100}%`,
        top: `${(shape.view.y / shape.client[1]) * 100}%`,
        width: `${(shape.view.w / shape.client[0]) * 100}%`,
        height: `${(shape.view.h / shape.client[1]) * 100}%`,
      }
    : { inset: 0, width: '100%', height: '100%' };

  const loadingVeil = status.kind === 'loading' && (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8">
      <p className="text-sm font-semibold text-white/80">Building the scene</p>
      <div
        role="progressbar"
        aria-label="Loading the game data"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round((status.progress ?? 0) * 100)}
        className="h-2 w-full max-w-sm overflow-hidden rounded-full bg-white/10"
      >
        <div className="h-full rounded-full bg-gold transition-[width] duration-200" style={{ width: `${(status.progress ?? 0) * 100}%` }} />
      </div>
      <p className="text-xs tabular-nums text-white/60">{Math.round((status.progress ?? 0) * 100)}%</p>
    </div>
  );

  const playerCameraButton = steered && !idle && (
    <button
      type="button"
      onClick={playerCamera}
      title="Back to the player's own camera (C)"
      className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full border border-gold/60 bg-black/75 px-3 py-1.5 text-sm font-semibold text-gold shadow-lg backdrop-blur hover:border-gold hover:bg-black/90"
    >
      Player&apos;s camera
      <kbd className="rounded border border-card-border bg-black/30 px-1.5 font-mono text-[11px] text-white/70">C</kbd>
    </button>
  );

  const softwareNote = softwareGl && !idle && (
    <p className="pointer-events-none absolute bottom-2 left-2 z-10 max-w-xs rounded bg-black/75 px-2 py-1 text-[11px] text-white/80" data-testid="replay-software-gl">
      Your browser is drawing this without the graphics card, so it will play slowly. Turn on hardware acceleration (in Discord: User Settings, then Advanced).
    </p>
  );

  if (bare) {
    return (
      <div ref={outer} className="relative h-full w-full overflow-hidden bg-black">
        <div className="absolute" style={frameStyle}>
          <canvas ref={canvas} className="absolute block" style={viewStyle} />
          <div ref={overlayHost} className="pointer-events-none absolute inset-0" />
          {scene && hud && <HudOverlay cache={scene.cache} replay={scene.replay} grown={grown} clock={hudClock} maxFps={hudMaxFps} world={scene.world} toggle={false} plugins={showPlugins} hiddenPlugins={hiddenIds} look={lookNow} idle={idle} hide={hide} />}
          {paused ? <PausedCard why={paused} /> : brb && <BrbCard />}
        </div>
        {loadingVeil}
        {playerCameraButton}
        {softwareNote}
        {status.kind === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
            <p className="max-w-md text-sm text-white/80">{status.text}</p>
            {status.retry && (
              <button
                type="button"
                onClick={() => {
                  setStatus({ kind: 'loading', text: 'Loading the replay…' });
                  setAttempt((a) => a + 1);
                }}
                className="rounded-md border border-card-border px-3 py-1 text-sm hover:border-gold"
              >
                Retry
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <div className={`rounded-xl border border-card-border bg-card-bg p-4 ${directing ? 'hidden' : ''}`}>
        <div ref={outer} className={`relative aspect-video w-full overflow-hidden rounded-lg bg-black ${status.kind === 'error' ? 'hidden' : ''}`}>
          <div className="absolute" style={frameStyle}>
            <canvas ref={canvas} className="absolute block" style={viewStyle} />
            <div ref={overlayHost} className="pointer-events-none absolute inset-0" />
            {scene && !directing && hud && <HudOverlay cache={scene.cache} replay={scene.replay} clock={hudClock} maxFps={hudMaxFps} world={scene.world} plugins={showPlugins} hiddenPlugins={hiddenIds} look={lookNow} hide={hideSet} />}
            {paused ? <PausedCard why={paused} /> : brb && <BrbCard />}
          </div>
          {loadingVeil}
          {playerCameraButton}
          {softwareNote}
        </div>
        {pb && (
          <div className="mt-4 flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                if (pb.playing()) pb.pause();
                else pb.play();
                setPlaying(pb.playing());
              }}
              className="rounded-md border border-card-border px-3 py-1 text-sm hover:border-gold"
            >
              {playing ? 'Pause' : 'Play'}
            </button>
            <div
              ref={bar}
              role="slider"
              aria-label="Position"
              aria-valuemin={0}
              aria-valuemax={Math.round(pb.duration / 1000)}
              aria-valuenow={Math.round(tickMs / 1000)}
              tabIndex={0}
              className="relative h-2 flex-1 cursor-pointer rounded-full bg-white/10"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                pb.pause();
                setPlaying(false);
                seekTo(e.clientX);
              }}
              onPointerMove={(e) => e.buttons === 1 && seekTo(e.clientX)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') pb.seek(pb.tickTime(pb.tickAt(pb.time()) + 1));
                if (e.key === 'ArrowLeft') pb.seek(pb.tickTime(pb.tickAt(pb.time()) - 1));
              }}
            >
              <div ref={fill} className="absolute inset-y-0 left-0 rounded-full bg-gold" />
            </div>
            <div className="flex overflow-hidden rounded-md border border-card-border text-xs">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    pb.setSpeed(s);
                    setSpeed(s);
                  }}
                  className={`px-2 py-1 ${speed === s ? 'bg-gold/20 text-gold' : 'text-white/60 hover:text-white'}`}
                >
                  {s}x
                </button>
              ))}
            </div>
            <span ref={clock} className="w-24 text-right text-xs tabular-nums text-white/60" />
            {scene?.audio && <SoundControls />}
            {scene && !fixture && !src && !data && voiceOn() && <ClipVoice clipId={id} scene={scene} />}
          </div>
        )}
        {scene && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <Switch checked={!!scene.me && following === scene.me} onChange={(on) => scene.follow(on ? scene.me : null)} disabled={!scene.me}>
              Follow me
            </Switch>
            {following && following !== scene.me && <span className="text-white/60">Following the actor you picked</span>}
            <PluginsMenu present={scene.playback.pluginsPresent} value={prefs} onChange={savePrefs} />
            <Switch checked={smoothOn} onChange={setSmoothOn}>
              Smooth animations
            </Switch>
            {hud && <HideChips value={hideChoices} onChange={setHideChoices} />}
            <button
              type="button"
              onClick={() => {
                if (scene.cam.recorded) playerCamera();
                else {
                  scene.cam.reset();
                  scene.follow(scene.me);
                }
              }}
              disabled={ownView}
              className="rounded-md border border-card-border px-3 py-1 hover:border-gold disabled:opacity-50"
            >
              {scene.cam.recorded ? "Player's camera" : 'Reset camera'}
            </button>
            <span className="ml-auto text-xs text-white/40">Drag to turn, scroll to zoom, right-drag to pan, double-click someone to follow them</span>
          </div>
        )}
        <div className="mt-3 flex items-center gap-3">
          <p className={`text-sm ${status.kind === 'error' ? 'text-white/80' : 'text-white/60'}`}>{status.text}</p>
          {status.kind === 'error' && status.retry && (
            <button
              type="button"
              onClick={() => {
                setStatus({ kind: 'loading', text: 'Loading the replay…' });
                setAttempt((a) => a + 1);
              }}
              className="rounded-md border border-card-border px-3 py-1 text-sm hover:border-gold"
            >
              Retry
            </button>
          )}
          {scene && (
            <button
              type="button"
              onClick={() => {
                scene.playback.pause();
                setPlaying(false);
                setDirecting(true);
              }}
              className="ml-auto rounded-md bg-gold px-3 py-1.5 text-sm font-semibold text-brown-dark hover:bg-gold-light"
            >
              Make a clip
            </button>
          )}
        </div>
      </div>
      {scene && directing && (
        <Suspense fallback={<p className="text-sm text-white/60">Loading the clip maker…</p>}>
          <Director view={scene.view} replay={scene.replay} playback={scene.playback} cache={scene.cache} onClose={() => setDirecting(false)} />
        </Suspense>
      )}
    </>
  );
}
