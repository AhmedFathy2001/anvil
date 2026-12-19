/**
 * The map around a replay as three.js meshes: SceneBuilder (rs/scene) decodes the map squares'
 * terrain and locs into a Scene; this walks it the way rs-map-viewer's SceneLocs/SdMapDataLoader do
 * (src/mapviewer/webgl/loc/SceneLocs.ts, loader/SdMapDataLoader.ts; BSD-2-Clause, see
 * THIRD_PARTY_NOTICES.md) and merges every tile and loc model into one opaque and one see-through mesh.
 * Multi-state locs are drawn in their resting state; animated ones are left out of the merged mesh and
 * listed (BuiltScene.animated) for the playback to draw as they move (three/dynamicLocs.ts).
 */
import * as THREE from 'three';

import type { ReplayCache } from '../cache';
import type { SceneBounds } from '../planner';
import type { ContourGroundInfo } from '../rs/config/loctype/LocModelLoader';
import { Model } from '../rs/model/Model';
import { LocEntity } from '../rs/scene/entity/LocEntity';
import type { Entity } from '../rs/scene/entity/Entity';
import { Scene } from '../rs/scene/Scene';
import type { SceneLoc } from '../rs/scene/SceneLoc';
import type { SceneBuilder } from '../rs/scene/SceneBuilder';
import { locVaries } from '../vars';
import { addModel, addTile, newPair, type GeometryPair, type TextureLayerOf } from './geometry';

/** Tiles a side of a map chunk: the unit the draw distance shows or hides. */
export const CHUNK_TILES = 8;

/** The terrain and locs of one CHUNK_TILES square (locs by the tile they start on) whose tiles are drawn from one level. */
export interface MapChunk {
  /** Centre, in scene tiles (x east, y north from the scene's south-west corner). */
  centerX: number;
  centerY: number;
  /** The lowest level its tiles are drawn from (their minLevel): left out while the client draws below it (roofs.ts). */
  level: number;
  opaque: THREE.BufferGeometry | null;
  alpha: THREE.BufferGeometry | null;
  /**
   * Its floor decorations (the rubble, splashes, flowers and other ground details of each tile), kept
   * apart from the rest: the client paints a tile's floor decoration before the actors on it, so they
   * are drawn under every actor (materials.ts, ReplayRenderer.setMap).
   */
  decal: THREE.BufferGeometry | null;
  decalAlpha: THREE.BufferGeometry | null;
}

export interface BuiltScene {
  /** The decoded scene (heights, tiles), for placing actors on the ground. */
  scene: Scene;
  bounds: SceneBounds;
  /**
   * Terrain and locs, in tile units with the scene's south-west corner at the origin, one merged
   * mesh pair per chunk so the draw distance can leave far chunks out (null: see chunks).
   */
  opaque: THREE.BufferGeometry | null;
  alpha: THREE.BufferGeometry | null;
  chunks: MapChunk[];
  /** Average ground height of the viewer's level, three.js Y (for finding where the camera looks). */
  groundY: number;
  /** The map's own animated locs (fires, falling debris, glowing floors), not in the meshes above. */
  animated: MapAnimLoc[];
}

/**
 * A loc the map places that plays an animation of its own: the client draws it moving, so it is kept
 * out of the merged mesh and posed each frame instead (mapLocModel).
 */
export interface MapAnimLoc {
  entity: LocEntity;
  /** Where the client places it: scene units (1/128 tile), x east, y north. */
  x: number;
  y: number;
  /** A floor decoration (drawn under the actors on its tile). */
  floor: boolean;
  /** Its tile's minLevel (roofs.ts). */
  level: number;
  /** Its slot (locSlotKey) when a loc that comes mid-play takes it: hidden while one stands there. */
  slot?: string;
  /** A multiloc whose variant follows a recorded var (vars.ts): built again when it turns into another. */
  varies?: boolean;
}

/**
 * A loc's slot: a tile holds one loc of each layer (wall, wall decoration, scenery, floor
 * decoration), and a loc the server adds there replaces the one standing in it (as the client's
 * loc add does). Keyed by plane, south-west tile and layer.
 */
export function locSlotKey(plane: number, x: number, y: number, type: number): string {
  const layer = type <= 3 ? 0 : type <= 8 ? 1 : type <= 21 ? 2 : 3;
  return `${plane},${x},${y},${layer}`;
}

/** The shapes a map loc is held apart in when a replay's loc takes or leaves its slot: walls, scenery, floor decorations (not wall decorations). */
export function heldApartShape(type: number): boolean {
  return type <= 3 || type >= 9;
}

/** Most of the map's animated locs drawn moving; past this the rest stay in their resting pose. */
export const MAX_ANIMATED_LOCS = 400;

/**
 * Most map locs held apart because a replay's loc takes or leaves their slot. A budget of its own, apart
 * from the animated ones: a slot loc left merged can never be hidden, so the floor a boss breaks stayed
 * half drawn (the Wardens' arena holds ~345 animated locs, which used to spend the one shared budget
 * before the ~140 floor tiles that crumble in P3 were reached).
 */
export const MAX_SLOT_LOCS = 2000;

/**
 * Whether the next loc the map build reaches is held apart, as the build counts them: one in a replay's
 * slot (`slot`) against MAX_SLOT_LOCS, any other (animated, or a multiloc following a var) against
 * MAX_ANIMATED_LOCS. Each call that answers true takes one from its budget.
 */
export function heldApartBudget(): (slot: boolean) => boolean {
  let slots = 0;
  let others = 0;
  return (slot) => (slot ? slots < MAX_SLOT_LOCS && ++slots > 0 : others < MAX_ANIMATED_LOCS && ++others > 0);
}

/**
 * Decodes the scene for `bounds` (world tiles) and returns its geometry, every level of it, split by
 * the level each tile is drawn from (roofs.ts leaves the ones above the client's draw level out).
 * `plane` is the viewer's level, for the ground height the camera looks at.
 */
export function buildSceneGeometry(
  cache: ReplayCache,
  bounds: SceneBounds,
  plane: number,
  layerOf: TextureLayerOf,
  replaced?: ReadonlySet<string>,
): BuiltScene {
  const steps = buildSceneGeometrySteps(cache, bounds, plane, layerOf, replaced);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/**
 * buildSceneGeometry in steps: yields after each map square read, the lighting, every few columns of
 * tiles and every few chunks' buffers, so a map can be built over several frames (followAreas) while
 * another one is drawn. The cache's instance must be the one being built whenever it is stepped.
 */
export function* buildSceneGeometrySteps(
  cache: ReplayCache,
  bounds: SceneBounds,
  plane: number,
  layerOf: TextureLayerOf,
  replaced?: ReadonlySet<string>,
): Generator<void, BuiltScene, void> {
  // Walls, scenery and floor decorations in slots a replay's locs take or leave (wall decorations stay
  // merged): a house's template windows under the house's own walls, a map loc that went (dr).
  const slotOf = (level: number, tx: number, ty: number, type: number) =>
    replaced?.size && heldApartShape(type) ? locSlotKey(level, bounds.baseX + tx, bounds.baseY + ty, type) : null;
  const builder = cache.sceneBuilder;
  const keepApart: SceneBuilder['keepApart'] = replaced?.size ? (level, tx, ty, type) => replaced.has(slotOf(level, tx, ty, type) ?? '') : undefined;
  // The builder is shared (another map may be built between this one's steps): its keepApart is this
  // map's only while a step of it runs.
  const sceneSteps = builder.buildSceneSteps(bounds.baseX, bounds.baseY, bounds.sizeX, bounds.sizeY, true);
  let scene: Scene;
  for (;;) {
    const before = builder.keepApart;
    builder.keepApart = keepApart;
    let r: IteratorResult<void, Scene>;
    try {
      r = sceneSteps.next();
    } finally {
      builder.keepApart = before;
    }
    if (r.done) {
      scene = r.value;
      break;
    }
    yield;
  }
  const textures = cache.textures;
  const pairs = new Map<number, { world: GeometryPair; decal: GeometryPair }>();
  const chunkOf = (tx: number, ty: number, level: number): { world: GeometryPair; decal: GeometryPair } => {
    const k = (Math.floor(tx / CHUNK_TILES) * 4096 + Math.floor(ty / CHUNK_TILES)) * 4 + level;
    let p = pairs.get(k);
    if (!p) pairs.set(k, (p = { world: newPair(), decal: newPair() }));
    return p;
  };

  const animated: MapAnimLoc[] = [];
  const budget = heldApartBudget();
  // An animated loc, or one a replay's loc replaces, goes on the list instead of into the mesh (each kind
  // up to its own budget: heldApartBudget).
  // `slotOnly`: held only when a replay's loc takes or leaves its slot (a wall: animated and multi-state
  // walls stay merged as before).
  const held = (entity: Entity | undefined, loc: SceneLoc, floor: boolean, level: number, slotOnly = false): boolean => {
    if (!(entity instanceof LocEntity)) return false;
    const key = slotOf(entity.level, entity.tileX, entity.tileY, entity.type);
    const slot = key && replaced?.has(key) ? key : undefined;
    if (slotOnly && !slot) return false;
    // A multiloc whose variant follows a var the replay records: resolved again as the values change.
    const varies = cache.recordedVars.size > 0 && locVaries(cache.locTypes.load(entity.id), cache.recordedVars);
    if (entity.seqId < 0 && !slot && !varies) return false;
    if (!budget(!!slot)) return false;
    animated.push({ entity, x: loc.x, y: loc.y, floor, level, ...(slot ? { slot } : {}), ...(varies ? { varies } : {}) });
    return true;
  };
  for (let level = 0; level < scene.levels; level++) {
    for (let tx = 0; tx < scene.sizeX; tx++) {
      for (let ty = 0; ty < scene.sizeY; ty++) {
        const tile = scene.tiles[level][tx][ty];
        if (!tile) continue;
        const from = Math.max(0, Math.min(3, tile.minLevel));
        const { world: out, decal } = chunkOf(tx, ty, from);
        if (tile.tileModel) addTile(out, tile.tileModel, textures, layerOf, level);
        const fd = tile.floorDecoration;
        if (fd && !held(fd.entity, fd, true, from)) addEntity(decal, cache, layerOf, scene, fd.entity, fd, 0, 0, level);
        const wall = tile.wall;
        if (wall) {
          if (!held(wall.entity0, wall, false, from, true)) addEntity(out, cache, layerOf, scene, wall.entity0, wall, 0, 0, level);
          if (!held(wall.entity1, wall, false, from, true)) addEntity(out, cache, layerOf, scene, wall.entity1, wall, 0, 0, level);
        }
        const wd = tile.wallDecoration;
        if (wd) {
          addEntity(out, cache, layerOf, scene, wd.entity0, wd, wd.offsetX, wd.offsetY, level);
          addEntity(out, cache, layerOf, scene, wd.entity1, wd, 0, 0, level);
        }
        for (const loc of tile.locs) {
          if (loc.startX !== tx || loc.startY !== ty) continue;
          if (!held(loc.entity, loc, false, from)) addEntity(out, cache, layerOf, scene, loc.entity, loc, 0, 0, level);
        }
        // A tile with models can take milliseconds (a big loc's model): a map built ahead may stop after any.
        if (fd || wall || wd || tile.locs.length) yield;
      }
      yield;
    }
  }
  const chunks: MapChunk[] = [];
  let built = 0;
  for (const [k, p] of pairs) {
    if (built++) yield;
    // Compact (GeometryBuilder build): the map is the bulk of a replay's memory, CPU and GPU.
    const opaque = p.world.opaque.build(true);
    const alpha = p.world.alpha.build(true);
    const decal = p.decal.opaque.build(true);
    const decalAlpha = p.decal.alpha.build(true);
    if (!opaque && !alpha && !decal && !decalAlpha) continue;
    const c = k >> 2;
    chunks.push({
      centerX: Math.floor(c / 4096) * CHUNK_TILES + CHUNK_TILES / 2,
      centerY: (c % 4096) * CHUNK_TILES + CHUNK_TILES / 2,
      level: k & 3,
      opaque,
      alpha,
      decal,
      decalAlpha,
    });
  }
  return { scene, bounds, opaque: null, alpha: null, chunks, groundY: groundYOf(scene, plane), animated };
}

/** The floor's middle height on `plane` (three.js Y), over the tiles that have a floor (not the void round a raid room). */
export function groundYOf(scene: Scene, plane: number): number {
  let sum = 0;
  let n = 0;
  const lv = Math.min(plane, scene.levels - 1);
  const hm = scene.tileHeights[lv];
  for (let x = 0; x < scene.sizeX; x++) for (let y = 0; y < scene.sizeY; y++) {
    if (!scene.tileUnderlays[lv][x][y] && !scene.tileOverlays[lv][x][y]) continue;
    sum += hm[x][y];
    n++;
  }
  return n ? -sum / n / 128 : 0;
}

function addEntity(
  out: GeometryPair,
  cache: ReplayCache,
  layerOf: TextureLayerOf,
  scene: Scene,
  entity: Entity | undefined,
  sceneLoc: SceneLoc,
  offX: number,
  offY: number,
  level: number,
): void {
  if (!entity) return;
  const textures = cache.textures;
  if (entity instanceof Model) {
    addModel(out, entity, textures, layerOf, sceneLoc.x + offX, sceneLoc.height, sceneLoc.y + offY, true, level);
    return;
  }
  if (!(entity instanceof LocEntity)) return;
  const placed = mapLocModel(cache, scene, entity, -1);
  if (placed) addModel(out, placed.model, textures, layerOf, sceneLoc.x + offX, placed.height, sceneLoc.y + offY, true, level);
}

/**
 * A loc the map keeps as an entity (animated, or multi-state) as a model posed in `frame` of its
 * animation (-1: resting), contoured to the ground, with the height it stands at; placed as
 * SdMapDataLoader.addLocEntities places it. Null when it can't be built.
 */
export function mapLocModel(cache: ReplayCache, scene: Scene, entity: LocEntity, frame: number): { model: Model; height: number } | null {
  let locType = cache.locTypes.load(entity.id);
  if (locType.transforms) {
    const t = locType.transform(cache.varManager, cache.locTypes, locVaries(locType, cache.recordedVars));
    if (!t) return null;
    locType = t;
  }
  let sizeX = locType.sizeX;
  let sizeY = locType.sizeY;
  if (entity.rotation === 1 || entity.rotation === 3) [sizeX, sizeY] = [sizeY, sizeX];
  const { tileX, tileY } = entity;
  const startX = (sizeX >> 1) + tileX;
  const endX = ((sizeX + 1) >> 1) + tileX;
  const startY = (sizeY >> 1) + tileY;
  const endY = ((sizeY + 1) >> 1) + tileY;
  const hm = scene.tileHeights[entity.level];
  const clampX = (v: number) => Math.min(v, scene.sizeX);
  const clampY = (v: number) => Math.min(v, scene.sizeY);
  const centerHeight =
    (hm[clampX(endX)][clampY(endY)] + hm[clampX(startX)][clampY(endY)] + hm[clampX(startX)][clampY(startY)] + hm[clampX(endX)][clampY(startY)]) >> 2;
  const entityX = (tileX << 7) + (sizeX << 6);
  const entityZ = (tileY << 7) + (sizeY << 6);
  const contour: ContourGroundInfo = {
    type: locType.contourGroundType,
    param: locType.contourGroundParam,
    heightMap: hm,
    heightMapAbove: entity.level < scene.levels - 1 ? scene.tileHeights[entity.level + 1] : undefined,
    entityX,
    entityY: centerHeight,
    entityZ,
  };
  const model = cache.locModels.getModelAnimated(locType, entity.type, entity.rotation, frame >= 0 ? entity.seqId : -1, frame, contour);
  return model ? { model, height: centerHeight } : null;
}
