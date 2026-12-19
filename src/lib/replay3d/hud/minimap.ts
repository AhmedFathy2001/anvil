/**
 * The minimap of a replay, for the resizable-modern HUD (modern.ts): the scene's image drawn once per
 * scene with the client's own rules (rs/map/MinimapRenderer), on the player's plane; the map function
 * icons (banks, altars, shops) the scene's locs carry; and, each tick, the ground items, the dot
 * colour of each player and where the player is walking to.
 *
 * Map function icons work as in the client: an icon is a floor decoration whose loc config names a
 * map element (loc opcode 82), and the element (config group 35) names the icon's sprite. The element
 * decoder follows the opcode layout of RuneLite's cache library (AreaLoader, BSD-2-Clause, see
 * THIRD_PARTY_NOTICES.md); only the sprite is kept.
 */
import { IDX, type ReplayCache } from '../cache';
import { Container } from '../rs/cache/Container';
import { ByteBuffer } from '../rs/io/ByteBuffer';
import { MinimapRenderer, type MinimapLocChanges, type SceneLocChange } from '../rs/map/MinimapRenderer';
import { getIdFromTag } from '../rs/scene/entity/EntityTag';
import { LocLoadType } from '../rs/scene/SceneBuilder';
import type { Scene } from '../rs/scene/Scene';
import { SpriteLoader } from '../rs/sprite/SpriteLoader';
import { EQUIPMENT_SLOTS, ITEM_OFFSET, frameGroundItems, mapSquaresFor, parseDynamicLocs, parseLooks, type DynamicLoc, type SceneBounds } from '../planner';
import { locOrigin } from '../three/dynamicLocs';
import type { BuiltScene } from '../three/sceneMesh';
import type { MinimapIcon, MinimapImage } from './modern';
import { decodeSprites } from './sprites';
import { errorKey, noteProblem } from '../problems';
import { gpuSettingsOf } from '../overlays/parse';
import { imageRef } from '../imageRefs';

/** The map scene icons (trees, rocks, ladders): sprite group 317. */
const MAP_SCENES = 317;

/** Config group of map elements (the client's world map and minimap icons). */
export const MAP_ELEMENT_GROUP = 35;

/** The mapdot frames (sprite group 300). */
export const DOT = { ITEM: 0, NPC: 1, PLAYER: 2, FRIEND: 3, TEAM: 4, CLAN: 5 } as const;

/** Equipment slot of the cape, whose item names the player's team (the client's blue dots). */
const CAPE_SLOT = 1;

export function minimapImage(cache: ReplayCache, built: BuiltScene, plane: number, changes?: RecordedLocs): MinimapImage | null {
  return renderImage(cache, built.scene, built.bounds, plane, changes);
}

/** The minimap image of a map already built (a replay's scene, or wideMinimapImage's), with the locs recorded at a tick. */
export function minimapImageOf(cache: ReplayCache, map: MapTiles, plane: number, changes?: RecordedLocs): MinimapImage | null {
  return renderImage(cache, map.scene, map.bounds, plane, changes);
}

/**
 * The locs a recording says came after the map loaded (`dl`) and the map's own that went since (`dr`, newer
 * recorders), as in force at a tick. A house is the case that needs them: its rooms are template chunks
 * whose windows and doorways the server swaps for the house's own walls and furniture once it loads, and
 * the client's minimap draws what its scene then holds, not the template.
 */
export interface RecordedLocs {
  added: readonly DynamicLoc[];
  removed: readonly DynamicLoc[];
}

const NO_LOCS: RecordedLocs = Object.freeze({ added: [], removed: [] });

/** Per tick, the recorded locs in force (the same object while nothing changes, so a caller can tell when to draw again). */
export function recordedLocsByTick(frames: readonly (readonly unknown[])[]): RecordedLocs[] {
  const out: RecordedLocs[] = [];
  let cur = NO_LOCS;
  for (const f of frames) {
    const ui = f[5] as { dl?: unknown; dr?: unknown } | null | undefined;
    if (ui && typeof ui === 'object' && ('dl' in ui || 'dr' in ui)) {
      cur = { added: 'dl' in ui ? parseDynamicLocs(ui.dl) : cur.added, removed: 'dr' in ui ? parseDynamicLocs(ui.dr) : cur.removed };
    }
    out.push(cur);
  }
  return out;
}

const LOCS_KEYS = new WeakMap<RecordedLocs, string>();

/**
 * What a set of recorded locs holds, as a string: equal for equal locs whatever object carries them. The minimap is
 * drawn again only when this changes: recordedLocsByTick makes new objects each time it runs (a live batch's
 * arrival) and a key frame repeats `dl` as it was, neither of which changes the picture.
 */
export function recordedLocsKey(l: RecordedLocs): string {
  let k = LOCS_KEYS.get(l);
  if (k === undefined) {
    k = JSON.stringify([l.added, l.removed]);
    LOCS_KEYS.set(l, k);
  }
  return k;
}

/** Recorded locs in a map's tiles (each at its south-west tile, as the scene holds a loc); those outside it left out. */
export function sceneLocChanges(cache: ReplayCache, bounds: SceneBounds, locs: RecordedLocs): MinimapLocChanges {
  const conv = (l: DynamicLoc): SceneLocChange | null => {
    let sx = 1;
    let sy = 1;
    try {
      const t = cache.locTypes.load(l.id);
      [sx, sy] = l.rotation === 1 || l.rotation === 3 ? [t.sizeY, t.sizeX] : [t.sizeX, t.sizeY];
    } catch {
      return null;
    }
    const [x, y] = locOrigin(l, sx, sy);
    const tileX = x - bounds.baseX;
    const tileY = y - bounds.baseY;
    if (tileX < 0 || tileY < 0 || tileX >= bounds.sizeX || tileY >= bounds.sizeY) return null;
    return { id: l.id, tileX, tileY, level: l.plane, type: l.type, rotation: l.rotation };
  };
  const keep = (ls: readonly DynamicLoc[]) => ls.map(conv).filter((c): c is SceneLocChange => c !== null);
  return { added: keep(locs.added), removed: keep(locs.removed) };
}

function renderImage(cache: ReplayCache, scene: Scene, bounds: SceneBounds, plane: number, changes?: RecordedLocs): MinimapImage | null {
  try {
    const mapScenes = SpriteLoader.loadIntoIndexedSprites(cache.index(IDX.SPRITES), MAP_SCENES) ?? [];
    const r = new MinimapRenderer(cache.locTypes, mapScenes);
    const pixels = r.renderMinimap(scene, plane, changes ? sceneLocChanges(cache, bounds, changes) : undefined);
    return { pixels, lines: r.lines, width: scene.sizeX * 4, height: scene.sizeY * 4, baseX: bounds.baseX, baseY: bounds.baseY };
  } catch (e) {
    console.warn('[replay3d hud] minimap', e);
    noteProblem('minimap_failed', errorKey(e), e);
    return null;
  }
}

/** A decoded map and where it lies: a replay's built scene, or the minimap's wider one. */
export interface MapTiles {
  scene: Scene;
  bounds: SceneBounds;
}

/** The client's scene: 104 tiles a side (13 chunks), which its minimap image always covers. */
export const CLIENT_SCENE_TILES = 104;
/**
 * Tiles the minimap image reaches past the replay's own scene on each side. The replay builds only the
 * tiles its camera sees (planner sceneBoundsFor: about 45 a side outdoors), but the client's minimap is
 * drawn from its whole 104-tile scene, and at the default zoom its corners reach 27 tiles from the
 * player (19 tiles to the ring, times the square root of 2 as it turns).
 */
export const MINIMAP_PAD = 30;

/**
 * The tiles the minimap image is drawn from, for a replay scene `b`: grown by MINIMAP_PAD a side so a
 * player anywhere in the scene sees map all round, as in the client. Null when the scene already has
 * the client's size (an instance: its 13 x 13 chunks are all there is).
 */
export function minimapBounds(b: SceneBounds): SceneBounds | null {
  if (b.sizeX >= CLIENT_SCENE_TILES - 2 && b.sizeY >= CLIENT_SCENE_TILES - 2) return null;
  return { baseX: b.baseX - MINIMAP_PAD, baseY: b.baseY - MINIMAP_PAD, sizeX: b.sizeX + MINIMAP_PAD * 2, sizeY: b.sizeY + MINIMAP_PAD * 2 };
}

/**
 * Per tick, whether the client had RuneLite's expanded scene on (the GPU plugin on with "Expanded map
 * loading" above 0), from the recorded RuneLite settings (`rl`), held between the ticks that carry them.
 * The client only expands the open world, so a caller ands this with expandedSceneOf.
 */
export function expandedLoadingByTick(frames: readonly (readonly unknown[])[]): boolean[] {
  let on = false;
  return frames.map((f) => {
    const ui = f[5];
    if (ui && typeof ui === 'object' && !Array.isArray(ui) && 'rl' in ui) {
      const gpu = gpuSettingsOf((ui as { rl?: unknown }).rl);
      on = !!gpu && gpu.expandedChunks > 0;
    }
    return on;
  });
}

/**
 * Whether a replay scene is open world the client would have expanded: not an instance (built as the
 * client's own 104-tile, chunk-aligned scene; an open-world scene here is an odd number of tiles across).
 */
export function expandedSceneOf(b: SceneBounds, expandedLoading: boolean): boolean {
  const instance = b.sizeX === CLIENT_SCENE_TILES && b.sizeY === CLIENT_SCENE_TILES && b.baseX % 8 === 0 && b.baseY % 8 === 0;
  return expandedLoading && !instance;
}

/**
 * The minimap image of the open world round a replay scene, as wide as the client's (minimapBounds):
 * its map squares fetched, then a scene of tiles and locs alone (no models, nothing lit) built for it.
 * Null when the scene needs no more (an instance) or it can't be had; the scene's own image serves then.
 */
export async function wideMinimapImage(cache: ReplayCache, built: BuiltScene, plane: number, signal?: AbortSignal, changes?: RecordedLocs): Promise<{ image: MinimapImage; map: MapTiles } | null> {
  const b = minimapBounds(built.bounds);
  if (!b) return null;
  const maps = cache.index(IDX.MAPS);
  await cache.store.fetchGroups(
    mapSquaresFor(b)
      .filter((sq) => maps.archiveExists(sq.group))
      .map((sq) => [IDX.MAPS, sq.group] as const),
    signal,
  );
  if (signal?.aborted) return null;
  // The builder is shared with the replay's own (stepped) builds: built here in one go, on the open
  // world's files, then put back as it was.
  const builder = cache.sceneBuilder;
  const inst = cache.instance;
  const keep = builder.keepApart;
  try {
    cache.setInstance(null);
    builder.keepApart = undefined;
    const scene = builder.buildScene(b.baseX, b.baseY, b.sizeX, b.sizeY, true, LocLoadType.NO_MODELS);
    const image = renderImage(cache, scene, b, plane, changes);
    return image ? { image, map: { scene, bounds: b } } : null;
  } catch (e) {
    noteProblem('minimap_failed', errorKey(e), e);
    return null;
  } finally {
    cache.setInstance(inst);
    builder.keepApart = keep;
  }
}

/** A map element's icon sprite (opcode 1), or -1 (none, or a layout this decoder doesn't know). */
export function decodeMapElementSprite(data: Int8Array): number {
  const b = new ByteBuffer(data);
  let sprite = -1;
  try {
    for (;;) {
      const op = b.readUnsignedByte();
      if (op === 0) return sprite;
      if (op === 1) sprite = b.readBigSmart();
      else if (op === 2 || op === 18 || op === 25) b.readBigSmart();
      else if (op === 3 || op === 17 || (op >= 10 && op <= 14)) b.readString();
      else if (op === 4 || op === 5) b.readMedium();
      else if (op === 6 || op === 7 || op === 8 || op === 28 || op === 29 || op === 30) b.readUnsignedByte();
      else if (op === 15) {
        const n = b.readUnsignedByte();
        for (let i = 0; i < n * 2; i++) b.readShort();
        b.readInt();
        const m = b.readUnsignedByte();
        for (let i = 0; i < m; i++) b.readInt();
        for (let i = 0; i < n; i++) b.readByte();
      } else if (op === 16) continue;
      else if (op === 19) b.readUnsignedShort();
      else if (op === 21 || op === 22) b.readInt();
      else if (op === 23) for (let i = 0; i < 3; i++) b.readUnsignedByte();
      else if (op === 24) {
        b.readShort();
        b.readShort();
      } else return sprite;
    }
  } catch {
    return sprite;
  }
}

/** What mapIconSpots reads of a scene. */
export interface IconScene {
  sizeX: number;
  sizeY: number;
  /** Per level, column and row: the map's tile flags (bit 2 on level 1: a bridge, the level above drawn as the one below). */
  tileRenderFlags?: readonly (readonly ArrayLike<number>[])[];
  getFloorDecorationTag(level: number, tileX: number, tileY: number): bigint;
}

/**
 * The map function icons of a scene's `plane`, as the client finds them: every tile's floor
 * decoration whose loc names a map element (`elementOf`, -1 none). Scene tiles, west to east.
 *
 * The client's scene has its bridges already lowered: where a level-1 tile is flagged a bridge, each
 * level's tile there holds the map's level above (the Grand Exchange's middle, whose icons the map puts
 * on level 1 is such a "bridge" under the player on level 0). This scene keeps the map's levels as they
 * are, so the level read is moved up the same way, as MinimapRenderer does for the image.
 */
export function mapIconSpots(scene: IconScene, plane: number, elementOf: (locId: number) => number): { tileX: number; tileY: number; element: number }[] {
  const out: { tileX: number; tileY: number; element: number }[] = [];
  const bridges = scene.tileRenderFlags?.[1];
  for (let x = 0; x < scene.sizeX; x++) {
    for (let y = 0; y < scene.sizeY; y++) {
      const level = bridges && (bridges[x]?.[y] & 0x2) === 2 ? plane + 1 : plane;
      if (level >= (scene.tileRenderFlags?.length ?? 4)) continue;
      const tag = scene.getFloorDecorationTag(level, x, y);
      if (!tag) continue;
      const element = elementOf(getIdFromTag(tag));
      if (element >= 0) out.push({ tileX: x, tileY: y, element });
    }
  }
  return out;
}

/**
 * The map function icons of the loaded scene, with their sprites: fetches the map elements' config
 * and the icons' sprites first. Empty when the scene has none or they can't be read.
 */
export async function loadMinimapIcons(cache: ReplayCache, built: MapTiles, plane: number, signal?: AbortSignal): Promise<MinimapIcon[]> {
  const elementOf = (id: number) => {
    try {
      return cache.locTypes.load(id)?.mapFunctionId ?? -1;
    } catch {
      return -1;
    }
  };
  const spots = mapIconSpots(built.scene, plane, elementOf);
  if (!spots.length) return [];
  await cache.store.fetchGroups([[IDX.CONFIGS, MAP_ELEMENT_GROUP]], signal);
  const archive = cache.configArchive(MAP_ELEMENT_GROUP);
  const spriteOf = new Map<number, number>();
  for (const s of spots) {
    if (spriteOf.has(s.element)) continue;
    const f = archive.getFile(s.element);
    spriteOf.set(s.element, f ? decodeMapElementSprite(f.data as Int8Array) : -1);
  }
  const ids = [...new Set([...spriteOf.values()].filter((s) => s >= 0))];
  await cache.store.fetchGroups(
    ids.map((s) => [IDX.SPRITES, s] as const),
    signal,
  );
  const frames = new Map<number, MinimapIcon['sprite'] | null>();
  for (const id of ids) {
    try {
      frames.set(id, cache.store.holds(IDX.SPRITES, id) ? (decodeSprites(Container.decode(new ByteBuffer(cache.store.read(IDX.SPRITES, id))).data)[0] ?? null) : null);
    } catch {
      frames.set(id, null);
    }
  }
  const out: MinimapIcon[] = [];
  for (const s of spots) {
    const sprite = frames.get(spriteOf.get(s.element) ?? -1);
    if (sprite) out.push({ x: (built.bounds.baseX + s.tileX) * 128 + 64, y: (built.bounds.baseY + s.tileY) * 128 + 64, sprite });
  }
  return out;
}

/** The tiles with something lying on them at each tick (`gi`, newer recordings), one dot a tile as the client draws them. */
export function groundItemTilesByTick(frames: readonly (readonly unknown[])[]): { x: number; y: number; plane: number }[][] {
  const out: { x: number; y: number; plane: number }[][] = [];
  let cur: { x: number; y: number; plane: number }[] = [];
  frames.forEach((f, i) => {
    const ui = f[5] as { gi?: unknown } | null | undefined;
    if (ui && typeof ui === 'object' && 'gi' in ui) {
      const seen = new Set<string>();
      cur = [];
      for (const g of frameGroundItems(ui)) {
        const k = `${g.x},${g.y},${g.plane}`;
        if (seen.has(k)) continue;
        seen.add(k);
        cur.push({ x: g.x, y: g.y, plane: g.plane });
      }
    }
    out[i] = cur;
  });
  return out;
}

/**
 * Where the player is walking to at each tick (the minimap's flag), from `tl` (newer recordings:
 * [world x << 16 | y, or -1 for none, ...]). Null while there is none or it wasn't recorded.
 */
export function destinationsByTick(frames: readonly (readonly unknown[])[]): ({ x: number; y: number } | null)[] {
  const out: ({ x: number; y: number } | null)[] = [];
  let cur: { x: number; y: number } | null = null;
  frames.forEach((f, i) => {
    const ui = f[5] as { tl?: unknown } | null | undefined;
    if (ui && typeof ui === 'object' && Array.isArray(ui.tl)) {
      const v = ui.tl[0];
      cur = typeof v === 'number' && Number.isInteger(v) && v >= 0 ? { x: v >>> 16, y: v & 0xffff } : null;
    }
    out[i] = cur;
  });
  return out;
}

/** One icon the POH plugin drew on the minimap: where (world, 1/128 tile) and its picture's hash. */
export interface PohIcon {
  x: number;
  y: number;
  hash: string;
}

/** The most POH icons a tick may hold (Reel keeps at most 200 house objects). */
const MAX_POH_AT = 200;

/**
 * Per tick, the icons RuneLite's Player-owned House plugin drew on the minimap (`poh`, newer recordings: [x, y,
 * {"$img": hash}, ...], sent when they change), carried until the next. Empty where it drew none or it wasn't recorded.
 */
export function pohIconsByTick(frames: readonly (readonly unknown[])[]): PohIcon[][] {
  const out: PohIcon[][] = [];
  let cur: PohIcon[] = [];
  frames.forEach((f, i) => {
    const ui = f[5] as { poh?: unknown } | null | undefined;
    if (ui && typeof ui === 'object' && 'poh' in ui) {
      cur = [];
      const v = Array.isArray(ui.poh) ? ui.poh : [];
      for (let k = 0; k + 2 < v.length && cur.length < MAX_POH_AT; k += 3) {
        const x = v[k];
        const y = v[k + 1];
        const hash = imageRef(v[k + 2]);
        if (hash && Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0) cur.push({ x, y, hash });
      }
    }
    out[i] = cur;
  });
  return out;
}

/** A player's team (the team of the cape it wears; 0 none), as the client works it out. */
export function lookTeam(look: unknown, teamOf: (objId: number) => number): number {
  const l = parseLooks(look);
  if (!l || l.equipment.length < EQUIPMENT_SLOTS) return 0;
  const cape = l.equipment[CAPE_SLOT];
  return cape >= ITEM_OFFSET ? teamOf(cape - ITEM_OFFSET) : 0;
}

/** A player's mapdot: blue when it wears our team's cape, else white (friends and clan aren't recorded). */
export function playerDot(team: number, ourTeam: number): number {
  return ourTeam !== 0 && team === ourTeam ? DOT.TEAM : DOT.PLAYER;
}
