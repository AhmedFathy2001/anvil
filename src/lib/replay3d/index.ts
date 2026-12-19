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
import { lookKeyOf, parseLooks, sceneAreas, sceneInstanceByTick, type ReplayActor, type SceneArea, type SceneBounds, type SceneNeeds } from './planner';
import { buildTextureArray } from './three/materials';
import { builtBytes, disposeBuilt, mergedBlocksSteps, ReplayRenderer, shareBuilt } from './three/ReplayRenderer';
import type { FlatStore } from './flatStore';
import { deviceHints, keptBudgetFor } from './keptBudget';
import { replacedSlots } from './three/dynamicLocs';
import { buildSceneGeometry, buildSceneGeometrySteps, groundYOf, type BuiltScene } from './three/sceneMesh';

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
export { ReplayRenderer, softwareWebgl, webgl2Supported } from './three/ReplayRenderer';
export { GameCamera } from './three/gameCamera';
export { clickSpot, freePointer, type ClickHit, type RecordedEye } from './three/freePointer';
export { buildSceneGeometry, type BuiltScene } from './three/sceneMesh';
export { healthScalesOf, prefetchHealthBars } from './overlays/health';
export { minimapNames, playersTimeline } from './overlays/players';
export { pluginTimeline } from './overlays/parse';

/** A v1 scene replay as /api/replays/:id answers it (lib/clipReplay has the field order). */
export interface Replay3D {
  v: number;
  /** [ms, plane, actors, hits, shots, ui?] (ui: the player's interface, see hud/state). */
  frames: [number, number, ReplayActor[], unknown[], unknown[], unknown?][];
  looks?: Record<string, number[]>;
  /**
   * A viewer's window (lib/replaySessionRules assembleWindow `lead`): the ticks before its first, the last of them that
   * first tick as it came. Never drawn: the plugin redraws' memory is worked out over them (overlays/index pluginOverlays).
   */
  lead?: unknown[][];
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
  /** Layers in the map's texture array (a kept map built against more can't be drawn with it: builtFor). */
  layers?: number;
}

/** Every texture whose sprites were fetched (prefetch fetched those the scene and its models use). */
function fetchedTextureIds(cache: ReplayCache): number[] {
  const out: number[] = [];
  for (const [id, def] of cache.textures.definitions) if (def.spriteIds.every((s) => cache.store.holds(IDX.SPRITES, s))) out.push(id);
  return out;
}

/**
 * The textures fetched into a store, in the order they were first seen (a store's views all build
 * their texture arrays in this order, only ever longer: a map built by one is drawn right by another
 * built later, builtFor).
 */
const textureOrder = new WeakMap<FlatStore, number[]>();
function textureOrderFor(cache: ReplayCache): number[] {
  const order = textureOrder.get(cache.store) ?? [];
  textureOrder.set(cache.store, order);
  const have = new Set(order);
  for (const id of fetchedTextureIds(cache)) if (!have.has(id)) order.push(id);
  return order;
}
function textureArrayFor(cache: ReplayCache) {
  const order = textureOrderFor(cache);
  const tex = buildTextureArray(cache.textures, order, true);
  return { tex, layers: order.length + 1 };
}

/**
 * Built maps kept for every view over one store (a session's stretches each make a viewer over the
 * same store), by place, plane, instance and the replay's own loc slots there: a seek back into a room
 * built before, or to a stretch whose rooms were built in idle time (prebuildPlaces), shows it without
 * building it again. Each is merged; viewers draw copies sharing its buffers (shareBuilt). The least
 * recently used go past the budget (builtKeepBytes).
 */
const keptMaps = new WeakMap<FlatStore, Map<string, { built: BuiltScene; layers: number; bytes: number; replaced: ReadonlySet<string> }>>();
/**
 * Vertex data kept built (a raid room's map is 50 to 110 MB; its GPU copy is made only where it is
 * shown): by device (keptBudget.ts), 96 MB on a 4 GB device up to 384 MB on a desktop, 128 MB at most
 * on a phone. Worked out once.
 */
let budget: number | null = null;
export function builtKeepBytes(): number {
  return (budget ??= keptBudgetFor(deviceHints()));
}

/**
 * Lets go of every kept map but the one used last (a build ran out of memory, or the WebGL context
 * was lost): the page goes on with what it shows, building again what it needs.
 */
export function shedKeptMaps(store: FlatStore): void {
  const all = keptMaps.get(store);
  if (!all) return;
  const last = [...all.keys()].pop();
  for (const k of [...all.keys()]) if (k !== last) all.delete(k);
}

/**
 * Where a map built for `bounds` is kept (keptMaps): its place and instance. Not the plane the player
 * is on (every level is built; only the ground height the camera looks at differs, set on each copy).
 */
export function builtKey(bounds: SceneBounds, instance: InstanceTemplate | null): string {
  return `${bounds.baseX},${bounds.baseY},${bounds.sizeX},${bounds.sizeY}|${instance?.key ?? ''}`;
}

/** The replay's loc slots inside `bounds` (only those change the map built there). */
export function slotsInside(bounds: SceneBounds, replaced?: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const k of replaced ?? []) {
    const [, x, y] = k.split(',').map(Number);
    if (x >= bounds.baseX && x < bounds.baseX + bounds.sizeX && y >= bounds.baseY && y < bounds.baseY + bounds.sizeY) out.add(k);
  }
  return out;
}

/**
 * Whether a map kept with `kept` slots held apart serves a view wanting `want` held apart: every one it
 * wants must be (a map loc held apart that no replay loc takes is still drawn, by the dynamic locs, so
 * holding apart more is right too). Each stretch of a session has its own replay locs: a map built for
 * the slots of every stretch seen so far serves them all.
 */
export function slotsCover(kept: ReadonlySet<string>, want: ReadonlySet<string>): boolean {
  for (const k of want) if (!kept.has(k)) return false;
  return true;
}

/** A kept map for this view to draw (its own copy, its ground height for `plane`), or null. */
function keptMap(store: FlatStore, key: string, layers: number, plane: number, want: ReadonlySet<string>): BuiltScene | null {
  const all = keptMaps.get(store);
  const k = all?.get(key);
  if (!all || !k || k.layers > layers || !slotsCover(k.replaced, want)) return null;
  all.delete(key);
  all.set(key, k);
  return shareBuilt(k.built, groundYOf(k.built.scene, plane));
}

/**
 * Every replay loc slot seen in a store's replays so far (a session's stretches each have their own):
 * maps are built holding apart all of them in their place, so one built for a stretch serves the
 * others (slotsCover) rather than being built again for each.
 */
const slotsSeen = new WeakMap<FlatStore, Set<string>>();

/** Notes the replay loc slots of a replay (a session's stretch) for its store's maps (slotsSeen). */
export function noteReplacedSlots(cache: ReplayCache, frames: readonly (readonly unknown[])[]): ReadonlySet<string> {
  const mine = replacedSlots(cache, frames);
  let all = slotsSeen.get(cache.store);
  if (!all) slotsSeen.set(cache.store, (all = new Set()));
  for (const k of mine) all.add(k);
  return mine;
}

/** Vertex data kept built for a store's views now. */
function keptBytes(store: FlatStore): number {
  let n = 0;
  for (const k of keptMaps.get(store)?.values() ?? []) n += k.bytes;
  return n;
}

/** Whether a map is kept for this key that serves these slots. */
export function hasBuilt(store: FlatStore, key: string, want: ReadonlySet<string> = new Set()): boolean {
  const k = keptMaps.get(store)?.get(key);
  return !!k && slotsCover(k.replaced, want);
}

function keepMap(store: FlatStore, key: string, built: BuiltScene, layers: number, replaced: ReadonlySet<string>): void {
  let all = keptMaps.get(store);
  if (!all) keptMaps.set(store, (all = new Map()));
  all.delete(key);
  all.set(key, { built, layers, bytes: builtBytes(built), replaced });
  let total = 0;
  for (const k of all.values()) total += k.bytes;
  for (const [k, v] of all) {
    if (total <= builtKeepBytes() || all.size <= 1) break;
    // Dropped, not disposed: viewers drawing a copy keep its buffers until they let go of it.
    all.delete(k);
    total -= v.bytes;
  }
}

/**
 * A map built (or found kept) a step at a time: the map's own build (buildSceneGeometrySteps) then its
 * merge, a block a step; then kept for the store's other views. Returns this view's copy. The cache's
 * instance must be `instance` whenever it is stepped. A map kept for the place that doesn't hold apart
 * every slot this one wants is built again holding apart both's.
 */
export function* builtFor(
  cache: ReplayCache,
  bounds: SceneBounds,
  plane: number,
  instance: InstanceTemplate | null,
  layerOf: Parameters<typeof buildSceneGeometry>[3],
  layers: number,
  replaced?: ReadonlySet<string>,
): Generator<void, BuiltScene, void> {
  const key = builtKey(bounds, instance);
  const want = slotsInside(bounds, replaced);
  const hit = keptMap(cache.store, key, layers, plane, want);
  if (hit) return hit;
  const was = keptMaps.get(cache.store)?.get(key);
  const slots = new Set([...want, ...(was?.replaced ?? []), ...slotsInside(bounds, slotsSeen.get(cache.store))]);
  let built: BuiltScene;
  try {
    built = yield* buildSceneGeometrySteps(cache, bounds, plane, layerOf, slots);
    yield* mergedBlocksSteps(built);
  } catch (e) {
    // Out of memory (a typed array that couldn't be made): the kept maps go first.
    if (e instanceof RangeError) shedKeptMaps(cache.store);
    throw e;
  }
  keepMap(cache.store, key, built, layers, slots);
  return shareBuilt(built, groundYOf(built.scene, plane));
}

/** Runs a step-at-a-time build to its end. */
function runSteps<T>(steps: Generator<void, T, void>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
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
  const { tex, layers } = textureArrayFor(cache);
  cache.setInstance(instance);
  const replaced = frames ? noteReplacedSlots(cache, frames) : undefined;
  const map = runSteps(builtFor(cache, bounds, needs.area.plane, instance, tex.layerOf, layers, replaced));
  const renderer = new ReplayRenderer(canvas);
  renderer.setMap(map, tex, cache.textures);
  return { cache, renderer, map, players: new PlayerModelLoader(cache), plane: needs.area.plane, layerOf: tex.layerOf, replaced, layers };
}

/**
 * mountReplay3D a few milliseconds at a time, for a view built behind the one playing (the session
 * player's next stretch): the map is built and merged in slices of `sliceMs`, the page drawing a frame
 * between them, then sent to the GPU the same way (ReplayRenderer warmMap), so the stretch on screen
 * keeps playing while the next one is made. Rejects with the signal's reason once aborted.
 */
export async function mountReplay3DSliced(
  canvas: HTMLCanvasElement,
  cache: ReplayCache,
  needs: SceneNeeds,
  bounds: SceneBounds,
  instance: InstanceTemplate | null = null,
  frames?: readonly (readonly unknown[])[],
  opts: { sliceMs?: number; signal?: AbortSignal; yieldTo?: () => Promise<void> } = {},
): Promise<Replay3DView> {
  const sliceMs = opts.sliceMs ?? BUILD_SLICE_MS;
  const yieldTo = opts.yieldTo ?? (() => new Promise<void>((r) => setTimeout(r, 0)));
  const pause = async () => {
    await yieldTo();
    opts.signal?.throwIfAborted();
  };
  const { tex, layers } = textureArrayFor(cache);
  await pause();
  cache.setInstance(instance);
  const replaced = frames ? noteReplacedSlots(cache, frames) : undefined;
  // Built and merged a slice at a time (or found kept: builtFor).
  const steps = builtFor(cache, bounds, needs.area.plane, instance, tex.layerOf, layers, replaced);
  let map: BuiltScene | null = null;
  while (!map) {
    const until = performance.now() + sliceMs;
    cache.setInstance(instance);
    while (!map && performance.now() < until) {
      const r = steps.next();
      if (r.done) map = r.value;
    }
    if (!map) await pause();
  }
  const renderer = new ReplayRenderer(canvas);
  try {
    renderer.setMap(map, tex, cache.textures);
    // Its meshes to the GPU a few at a time (else the first frame drawn uploads them all at once).
    for (;;) {
      await pause();
      if (renderer.warmMap(map, performance.now() + sliceMs)) break;
    }
  } catch (e) {
    renderer.dispose();
    throw e;
  }
  return { cache, renderer, map, players: new PlayerModelLoader(cache), plane: needs.area.plane, layerOf: tex.layerOf, replaced, layers };
}

/**
 * Builds the map again as instance `t` (an instance changed where the scene is: instance.ts), in the
 * same place, keeping the actors and textures. False when it was already that.
 */
export function showInstance(view: Replay3DView, t: InstanceTemplate | null): boolean {
  if ((view.cache.instance?.key ?? null) === (t?.key ?? null)) return false;
  view.cache.setInstance(t);
  view.map = runSteps(builtFor(view.cache, view.map.bounds, view.plane, t, view.layerOf, view.layers ?? 0, view.replaced));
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
    build?: (area: SceneArea, t: InstanceTemplate | null) => Generator<void, BuiltScene, void>;
    /**
     * Maps of other places kept built (0: none, as before). Each place left, and each built ahead and
     * passed by, is kept rather than let go of, the farthest in time from the playback let go of past
     * `keep`; with nothing coming up, the places nearest in time not built yet are built in the
     * background too. A seek or scrub back and forth between rooms then swaps maps, never builds one.
     */
    keep?: number;
  } = {},
): () => void {
  const { cache } = view;
  const ahead = opts.ahead ?? BUILD_AHEAD_TICKS;
  const sliceMs = opts.sliceMs ?? BUILD_SLICE_MS;
  const keep = Math.max(0, opts.keep ?? 0);
  const schedule = opts.schedule ?? ((run: () => void) => setTimeout(run, 0));
  const build =
    opts.build ?? ((a: SceneArea, t: InstanceTemplate | null) => builtFor(cache, a.bounds, a.needs.area.plane, t, view.layerOf, view.layers ?? 0, view.replaced));
  let shownKey = `${shownFirst}:${cache.instance?.key ?? ''}`;
  type Ahead = { key: string; t: InstanceTemplate | null; steps: Generator<void, BuiltScene, void>; built: BuiltScene | null; onGpu?: boolean };
  let next: Ahead | null = null;
  /** Other places' maps kept built (`keep`), by place key. */
  const kept = new Map<string, BuiltScene>();
  let at = 0;
  let stopped = false;
  let pumping = false;
  /** The map hidden (a tick past the area cap); `shownKey` is still what it holds. */
  let hidden = false;

  /** How far (ticks) each place is from tick `i`: its nearest tick, for which to build and which to let go of. */
  const distances = (i: number) => {
    const out = new Map<string, { d: number; tick: number }>();
    for (let k = 0; k < places.byTick.length; k++) {
      const p = placeAt(places, k);
      if (!p) continue;
      const d = Math.abs(k - i);
      const o = out.get(p.key);
      if (!o || d < o.d) out.set(p.key, { d, tick: k });
    }
    return out;
  };
  /** Keeps a built map (past `keep`, the farthest from the playback goes). */
  const keepBuilt = (key: string, b: BuiltScene) => {
    if (!keep || key === shownKey) {
      if (key !== shownKey) disposeBuilt(b);
      return;
    }
    kept.delete(key);
    kept.set(key, b);
    if (kept.size <= keep) return;
    const dist = distances(at);
    let far: string | null = null;
    for (const k of kept.keys()) if (far == null || (dist.get(k)?.d ?? Infinity) > (dist.get(far)?.d ?? Infinity)) far = k;
    if (far != null) {
      disposeBuilt(kept.get(far)!);
      kept.delete(far);
    }
  };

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
  /** Lets go of the map built ahead, unshown (its meshes may be on the GPU already); kept instead when keeping. */
  const drop = () => {
    if (next?.built) keepBuilt(next.key, next.built);
    next = null;
  };
  const start = (key: string, t: InstanceTemplate | null, area: SceneArea) => {
    next = { key, t, steps: build(area, t), built: null };
    if (!pumping) {
      pumping = true;
      schedule(pump);
    }
  };
  /** With nothing coming up, the nearest place not built yet (keeping only). */
  const spare = () => {
    if (!keep || next || stopped) return;
    const dist = distances(at);
    const want = [...dist.entries()].filter(([k]) => k !== shownKey && !kept.has(k)).sort((a, b) => a[1].d - b[1].d)[0];
    // Never one farther than every kept one once full (it would only push a nearer one out).
    if (!want || (kept.size >= keep && [...kept.keys()].every((k) => (dist.get(k)?.d ?? Infinity) <= want[1].d))) return;
    const p = placeAt(places, want[1].tick);
    if (p) start(p.key, p.t, p.area);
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
    } else if (keep) {
      // Ready: kept with the others, and the next nearest is built.
      drop();
      spare();
    }
  };

  const unsub = playback.onTick((tick) => {
    at = tick;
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
      let built: BuiltScene | null = kept.get(p.key) ?? null;
      if (built) kept.delete(p.key);
      if (!built && next?.key === p.key) {
        try {
          step(next, Infinity);
          built = next.built;
        } catch {
          built = null;
        }
      }
      if (!built) {
        const now = { key: p.key, t: p.t, steps: build(p.area, p.t), built: null };
        step(now, Infinity);
        built = now.built!;
      }
      // Shown now; one built for somewhere else (a seek past it) goes (or is kept).
      if (next?.key === p.key) next = null;
      else drop();
      const left = view.map;
      const leftKey = shownKey;
      shownKey = p.key;
      // The place left is kept to come back to.
      if (keep && left && left !== built) keepBuilt(leftKey, left);
      cache.setInstance(p.t);
      view.plane = p.area.needs.area.plane;
      view.map = built;
      view.renderer.replaceMap(view.map);
      changed();
    }
    const j = nextPlaceChange(places, tick, ahead);
    const q = j >= 0 ? placeAt(places, j) : null;
    if (q && next?.key !== q.key && !kept.has(q.key)) {
      drop();
      start(q.key, q.t, q.area);
    }
    spare();
  });
  return () => {
    stopped = true;
    drop();
    for (const b of kept.values()) disposeBuilt(b);
    kept.clear();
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

/**
 * Builds every place a stretch visits (planner sceneAreas, each instance it is drawn as) into the
 * store's kept maps (builtFor), a slice of `sliceMs` at a time with `yieldTo` between, skipping those
 * kept already: run in idle time, so a seek into one of them only makes its copy. The stretch's game
 * data must be held (warmSessionStretch). Resolves with how many were built.
 */
export async function prebuildPlaces(
  cache: ReplayCache,
  frames: Replay3D['frames'],
  looks: Replay3D['looks'],
  opts: { signal?: AbortSignal; sliceMs?: number; yieldTo?: () => Promise<void> } = {},
): Promise<number> {
  const sliceMs = opts.sliceMs ?? BUILD_SLICE_MS;
  const yieldTo = opts.yieldTo ?? (() => new Promise<void>((r) => setTimeout(r, 0)));
  // Only where each texture's layer is (the array itself is made by the viewers that draw).
  const order = textureOrderFor(cache);
  const layerAt = new Map(order.map((id, i) => [id, i + 1]));
  const tex = { layerOf: (id: number) => layerAt.get(id) ?? -1 };
  const layers = order.length + 1;
  const replaced = noteReplacedSlots(cache, frames);
  const places = sceneAreas(frames, looks);
  const todo: { area: SceneArea; t: InstanceTemplate | null }[] = [];
  const seen = new Set<string>();
  for (const area of places.areas) {
    for (const t of new Set(area.instances)) {
      const key = builtKey(area.bounds, t ?? null);
      if (seen.has(key) || hasBuilt(cache.store, key, slotsInside(area.bounds, replaced))) continue;
      seen.add(key);
      todo.push({ area, t: t ?? null });
    }
  }
  let built = 0;
  const before = cache.instance;
  for (const { area, t } of todo) {
    // Never past the budget: a place built in idle time would only push out one kept for a reason
    // (the stretches nearest the playhead are warmed first).
    if (keptBytes(cache.store) >= builtKeepBytes()) break;
    const steps = builtFor(cache, area.bounds, area.needs.area.plane, t, tex.layerOf, layers, replaced);
    for (let done = false; !done; ) {
      opts.signal?.throwIfAborted();
      const until = performance.now() + sliceMs;
      const was = cache.instance;
      cache.setInstance(t);
      try {
        while (!done && performance.now() < until) done = !!steps.next().done;
      } finally {
        cache.setInstance(was);
      }
      if (!done) await yieldTo();
    }
    built++;
    await yieldTo();
  }
  cache.setInstance(before);
  return built;
}
