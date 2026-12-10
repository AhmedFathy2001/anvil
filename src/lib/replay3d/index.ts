/**
 * 3D scene replays: the public surface the replay page (and the animation work after it) uses.
 *
 *   const cache = new ReplayCache();                              // cache.ts: loaders over the lazy store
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
import { lookKeyOf, parseLooks, type ReplayActor, type SceneBounds, type SceneNeeds } from './planner';
import { buildTextureArray } from './three/materials';
import { ReplayRenderer } from './three/ReplayRenderer';
import { buildSceneGeometry, type BuiltScene } from './three/sceneMesh';

export { CONFIG, IDX, ReplayCache } from './cache';
export { OSRS_CACHE_ID, OSRS_CACHE_ROUTE } from './cachePaths';
export { FlatStore, MissingGroupError } from './flatStore';
export { animate, PlayerModelLoader } from './playerModel';
export { actorStateAt, buildTimeline, seqFrameAt, TICK_MS, CYCLE_MS, type ActorState, type SeqTiming, type Timeline } from './actors';
export { drawOverheads, hasOverheads, OVERHEAD, prefetchHitsplats, prefetchOverheads } from './effects';
export { createPlayback, hitTypesOf, tickPosition, type Playback, type PlaybackOptions, type PlaybackStats } from './playback';
export { lookKeyOf, parseLooks, replayNeeds, replayNeedsAll, sceneBoundsFor, type PlayerLooks, type ReplayActor, type SceneBounds, type SceneNeeds, type WorldArea } from './planner';
export { prefetchScene, type PrefetchStats } from './prefetch';
export { prefetchHud, type HudPrefetchStats } from './hud/prefetch';
export { ReplayRenderer, webgl2Supported } from './three/ReplayRenderer';
export { GameCamera } from './three/gameCamera';
export { buildSceneGeometry, type BuiltScene } from './three/sceneMesh';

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
}

/** Every texture whose sprites were fetched (prefetch fetched those the scene and its models use). */
function fetchedTextureIds(cache: ReplayCache): number[] {
  const out: number[] = [];
  for (const [id, def] of cache.textures.definitions) if (def.spriteIds.every((s) => cache.store.holds(IDX.SPRITES, s))) out.push(id);
  return out;
}

/** Builds the map for `bounds` and a renderer on `canvas` showing it. Call after prefetchScene. */
export function mountReplay3D(canvas: HTMLCanvasElement, cache: ReplayCache, needs: SceneNeeds, bounds: SceneBounds): Replay3DView {
  const tex = buildTextureArray(cache.textures, fetchedTextureIds(cache));
  const map = buildSceneGeometry(cache, bounds, needs.area.plane, tex.layerOf);
  const renderer = new ReplayRenderer(canvas);
  renderer.setMap(map, tex, cache.textures);
  return { cache, renderer, map, players: new PlayerModelLoader(cache), plane: needs.area.plane };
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
