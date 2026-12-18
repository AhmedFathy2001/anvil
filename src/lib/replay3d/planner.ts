/**
 * Working out which cache groups a replay needs, as plain functions over ids and bytes (no fetch, no
 * loaders), so they can be tested on their own. prefetch.ts runs them in phases, because each phase
 * can only be planned once the previous one has been read:
 *   1. reference tables, configs, map squares   (from the area and the replay's ids)
 *   2. models                                    (from the configs and the map's locs)
 *   3. texture sprites, animation frames/keyframes (from the models' textures and the seqs)
 *   4. skeletons (frame bases)                    (from the frames)
 */
import { motionTracks, othersTracks } from './gameView';
import { INSTANCE_TILES, instanceOverlaps, instancesByTick, TOO_MANY_INSTANCES, type InstanceTemplate } from './instance';
import { ByteBuffer } from './rs/io/ByteBuffer';
import { recordedLocSeqs } from './locAnims';
import { knownServerModels, parseNpcOverride } from './npcOverrides';
import { gpuSettingsOf } from './overlays/parse';

/** A world area: a tile and how many tiles around it to draw. */
export interface WorldArea {
  /** World tile coordinates. */
  x: number;
  y: number;
  plane: number;
  /** Tiles drawn on each side of (x, y). */
  radius: number;
  /** The exact rectangle to build, when it isn't a square round (x, y) (an instance's own tiles). */
  bounds?: SceneBounds;
}

/** The scene rectangle (in world tiles) SceneBuilder.buildScene is asked for. */
export interface SceneBounds {
  baseX: number;
  baseY: number;
  sizeX: number;
  sizeY: number;
}

export const MAP_SQUARE = 64;

/**
 * The rectangle drawn for an area, with a small border so tiles at the edge still get their
 * neighbours' heights and blending (SceneBuilder blends 5 tiles out).
 */
/** Tiles sceneBoundsFor adds round an area. */
export const AREA_BORDER = 6;

export function sceneBoundsFor(area: WorldArea, border = AREA_BORDER): SceneBounds {
  if (area.bounds) return { ...area.bounds };
  const r = Math.max(1, Math.ceil(area.radius)) + border;
  return { baseX: Math.floor(area.x) - r, baseY: Math.floor(area.y) - r, sizeX: r * 2 + 1, sizeY: r * 2 + 1 };
}

/** A map square (64x64 tiles) and its group id in the maps index (modern OSRS: (x << 8) | y). */
export interface MapSquareRef {
  mapX: number;
  mapY: number;
  group: number;
}

export const mapSquareGroup = (mapX: number, mapY: number) => (mapX << 8) | mapY;

/** The map squares a scene rectangle touches, in the order SceneBuilder visits them. */
export function mapSquaresFor(b: SceneBounds): MapSquareRef[] {
  const out: MapSquareRef[] = [];
  const x0 = Math.floor(b.baseX / MAP_SQUARE);
  const y0 = Math.floor(b.baseY / MAP_SQUARE);
  const x1 = Math.ceil((b.baseX + b.sizeX) / MAP_SQUARE);
  const y1 = Math.ceil((b.baseY + b.sizeY) / MAP_SQUARE);
  for (let mx = x0; mx < x1; mx++) for (let my = y0; my < y1; my++) out.push({ mapX: mx, mapY: my, group: mapSquareGroup(mx, my) });
  return out;
}

/**
 * The loc ids placed inside a scene rectangle by one map square's loc file (the same walk and bounds
 * test as SceneBuilder.decodeLocs, without building anything). `margin` keeps locs a few tiles outside,
 * since a big loc's model reaches over its origin tile.
 */
export function locIdsInSquare(data: Int8Array, sq: MapSquareRef, b: SceneBounds, margin = 2): number[] {
  const ids = new Set<number>();
  const buffer = new ByteBuffer(data);
  const offX = sq.mapX * MAP_SQUARE - b.baseX;
  const offY = sq.mapY * MAP_SQUARE - b.baseY;
  let id = -1;
  let idDelta: number;
  while (buffer.remaining > 0 && (idDelta = buffer.readSmart3()) !== 0) {
    id += idDelta;
    let pos = 0;
    let posDelta: number;
    while ((posDelta = buffer.readUnsignedSmart()) !== 0) {
      pos += posDelta - 1;
      buffer.readUnsignedByte();
      const sx = ((pos >> 6) & 0x3f) + offX;
      const sy = (pos & 0x3f) + offY;
      if (sx >= -margin && sy >= -margin && sx < b.sizeX + margin && sy < b.sizeY + margin) ids.add(id);
    }
  }
  return [...ids];
}

/** The player's look, as the plugin records it: RuneLite's PlayerComposition. */
export interface PlayerLooks {
  /**
   * Twelve equipment slots (KitType order: head, cape, amulet, weapon, torso, shield, arms, legs,
   * hair, hands, boots, jaw). 0 is empty; 256..2047 is body kit (value - 256); 2048+ is an item (value - 2048).
   */
  equipment: number[];
  /** 0 male, 1 female. */
  gender: number;
  /** Body colour indexes: hair, torso, legs, feet, skin. */
  colours: number[];
}

/** RuneLite's PlayerComposition offsets: 256..2047 a body kit, 2048+ an item (value - 2048). */
export const KIT_OFFSET = 256;
export const ITEM_OFFSET = 2048;
export const EQUIPMENT_SLOTS = 12;

/** A `looks` entry of a v1 replay: [equipment ×12, gender, colours ×5]. Null when it isn't one. */
export function parseLooks(look: unknown): PlayerLooks | null {
  if (!Array.isArray(look) || look.length < EQUIPMENT_SLOTS + 1 || !look.every((n) => Number.isInteger(n))) return null;
  const nums = look as number[];
  return {
    equipment: nums.slice(0, EQUIPMENT_SLOTS),
    gender: nums[EQUIPMENT_SLOTS] === 1 ? 1 : 0,
    colours: nums.slice(EQUIPMENT_SLOTS + 1, EQUIPMENT_SLOTS + 6),
  };
}

export function looksObjIds(l: PlayerLooks): number[] {
  return [...new Set(l.equipment.filter((v) => v >= ITEM_OFFSET).map((v) => v - ITEM_OFFSET))];
}

export function looksKitIds(l: PlayerLooks): number[] {
  return [...new Set(l.equipment.filter((v) => v >= KIT_OFFSET && v < ITEM_OFFSET).map((v) => v - KIT_OFFSET))];
}

/** What a replay asks for, gathered from its frames (see replayNeeds). */
export interface SceneNeeds {
  area: WorldArea;
  npcIds: number[];
  looks: PlayerLooks[];
  /** Animation (sequence) ids: actors' anim and pose ids, spotanims' own seqs. */
  seqIds: number[];
  spotAnimIds: number[];
  /** Locs that came after the map loaded (fires, opened doors): their own ids (newer recordings). */
  locIds?: number[];
  /** Items lying on the ground (newer recordings). */
  objIds?: number[];
  /** Models the server put on npcs in place of their configs' (npcOverrides.ts, newer recordings). */
  modelIds?: number[];
  /**
   * The instances (raids, bosses, houses: instance.ts) whose scene reaches the area at some tick, in
   * the order they first come; their template squares are fetched instead of the area's own.
   */
  instances?: InstanceTemplate[];
}

/** An item on the ground, as recorded (`gi`). */
export interface GroundItem {
  id: number;
  qty: number;
  x: number;
  y: number;
  plane: number;
  /** Newer recordings: the client tick it despawns on and the one it shows to others from (TileItem), absolute. */
  despawnTick?: number;
  visibleTick?: number;
  /** Only its owner sees it (TileItem.isPrivate). */
  private?: boolean;
  /** TileItem ownership: 0 none, 1 self, 2 other, 3 group. */
  ownership?: number;
}

/**
 * Parses a frame's `gi` list, at most 500: [id, qty, x, y, plane] flattened, or (newer recordings, whose
 * frames with items carry the tick count `tk`) [id, qty, x, y, plane, despawn tick, visible tick,
 * private, ownership]. `wide` says which (the frame's `tk` is a number).
 */
export function parseGroundItems(v: unknown, wide = false): GroundItem[] {
  if (!Array.isArray(v)) return [];
  const n = wide ? 9 : 5;
  const out: GroundItem[] = [];
  for (let i = 0; i + n - 1 < v.length && out.length < 500; i += n) {
    const row = v.slice(i, i + n);
    if (!row.every((x) => typeof x === 'number' && Number.isInteger(x))) continue;
    const [id, qty, x, y, plane] = row as number[];
    if (id < 0 || plane < 0 || plane > 3) continue;
    const g: GroundItem = { id, qty, x, y, plane };
    if (wide) {
      g.despawnTick = row[5];
      g.visibleTick = row[6];
      g.private = row[7] === 1;
      g.ownership = row[8];
    }
    out.push(g);
  }
  return out;
}

/** A frame's ground items, whichever shape it was recorded in (`tk` beside `gi`: the newer one). */
export function frameGroundItems(ui: { gi?: unknown; tk?: unknown }): GroundItem[] {
  return parseGroundItems(ui.gi, typeof ui.tk === 'number');
}

/** A loc that came after the map loaded, as recorded (`dl`): id, world tile, plane, the client's config (type, rotation). */
export interface DynamicLoc {
  id: number;
  x: number;
  y: number;
  plane: number;
  type: number;
  rotation: number;
  /** When it came (playback ms), set by the playback; unknown when it was there from the start. */
  since?: number;
}

/** Parses a frame's `dl` list ([id, x, y, plane, config] flattened), at most 500. */
export function parseDynamicLocs(v: unknown): DynamicLoc[] {
  if (!Array.isArray(v)) return [];
  const out: DynamicLoc[] = [];
  for (let i = 0; i + 4 < v.length && out.length < 500; i += 5) {
    const [id, x, y, plane, config] = v.slice(i, i + 5);
    if (![id, x, y, plane, config].every((n) => typeof n === 'number' && Number.isInteger(n))) continue;
    if (id < 0 || plane < 0 || plane > 3) continue;
    out.push({ id, x, y, plane, type: config & 0x1f, rotation: (config >> 6) & 3 });
  }
  return out;
}

/**
 * The config groups (index 2) a scene needs. Floors, locs, varbits (multiloc/multinpc transforms)
 * and seqs (the loc and npc model loaders are built on them) always; the rest as asked.
 */
export function configGroupsFor(n: Pick<SceneNeeds, 'npcIds' | 'looks' | 'seqIds' | 'spotAnimIds' | 'objIds'>, c: {
  UNDERLAY: number;
  OVERLAY: number;
  LOC: number;
  VARBIT: number;
  NPC: number;
  OBJ: number;
  IDK: number;
  SEQ: number;
  SPOTANIM: number;
}): number[] {
  const g = [c.UNDERLAY, c.OVERLAY, c.LOC, c.VARBIT, c.SEQ];
  if (n.npcIds.length) g.push(c.NPC);
  if (n.looks.length) g.push(c.OBJ, c.IDK);
  else if (n.objIds?.length) g.push(c.OBJ);
  if (n.spotAnimIds.length) g.push(c.SPOTANIM);
  return g;
}

/** A frame id is (archive << 16) | file; each archive is one group of the frames index. */
export function frameArchiveIds(frameIds: Iterable<number>): number[] {
  const out = new Set<number>();
  for (const f of frameIds) if (f >= 0) out.add(f >>> 16);
  return [...out];
}

/** The skeleton (base) id every frame file of a frames archive starts with. */
export function frameBaseId(frameFile: Int8Array): number {
  return ((frameFile[0] & 0xff) << 8) | (frameFile[1] & 0xff);
}

/** The skeleton (base) id of a skeletal keyframe file: a version byte, then the base id. */
export function skeletalBaseId(file: Int8Array): number {
  return ((file[1] & 0xff) << 8) | (file[2] & 0xff);
}

/** Unique non-negative ids. */
export function ids(list: Iterable<number | undefined | null>): number[] {
  const out = new Set<number>();
  for (const v of list) if (v != null && Number.isInteger(v) && v >= 0) out.add(v);
  return [...out];
}

/**
 * A replay frame's actor: [key, npcId, x, y, orientation, anim, pose, spotAnim, hpRatio, hpScale,
 * lookRef?]. `lookRef` (newer recordings) names the entry of `looks` the player wears at that tick
 * (the recorder writes a new one, e.g. "p5~2", whenever a player's gear changes); without it the
 * look is looks[key]. The key alone is the actor's identity.
 */
export type ReplayActor = [string, number, number, number, number, number, number, number, number, number, string?];

/** The `looks` entry an actor tuple wears: its look ref when it has one, else its key. */
export function lookKeyOf(a: readonly unknown[]): string {
  const ref = a[10];
  return typeof ref === 'string' && ref ? ref : (a[0] as string);
}

/** What one replay frame needs drawn. `x`/`y` of actors are 1/128 tile; the area centres on "me". */
export function replayNeeds(
  frame: { plane: number; actors: ReplayActor[] },
  looks: Record<string, number[]> | undefined,
  radius = 16,
  opts: { animations?: boolean } = {},
): SceneNeeds {
  const me = frame.actors.find((a) => a[0] === 'me') ?? frame.actors[0];
  const area: WorldArea = { x: me ? me[2] >> 7 : 0, y: me ? me[3] >> 7 : 0, plane: frame.plane, radius };
  const parsed: PlayerLooks[] = [];
  for (const a of frame.actors) {
    if (a[1] !== -1) continue;
    const l = parseLooks(looks?.[lookKeyOf(a)]);
    if (l) parsed.push(l);
  }
  return {
    area,
    npcIds: ids(frame.actors.map((a) => (a[1] >= 0 ? a[1] : null))),
    modelIds: ids(frame.actors.flatMap((a) => (a[1] >= 0 ? [...(parseNpcOverride((a as unknown as unknown[])[17])?.models ?? []), ...knownServerModels(a[1])] : []))),
    looks: parsed,
    seqIds: opts.animations ? ids(frame.actors.flatMap((a) => [a[5], a[6]])) : [],
    spotAnimIds: opts.animations ? ids(frame.actors.map((a) => a[7])) : [],
  };
}

/** A replay frame as the planner reads it: [ms, plane, actors, hits, shots, ...]. */
export type PlannerFrame = [number, number, ReplayActor[], unknown[], unknown[], ...unknown[]];

/**
 * Where the recording player spent the most ticks without moving further than `jump` tiles in one
 * tick (a teleport, or a raid's next room, which is a new instance far off): that stretch's box of
 * tiles [x0, y0, x1, y1], how far around it still counts (`jump`) and the plane it began on, or null
 * without the player.
 */
export function mainStay(frames: readonly PlannerFrame[], jump: number): [number, number, number, number, number, number] | null {
  type Stay = { box: [number, number, number, number]; n: number; plane: number };
  let best: Stay | null = null;
  let cur: Stay | null = null;
  let px = 0;
  let py = 0;
  for (const f of frames) {
    const me = f[2]?.find((a) => a[0] === 'me');
    if (!me || !(me[2] >= 0) || !(me[3] >= 0)) continue;
    const x = me[2] >> 7;
    const y = me[3] >> 7;
    if (!cur || Math.max(Math.abs(x - px), Math.abs(y - py)) > jump) cur = { box: [x, y, x, y], n: 0, plane: f[1] };
    cur.box = [Math.min(cur.box[0], x), Math.min(cur.box[1], y), Math.max(cur.box[2], x), Math.max(cur.box[3], y)];
    cur.n++;
    if (!best || cur.n > best.n) best = cur;
    px = x;
    py = y;
  }
  return best ? [...best.box, jump, best.plane] : null;
}

/**
 * What a whole replay needs to play: every tick's actors, their animations, poses and spot
 * animations, and every projectile's spotanim. The area is centred on the box every actor (and
 * projectile tile) stays in, at least `radius` tiles out and at most `maxRadius`, on the first
 * tick's plane.
 */
export function replayNeedsAll(
  frames: PlannerFrame[],
  looks: Record<string, number[]> | undefined,
  opts: { radius?: number; maxRadius?: number; margin?: number } = {},
): SceneNeeds {
  const { radius = 16, maxRadius = 40, margin = 3 } = opts;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const stay = mainStay(frames, maxRadius * 2);
  const grow = (tx: number, ty: number) => {
    // Only what is near where the recording player spent most of the replay: a teleport or a new
    // instance (a raid's next room) is far away, and the area can't hold both.
    if (stay && (tx < stay[0] - stay[4] || tx > stay[2] + stay[4] || ty < stay[1] - stay[4] || ty > stay[3] + stay[4])) return;
    x0 = Math.min(x0, tx);
    y0 = Math.min(y0, ty);
    x1 = Math.max(x1, tx);
    y1 = Math.max(y1, ty);
  };
  const npcIds: number[] = [];
  const seqIds: number[] = [];
  const spotIds: number[] = [];
  const players = new Set<string>();
  const locIds: number[] = [];
  const objIds: number[] = [];
  const modelIds: number[] = [];
  for (const f of frames) {
    const ui = f[5] as { dl?: unknown; gi?: unknown; gfx?: unknown } | null | undefined;
    if (ui && typeof ui === 'object') {
      for (const l of parseDynamicLocs(ui.dl)) locIds.push(l.id);
      for (const g of frameGroundItems(ui)) objIds.push(g.id);
      if (Array.isArray(ui.gfx)) for (const g of ui.gfx.slice(0, 100)) if (Array.isArray(g) && typeof g[0] === 'number') spotIds.push(g[0]);
    }
    for (const a of f[2]) {
      grow(a[2] >> 7, a[3] >> 7);
      if (a[1] >= 0) {
        npcIds.push(a[1]);
        const ov = parseNpcOverride((a as unknown as unknown[])[17]);
        if (ov?.models) modelIds.push(...ov.models);
        modelIds.push(...knownServerModels(a[1]));
      } else players.add(lookKeyOf(a));
      seqIds.push(a[5], a[6]);
      spotIds.push(a[7]);
    }
    for (const s of f[4] ?? []) {
      if (!Array.isArray(s)) continue;
      spotIds.push(s[0] as number);
      if (typeof s[3] === 'number' && typeof s[4] === 'number') grow(s[3], s[4]);
      if (typeof s[5] === 'number' && typeof s[6] === 'number') grow(s[5], s[6]);
    }
  }
  // The poses playback draws from each client frame (newer recordings: the player's own from `mv`, everyone
  // else's from `af`), which the ticks' actor lists may never carry: a run or a weapon's stance seen only
  // between ticks would otherwise be read before it was fetched.
  for (const s of framePoses(frames)) seqIds.push(s);
  // The animations the server played on locs (`la`, locAnims.ts).
  seqIds.push(...recordedLocSeqs(frames));
  const me = frames[0]?.[2].find((a) => a[0] === 'me') ?? frames[0]?.[2][0];
  let area: WorldArea;
  if (x0 === Infinity) {
    area = { x: me ? me[2] >> 7 : 0, y: me ? me[3] >> 7 : 0, plane: frames[0]?.[1] ?? 0, radius };
  } else {
    const half = Math.ceil(Math.max(x1 - x0, y1 - y0) / 2) + margin;
    area = { x: Math.floor((x0 + x1) / 2), y: Math.floor((y0 + y1) / 2), plane: stay ? stay[5] : frames[0][1], radius: Math.min(maxRadius, Math.max(radius, half)) };
  }
  const parsed: PlayerLooks[] = [];
  const seen = new Set<string>();
  for (const key of players) {
    const l = parseLooks(looks?.[key]);
    if (!l) continue;
    const sig = JSON.stringify(l);
    if (seen.has(sig)) continue;
    seen.add(sig);
    parsed.push(l);
  }
  const bounds = sceneBoundsFor(area);
  const instances = [...new Set(instancesByTick(frames))].filter((t): t is InstanceTemplate => !!t && instanceOverlaps(t, bounds));
  return { area, npcIds: ids(npcIds), looks: parsed, seqIds: ids(seqIds), spotAnimIds: ids(spotIds), locIds: ids(locIds), objIds: ids(objIds), modelIds: ids(modelIds), instances };
}

/** The pose animations the recording's client frames show (gameView motionTracks / othersTracks read them for playback). */
export function framePoses(frames: readonly (readonly unknown[])[]): number[] {
  const times = frames.map((f) => Number(f[0]));
  const out: number[] = [];
  for (const s of motionTracks(frames, times).own) if (s.pose !== undefined) out.push(s.pose);
  for (const tr of othersTracks(frames, times).values()) for (const s of tr) if (s.pose !== undefined) out.push(s.pose);
  return ids(out);
}

/**
 * Per tick, the instance the scene `bounds` is drawn as: the one in force then when it reaches the
 * bounds; while the player is elsewhere (in another instance's room, or outside), the one shown last
 * (before the first, the first to come). Null throughout for the open world.
 */
export function sceneInstanceByTick(frames: readonly (readonly unknown[])[], bounds: SceneBounds): (InstanceTemplate | null)[] {
  const inForce = instancesByTick(frames).map((t) => (t && instanceOverlaps(t, bounds) ? t : null));
  let cur = inForce.find((t) => t) ?? null;
  return inForce.map((t) => (cur = t ?? cur));
}

/**
 * The tiles the client draws of an instance: its whole 104 x 104 scene. The client builds it 40 tiles
 * into its 184-tile extended scene, so the outermost ring gets tile models too; nothing is loaded
 * beyond (an instance's template is 13 x 13 chunks; expanded map loading only widens the open
 * world), though big locs on the last rows reach out there (Scene.INSTANCE_LOC_OVERHANG). Pure.
 */
export function instanceBounds(t: Pick<InstanceTemplate, 'baseX' | 'baseY'>): SceneBounds {
  return { baseX: t.baseX, baseY: t.baseY, sizeX: INSTANCE_TILES, sizeY: INSTANCE_TILES };
}

/** The area an instance is drawn as: its own tiles (instanceBounds), on `area`'s plane. Pure. */
export function instanceArea(t: InstanceTemplate, area: Pick<WorldArea, 'plane'> & Partial<WorldArea>): WorldArea {
  const b = instanceBounds(t);
  return { x: b.baseX + (b.sizeX >> 1), y: b.baseY + (b.sizeY >> 1), plane: area.plane, radius: b.sizeX >> 1, bounds: b };
}

/**
 * Most places one replay builds a map for (a whole raid is a few dozen layouts). Past it, ticks in a
 * new place get no map (sceneAreas' `capped`): never another place's map.
 */
export const SCENE_AREAS_MAX = 64;

/** Half the client's scene: it loads 104 x 104 tiles round the player. */
export const CLIENT_SCENE_HALF = 52;
/** The client's own draw distance (tiles), without the GPU plugin. */
export const CLIENT_DRAW_TILES = 25;
/** The furthest round the player an open-world map is built for a long draw distance (a 184-tile scene). */
export const MAX_VIEW_REACH = CLIENT_SCENE_HALF + 5 * 8;

/**
 * Per tick, how far from the player the client showed ground (tiles): its own 25 without the GPU
 * plugin; with it, the plugin's draw distance, as far as the scene it loaded reaches (104 tiles, plus
 * the plugin's "Extended map loading" chunks on each side). From the recorded RuneLite settings (`rl`),
 * held between the ticks that carry them. Pure.
 */
export function viewReachByTick(frames: readonly (readonly unknown[])[]): number[] {
  let reach = CLIENT_DRAW_TILES;
  return frames.map((f) => {
    const ui = f[5];
    if (ui && typeof ui === 'object' && !Array.isArray(ui) && 'rl' in ui) {
      const gpu = gpuSettingsOf((ui as { rl?: unknown }).rl);
      reach = gpu ? Math.min(MAX_VIEW_REACH, gpu.drawDistance, CLIENT_SCENE_HALF + gpu.expandedChunks * 8) : CLIENT_DRAW_TILES;
    }
    return reach;
  });
}

/** One place a replay's map is built for: what to fetch for it, its rectangle and the instance per tick there. */
export interface SceneArea {
  needs: SceneNeeds;
  bounds: SceneBounds;
  /** Per tick of the whole replay, the instance this area is drawn as (sceneInstanceByTick). */
  instances: (InstanceTemplate | null)[];
}

const unionIds = (a: number[], b: number[]) => ids([...a, ...b]);

/**
 * The places the recording player goes in a replay, each with the map to build there, and per tick
 * the one to show. A new place begins where the player moves further than a scene in one tick (a
 * teleport) and wherever the instance in force changes: the client builds a raid's or boss's scene
 * again for each layout it sends (a raid's next room, the same rooms seen from a new base), so each
 * layout is a place of its own, drawn over exactly its own tiles. A place met before is used again:
 * the same layout, or in the open world the same spot on the same plane. A tick never shows another
 * place's map: past SCENE_AREAS_MAX places (or MAX_INSTANCE_TEMPLATES layouts) its byTick is -1, no
 * map, and `capped` counts those ticks.
 */
export function sceneAreas(
  frames: PlannerFrame[],
  looks: Record<string, number[]> | undefined,
  opts: { radius?: number; maxRadius?: number; margin?: number } = {},
): { areas: SceneArea[]; byTick: number[]; capped: number } {
  const jump = (opts.maxRadius ?? 40) * 2;
  const standing = instancesByTick(frames);
  const reach = viewReachByTick(frames);
  let capped = 0;
  // Runs of ticks without a jump or a new instance (ticks without the player join the run they are in).
  const runs: { from: number; to: number }[] = [];
  let px = NaN;
  let py = NaN;
  frames.forEach((f, i) => {
    const me = f[2]?.find((a) => a[0] === 'me');
    const ok = !!me && me[2] >= 0 && me[3] >= 0;
    const x = ok ? me[2] >> 7 : px;
    const y = ok ? me[3] >> 7 : py;
    const moved = ok && !Number.isNaN(px) && Math.max(Math.abs(x - px), Math.abs(y - py)) > jump;
    if (!runs.length || moved || standing[i] !== standing[i - 1]) runs.push({ from: i, to: i + 1 });
    else runs[runs.length - 1].to = i + 1;
    px = x;
    py = y;
  });
  const areas: SceneArea[] = [];
  /** Per area, the instance it is drawn as (null: the open world). */
  const ownOf: (InstanceTemplate | null)[] = [];
  const byTick = new Array<number>(frames.length).fill(0);
  const centre = (b: SceneBounds) => [b.baseX + b.sizeX / 2, b.baseY + b.sizeY / 2];
  const noMap = (r: { from: number; to: number }) => {
    for (let i = r.from; i < r.to; i++) byTick[i] = -1;
    capped += r.to - r.from;
  };
  for (const r of runs) {
    if (standing[r.from] === TOO_MANY_INSTANCES) {
      noMap(r);
      continue;
    }
    const part = frames.slice(r.from, r.to);
    const needs = replayNeedsAll(part, looks, opts);
    // In an instance the client draws the whole instance, not just where the player walks, and
    // nothing past it.
    const t = standing[r.from];
    const own = t && instanceOverlaps(t, sceneBoundsFor(needs.area)) ? t : null;
    if (own) needs.area = instanceArea(own, needs.area);
    else {
      // In the open world, as far as the client drew round the player (a long GPU draw distance shows
      // ground to the horizon): the built square reaches that far from its centre.
      let far = 0;
      for (let i = r.from; i < r.to; i++) far = Math.max(far, reach[i]);
      needs.area.radius = Math.max(needs.area.radius, far - AREA_BORDER);
    }
    const bounds = sceneBoundsFor(needs.area);
    const [cx, cy] = centre(bounds);
    let at = own
      ? ownOf.findIndex((o) => o?.key === own.key)
      : areas.findIndex((a, k) => !ownOf[k] && cx >= a.bounds.baseX && cy >= a.bounds.baseY && cx < a.bounds.baseX + a.bounds.sizeX && cy < a.bounds.baseY + a.bounds.sizeY && a.needs.area.plane === needs.area.plane);
    if (at < 0 && areas.length >= SCENE_AREAS_MAX) {
      noMap(r);
      continue;
    }
    if (at < 0) {
      areas.push({ needs: { ...needs, instances: own ? [own] : [] }, bounds, instances: [] });
      ownOf.push(own);
      at = areas.length - 1;
    } else {
      // Back in a place: what this stretch shows there is fetched with it too.
      const n = areas[at].needs;
      n.npcIds = unionIds(n.npcIds, needs.npcIds);
      n.seqIds = unionIds(n.seqIds, needs.seqIds);
      n.spotAnimIds = unionIds(n.spotAnimIds, needs.spotAnimIds);
      n.locIds = unionIds(n.locIds ?? [], needs.locIds ?? []);
      n.objIds = unionIds(n.objIds ?? [], needs.objIds ?? []);
      n.modelIds = unionIds(n.modelIds ?? [], needs.modelIds ?? []);
      const seen = new Set(n.looks.map((l) => JSON.stringify(l)));
      for (const l of needs.looks) if (!seen.has(JSON.stringify(l))) n.looks.push(l);
    }
    for (let i = r.from; i < r.to; i++) byTick[i] = at;
  }
  areas.forEach((a, k) => {
    const own = ownOf[k];
    // An instance's place is always drawn as its own layout; the open world's as whatever instance
    // reaches it then (none, in the open world proper).
    a.instances = own ? frames.map(() => own) : sceneInstanceByTick(frames, a.bounds);
    a.needs.instances = [...new Set(a.instances)].filter((x): x is InstanceTemplate => !!x);
  });
  return { areas, byTick, capped };
}

/** What the interface overlay needs (items held, sprites, fonts): hud/plan.ts, fetched by hud/prefetch.ts. */
export { hudNeeds, type HudNeeds } from './hud/plan';

/**
 * The places in the order to fetch them: the one shown at `tick` first, then by how near (in ticks)
 * each is next met from there, before or after. Places never met (none) come last.
 */
export function areasByNearness(byTick: readonly number[], areaCount: number, tick: number): number[] {
  const near = new Array<number>(areaCount).fill(Infinity);
  for (let i = 0; i < byTick.length; i++) {
    const a = byTick[i];
    if (a >= 0 && a < areaCount) near[a] = Math.min(near[a], Math.abs(i - tick));
  }
  return near.map((d, a) => [d, a] as const).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(([, a]) => a);
}

/**
 * Runs `run` over `items` in order with at most `limit` at once (the next starts as one ends), so a
 * replay with many places asks for a few maps at a time, nearest first. Stops starting new ones once
 * `signal` aborts. Resolves when all started have ended; rejects with the first failure.
 */
export async function inTurns<T>(items: readonly T[], limit: number, run: (item: T) => Promise<unknown>, signal?: AbortSignal): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !signal?.aborted) await run(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
}
