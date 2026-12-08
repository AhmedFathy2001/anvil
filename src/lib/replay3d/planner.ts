/**
 * Working out which cache groups a replay needs, as plain functions over ids and bytes (no fetch, no
 * loaders), so they can be tested on their own. prefetch.ts runs them in phases, because each phase
 * can only be planned once the previous one has been read:
 *   1. reference tables, configs, map squares   (from the area and the replay's ids)
 *   2. models                                    (from the configs and the map's locs)
 *   3. texture sprites, animation frames/keyframes (from the models' textures and the seqs)
 *   4. skeletons (frame bases)                    (from the frames)
 */
import { ByteBuffer } from './rs/io/ByteBuffer';

/** A world area: a tile and how many tiles around it to draw. */
export interface WorldArea {
  /** World tile coordinates. */
  x: number;
  y: number;
  plane: number;
  /** Tiles drawn on each side of (x, y). */
  radius: number;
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
export function sceneBoundsFor(area: WorldArea, border = 6): SceneBounds {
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
   * hair, hands, boots, jaw). 0 is empty; 256..511 is body kit (value - 256); 512+ is an item (value - 512).
   */
  equipment: number[];
  /** 0 male, 1 female. */
  gender: number;
  /** Body colour indexes: hair, torso, legs, feet, skin. */
  colours: number[];
}

export const KIT_OFFSET = 256;
export const ITEM_OFFSET = 512;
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
}

/**
 * The config groups (index 2) a scene needs. Floors, locs, varbits (multiloc/multinpc transforms)
 * and seqs (the loc and npc model loaders are built on them) always; the rest as asked.
 */
export function configGroupsFor(n: Pick<SceneNeeds, 'npcIds' | 'looks' | 'seqIds' | 'spotAnimIds'>, c: {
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

/** A replay frame's actor: [key, npcId, x, y, orientation, anim, pose, spotAnim, hpRatio, hpScale]. */
export type ReplayActor = [string, number, number, number, number, number, number, number, number, number];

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
    const l = parseLooks(looks?.[a[0]]);
    if (l) parsed.push(l);
  }
  return {
    area,
    npcIds: ids(frame.actors.map((a) => (a[1] >= 0 ? a[1] : null))),
    looks: parsed,
    seqIds: opts.animations ? ids(frame.actors.flatMap((a) => [a[5], a[6]])) : [],
    spotAnimIds: opts.animations ? ids(frame.actors.map((a) => a[7])) : [],
  };
}

/** What the interface overlay needs (items held, sprites, fonts): hud/plan.ts, fetched by hud/prefetch.ts. */
export { hudNeeds, type HudNeeds } from './hud/plan';
