/**
 * 3D scene replays: the public surface the replay page (and the animation work after it) uses.
 *
 *   const cache = await cacheForReplay(replay);                   // cache.ts over the replay's game build
 *   const needs = replayNeeds(frame, replay.looks, 16);           // planner.ts: what one frame needs
 *   const stats = await prefetchScene(cache, needs);              // prefetch.ts: fetch only those groups
 *   const view = mountReplay3D(canvas, cache, needs, stats.bounds) // map + texture array + renderer
 *   showFrame(view, replay, 0);                                   // place every actor of a frame
 *
 * Everything after prefetchScene is synchronous. Fetch more (another area, more seqs) by calling
 * prefetchScene again with new needs; groups already held are not fetched twice.
 */
import { IDX, type ReplayCache } from './cache';
import { PlayerModelLoader } from './playerModel';
import type { InstanceTemplate } from './instance';
import { lookKeyOf, parseLooks, sceneInstanceByTick, type ReplayActor, type SceneArea, type SceneBounds, type SceneNeeds } from './planner';
import { buildTextureArray } from './three/materials';
import { ReplayRenderer } from './three/ReplayRenderer';
import { replacedSlots } from './three/dynamicLocs';
import { buildSceneGeometry, buildSceneGeometrySteps, type BuiltScene } from './three/sceneMesh';

export { CONFIG, IDX, ReplayCache } from './cache';
export { OSRS_CACHE_ID, OSRS_CACHE_ROUTE } from './cachePaths';
export { cacheForReplay, chainForReplay, fetchCacheVersions } from './cacheForReplay';
export { pickCacheChain, replayStamp, type CacheChain, type CacheVersions } from './cacheVersions';
export { FlatStore, MissingGroupError } from './flatStore';
export { animate, PlayerModelLoader } from './playerModel';
export { actorStateAt, buildTimeline, seqFrameAt, TICK_MS, CYCLE_MS, type ActorState, type SeqTiming, type Timeline } from './actors';
export { drawOverheads, hasOverheads, OVERHEAD, prefetchHitsplats, prefetchOverheads } from './effects';
export { createPlayback, hitTypesOf, tickPosition, type Playback, type PlaybackOptions, type PlaybackStats } from './playback';
export { parseInstance, type InstanceTemplate } from './instance';
export { areasByNearness, inTurns, lookKeyOf, parseLooks, replayNeeds, replayNeedsAll, SCENE_AREAS_MAX, sceneAreas, sceneBoundsFor, sceneInstanceByTick, type PlayerLooks, type SceneArea, type ReplayActor, type SceneBounds, type SceneNeeds, type WorldArea } from './planner';
export { prefetchScene, type PrefetchStats } from './prefetch';
export { prefetchHud, type HudPrefetchStats } from './hud/prefetch';
export { ReplayRenderer, webgl2Supported } from './three/ReplayRenderer';
export { GameCamera } from './three/gameCamera';
export { clickSpot, freePointer, type RecordedEye } from './three/freePointer';
export { buildSceneGeometry, type BuiltScene } from './three/sceneMesh';
export { minimapNames, playersTimeline } from './overlays/players';
export { pluginTimeline } from './overlays/parse';

/** A v1 scene replay as /api/replays/:id answers it (lib/clipReplay has the field order). */
export interface Replay3D {
  v: number;
  /** [ms, plane, actors, hits, shots, ui?] (ui: the player's interface, see hud/state). */
  frames: [number, number, ReplayActor[], unknown[], unknown[], unknown?][];
  looks?: Record<string, number[]>;
  /** The owner's "Sound in my replays" choice (lib/clipRules ReplaySoundMode), set by the API. */
  sound?: 'full' | 'heard';
}

export interface Replay3DView {
  cache: ReplayCache;
  renderer: ReplayRenderer;
  map: BuiltScene;
  players: PlayerModelLoader;
  plane: number;
  /** Where each texture sits in the map's texture array (for building the map again). */
  layerOf: Parameters<typeof buildSceneGeometry>[3];
  /** Map loc slots the replay's own locs take at some tick (kept apart from the map mesh: three/dynamicLocs). */
  replaced?: ReadonlySet<string>;
}

/** Every texture whose sprites were fetched (prefetch fetched those the scene and its models use). */
function fetchedTextureIds(cache: ReplayCache): number[] {
  const out: number[] = [];
  for (const [id, def] of cache.textures.definitions) if (def.spriteIds.every((s) => cache.store.holds(IDX.SPRITES, s))) out.push(id);
  return out;
}

/** Builds the map for `bounds` and a renderer on `canvas` showing it. Call after prefetchScene. */
/** `frames`: the replay's (its locs that come and go replace the map's own: replacedSlots). */
export function mountReplay3D(
  canvas: HTMLCanvasElement,
  cache: ReplayCache,
  needs: SceneNeeds,
  bounds: SceneBounds,
  instance: InstanceTemplate | null = null,
  frames?: readonly (readonly unknown[])[],
): Replay3DView {
  const tex = buildTextureArray(cache.textures, fetchedTextureIds(cache));
  cache.setInstance(instance);
  const replaced = frames ? replacedSlots(cache, frames) : undefined;
  const map = buildSceneGeometry(cache, bounds, needs.area.plane, tex.layerOf, replaced);
  const renderer = new ReplayRenderer(canvas);
  renderer.setMap(map, tex, cache.textures);
  return { cache, renderer, map, players: new PlayerModelLoader(cache), plane: needs.area.plane, layerOf: tex.layerOf, replaced };
}

/**
 * Builds the map again as instance `t` (an instance changed where the scene is: instance.ts), in the
 * same place, keeping the actors and textures. False when it was already that.
 */
export function showInstance(view: Replay3DView, t: InstanceTemplate | null): boolean {
  if ((view.cache.instance?.key ?? null) === (t?.key ?? null)) return false;
  view.cache.setInstance(t);
  view.map = buildSceneGeometry(view.cache, view.map.bounds, view.plane, view.layerOf, view.replaced);
  view.renderer.replaceMap(view.map);
  return true;
}

/**
 * Keeps the map on the instance in force at the playback's tick (planner sceneInstanceByTick), calling
 * `changed` after each rebuild. Returns the unsubscribe; null when the replay never is in an instance.
 */
export function followInstances(
  view: Replay3DView,
  frames: Replay3D['frames'],
  playback: { onTick(cb: (tick: number) => void): () => void },
  changed: () => void,
): (() => void) | null {
  const byTick = sceneInstanceByTick(frames, view.map.bounds);
  if (!byTick.some((t) => t)) return null;
  return playback.onTick((tick) => {
    if (showInstance(view, byTick[Math.min(Math.max(tick, 0), byTick.length - 1)] ?? null)) changed();
  });
}

/** How far ahead (ticks) the next place's map starts being built: 30 s, ample for a raid room. */
export const BUILD_AHEAD_TICKS = 50;
/** Main-thread time a slice of a map built ahead may take before giving the page a frame. */
export const BUILD_SLICE_MS = 6;

/** The place and instance the playback is in at tick `i` (planner sceneAreas): a key for "the same map". */
export function placeAt(places: { areas: readonly SceneArea[]; byTick: readonly number[] }, i: number): { at: number; area: SceneArea; t: InstanceTemplate | null; key: string } | null {
  const k = Math.min(Math.max(i, 0), places.byTick.length - 1);
  const at = places.byTick[k] ?? 0;
  const area = places.areas[at];
  if (!area) return null;
  const t = area.instances[k] ?? null;
  return { at, area, t, key: `${at}:${t?.key ?? ''}` };
}

/** The next tick after `i` (within `ahead` ticks) whose map differs from tick `i`'s, or -1. */
export function nextPlaceChange(places: { areas: readonly SceneArea[]; byTick: readonly number[] }, i: number, ahead: number): number {
  const here = placeAt(places, i)?.key;
  const end = Math.min(places.byTick.length - 1, i + ahead);
  for (let j = i + 1; j <= end; j++) if (placeAt(places, j)?.key !== here) return j;
  return -1;
}

/**
 * Keeps the map where the recording player is (planner sceneAreas): when the playback's tick is in
 * another place (a raid's next room, back to the lobby), or the same place as another instance, the
 * map is built there, keeping the actors and textures (every area's groups must have been fetched).
 * The next place's map is built ahead, a few milliseconds a frame, once the recording is within
 * BUILD_AHEAD_TICKS of it, so the change itself only swaps the meshes (a CoX room took about a second
 * of frozen picture to build on the spot). A tick with no place (byTick -1: past the area cap) hides
 * the map rather than show another place's (the viewer notes `scene_area_cap` when it loads such a
 * replay), and nothing is built for it. Calls `changed` after each rebuild. Returns the unsubscribe.
 */
export function followAreas(
  view: Replay3DView,
  places: { areas: readonly SceneArea[]; byTick: readonly number[] },
  playback: { onTick(cb: (tick: number) => void): () => void },
  /** The place the map was built for (mountReplay3D). */
  shownFirst: number,
  changed: () => void,
  opts: {
    ahead?: number;
    sliceMs?: number;
    schedule?: (run: () => void) => void;
    /** How a place's map is built, a step at a time (tests stand in for the game data). */
    build?: (area: SceneArea) => Generator<void, BuiltScene, void>;
  } = {},
): () => void {
  const { cache } = view;
  const ahead = opts.ahead ?? BUILD_AHEAD_TICKS;
  const sliceMs = opts.sliceMs ?? BUILD_SLICE_MS;
  const schedule = opts.schedule ?? ((run: () => void) => setTimeout(run, 0));
  const build = opts.build ?? ((a: SceneArea) => buildSceneGeometrySteps(cache, a.bounds, a.needs.area.plane, view.layerOf, view.replaced));
  let shownKey = `${shownFirst}:${cache.instance?.key ?? ''}`;
  type Ahead = { key: string; t: InstanceTemplate | null; steps: Generator<void, BuiltScene, void>; built: BuiltScene | null; onGpu?: boolean };
  let next: Ahead | null = null;
  let stopped = false;
  let pumping = false;
  /** The map hidden (a tick past the area cap); `shownKey` is still what it holds. */
  let hidden = false;

  /** Steps the map built ahead with its own instance in force, until `until` (ms clock) or done. */
  const step = (n: NonNullable<typeof next>, until: number) => {
    const before = cache.instance;
    cache.setInstance(n.t);
    try {
      while (!n.built) {
        const r = n.steps.next();
        // A build that threw is over without a map: never stepped again.
        if (r.done && !r.value) throw new Error('the map built ahead failed');
        if (r.done) n.built = r.value;
        else if (performance.now() >= until) break;
      }
    } finally {
      cache.setInstance(before);
    }
  };
  /** Lets go of the map built ahead, unshown (its meshes may be on the GPU already). */
  const drop = () => {
    if (next?.built) for (const c of next.built.chunks) for (const g of [c.opaque, c.alpha, c.decal, c.decalAlpha]) g?.dispose();
    next = null;
  };
  const pump = () => {
    pumping = false;
    if (stopped || !next || next.onGpu) return;
    try {
      const until = performance.now() + sliceMs;
      // Built, then sent to the GPU (else its first draw on the change uploads it all at once).
      if (!next.built) step(next, until);
      else
        try {
          next.onGpu = view.renderer.warmMap(next.built, until);
        } catch (e) {
          // Uploaded on its first draw instead, as before.
          console.warn('[replay3d] sending the next place to the GPU ahead failed', e);
          next.onGpu = true;
        }
    } catch (e) {
      // Built when it is needed instead (where a failure shows as it always did).
      console.warn('[replay3d] building the next place ahead failed', e);
      next = null;
      return;
    }
    if (!next.onGpu) {
      pumping = true;
      schedule(pump);
    }
  };

  const unsub = playback.onTick((tick) => {
    const p = placeAt(places, tick);
    if (!p) {
      if (!hidden) {
        hidden = true;
        view.renderer.setMapShown(false);
        changed();
      }
      return;
    }
    if (hidden) {
      hidden = false;
      view.renderer.setMapShown(true);
      if (p.key === shownKey) changed();
    }
    if (p.key !== shownKey) {
      let built: BuiltScene | null = null;
      if (next?.key === p.key) {
        try {
          step(next, Infinity);
          built = next.built;
        } catch {
          built = null;
        }
      }
      if (!built) {
        const now = { key: p.key, t: p.t, steps: build(p.area), built: null };
        step(now, Infinity);
        built = now.built!;
      }
      // Shown now; one built for somewhere else (a seek past it) goes.
      if (next?.key === p.key) next = null;
      else drop();
      shownKey = p.key;
      cache.setInstance(p.t);
      view.plane = p.area.needs.area.plane;
      view.map = built;
      view.renderer.replaceMap(view.map);
      changed();
    }
    const j = nextPlaceChange(places, tick, ahead);
    const q = j >= 0 ? placeAt(places, j) : null;
    if (q && next?.key !== q.key) {
      drop();
      next = { key: q.key, t: q.t, steps: build(q.area), built: null };
      if (!pumping) {
        pumping = true;
        schedule(pump);
      }
    }
  });
  return () => {
    stopped = true;
    drop();
    unsub();
  };
}

/**
 * Places every actor of one frame, in its resting model (no animation yet), and removes actors the
 * frame doesn't have. Returns the keys drawn.
 */
export function showFrame(view: Replay3DView, replay: Replay3D, index: number): string[] {
  const [, plane, actors] = replay.frames[index];
  const drawn: string[] = [];
  for (const a of actors) {
    const [key, npcId, x, y, facing] = a;
    let model;
    if (npcId >= 0) {
      model = view.cache.npcModels.getModel(view.cache.npcTypes.load(npcId), -1, -1);
    } else {
      const looks = parseLooks(replay.looks?.[lookKeyOf(a)]);
      model = looks ? view.players.getModel(looks) : undefined;
    }
    view.renderer.setActor(key, model);
    view.renderer.placeActor(key, x, y, facing, plane);
    drawn.push(key);
  }
  for (const key of [...view.renderer.actors.keys()]) if (!drawn.includes(key)) view.renderer.removeActor(key);
  return drawn;
}
export { FIXED_VIEW, FOCAL_HEIGHT, cameraDistance, clientCamera, frameCam, gameViews, fitFov, viewFov, viewPixelScale, type GameView } from './gameView';
export { boxOfAspect, CLASSIC_CLIENT, clientFrame, clientSize, fitClient, viewportIn, type ClientFrame, type Rect } from './clientFrame';
