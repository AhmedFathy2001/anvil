/**
 * Scenery painted in order with the actors, as the client paints them.
 *
 * The client has no depth buffer between models: it paints the scene tile by tile from far to near,
 * and each actor, NPC and scenery object whole on its tiles. A big one covers several tiles; it is
 * painted once the tiles of its footprint are, and on a shared tile the farthest-reaching thing goes
 * first. So a player standing in front of Olm's claw (a loc 8 tiles deep, set in the wall, reaching
 * out over the tiles players stand on) is painted after the claw and covers it.
 *
 * Here the depth buffer stays for the map (terrain, walls, the map's own scenery), and actors are
 * squeezed into depth slabs at the front of their footprint (actorMesh.ts). Scenery recorded as it
 * changes (Olm's head and claws, boss wall pieces, things players build) keeps its real depth against
 * the map, but is painted after the actors and skips the pixels of every actor ranked nearer
 * (orderWithActors): playback.ts ranks actors and scenery each frame and each actor leaves its rank in
 * the stencil buffer where it lands.
 */
import * as THREE from 'three';

import { RENDER_ORDER_DECAL, RENDER_ORDER_SCENERY, type SceneMaterials } from './materials';

/** A footprint in tiles: square (an NPC's size) or [x, y] (a loc's, turned). */
export type DrawSize = number | readonly [number, number];

/**
 * The point something rooted at `rootPos` with footprint `size` is ordered and drawn from, seen from
 * `cameraPos` (scene units: tiles, x east, z south), at its own height: its middle moved toward the
 * camera by up to (size - 1) / 2 tiles each way (the centre of its nearest tile, where an actor
 * standing there would be). `edge`: up to size / 2, to its footprint's near edge (scenery, which the
 * client paints over everything else on its own tiles: the floor and walls it is set in).
 */
export function drawPointOf(rootPos: THREE.Vector3, size: DrawSize, cameraPos: THREE.Vector3, out: THREE.Vector3, edge = false): THREE.Vector3 {
  const sx = typeof size === 'number' ? size : size[0];
  const sz = typeof size === 'number' ? size : size[1];
  const less = edge ? 0 : 1;
  out.copy(rootPos);
  if (sx > less) {
    const h = (sx - less) / 2;
    out.x = Math.min(rootPos.x + h, Math.max(rootPos.x - h, cameraPos.x));
  }
  if (sz > less) {
    const h = (sz - less) / 2;
    out.z = Math.min(rootPos.z + h, Math.max(rootPos.z - h, cameraPos.z));
  }
  return out;
}

/** How far scenery centred at `pos` with footprint `size` is ranked from the camera: to its footprint's nearest point. */
export function sceneryDistance(pos: THREE.Vector3, size: DrawSize, cameraPos: THREE.Vector3): number {
  return drawPointOf(pos, size, cameraPos, nearAt, true).distanceTo(cameraPos);
}

const nearAt = new THREE.Vector3();

/** How much farther (tiles) scenery is ranked than an actor on its tile: the actor goes over it. */
export const DRAW_BIAS_SCENERY = -0.15;

/** Before a scenery mesh is drawn: its group's paint rank, which actors' pixels it may cover. */
function setSceneryRank(this: THREE.Mesh, _r: THREE.WebGLRenderer, _s: THREE.Scene, _c: THREE.Camera, _g: unknown, material: THREE.Material): void {
  let p = this.userData.drawScenery ? this : this.parent;
  while (p && !p.userData.drawScenery) p = p.parent;
  const rank = p?.userData.drawRank as number | undefined;
  material.stencilRef = rank ?? 0xff;
}

/**
 * Paints a placed scenery object (a group of loc meshes, materials.ts locOpaque/locAlpha) in order
 * with the actors: ranked by its footprint's near edge (playback.ts ranks it with them), drawn after
 * the actors and never over one ranked nearer.
 */
export function orderWithActors(g: THREE.Object3D, mats: SceneMaterials, size: DrawSize): void {
  g.userData.drawScenery = true;
  g.userData.drawSize = size;
  g.userData.drawEdge = true;
  g.userData.drawBias = DRAW_BIAS_SCENERY;
  g.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (o.material === mats.locOpaque || o.material === mats.opaque) {
      o.material = mats.sceneryOpaque;
      o.renderOrder = RENDER_ORDER_SCENERY;
    } else if (o.material === mats.locAlpha || o.material === mats.alpha) o.material = mats.sceneryAlpha;
    else return;
    o.onBeforeRender = setSceneryRank;
  });
}

/**
 * Paint ranks for the stencil buffer, from a list sorted farthest first: the nearest 255, each farther
 * one less, down to 1 (past 254 the farthest share 1).
 */
export function paintRank(index: number, count: number): number {
  return Math.max(1, 0xff - (count - 1 - index));
}

/**
 * One thing ordered with the actors: where it stands (scene units), its footprint, its key (distance
 * to its draw point less its bias) and its reach (distance to its footprint's farthest corner).
 */
export interface OrderEntry {
  pos: THREE.Vector3;
  size: DrawSize;
  key: number;
  reach: number;
}

/** How far the farthest corner of a footprint centred at `pos` lies from `cameraPos`, along the ground. */
export function reachOf(pos: THREE.Vector3, size: DrawSize, cameraPos: THREE.Vector3): number {
  const hx = (typeof size === 'number' ? size : size[0]) / 2;
  const hz = (typeof size === 'number' ? size : size[1]) / 2;
  return Math.hypot(Math.abs(pos.x - cameraPos.x) + hx, Math.abs(pos.z - cameraPos.z) + hz);
}

const sizeX = (s: DrawSize) => (typeof s === 'number' ? s : s[0]);
const sizeZ = (s: DrawSize) => (typeof s === 'number' ? s : s[1]);

/**
 * Where footprints overlap, the client paints the farthest-reaching first, but only among things on
 * the same tile once a big one's whole footprint is painted: on its nearest tiles. So a player standing
 * on the front tiles of Olm's head (8 tiles deep into the wall) goes over it, while a scarab behind
 * Kephri, though inside Kephri's footprint, is painted before Kephri and goes under. Each big thing is
 * pushed back to `gap` behind every thing reaching less far that overlaps its footprint within a tile
 * of its draw point (those settled first). Edits the keys in place.
 */
export function keepBehindStandersIn(list: OrderEntry[], gap: number): void {
  const byReach = list.filter((e) => sizeX(e.size) > 1 || sizeZ(e.size) > 1).sort((p, q) => p.reach - q.reach);
  const own = new Map(list.map((e) => [e, e.key]));
  for (const big of byReach) {
    const near = big.key + 1;
    let behind = -Infinity;
    for (const e of list) {
      if (e === big || e.reach >= big.reach || own.get(e)! > near) continue;
      if (Math.abs(e.pos.x - big.pos.x) < (sizeX(e.size) + sizeX(big.size)) / 2 && Math.abs(e.pos.z - big.pos.z) < (sizeZ(e.size) + sizeZ(big.size)) / 2) behind = Math.max(behind, e.key + gap);
    }
    if (behind > big.key) big.key = behind;
  }
}

/**
 * A floor decoration drawn apart from the map (an animated one, one that came mid-play) painted as the
 * client paints a tile: its floor decoration before the actors on it, so a player standing there
 * covers it whole (materials.ts locDecal: drawn after the actors, never over their pixels).
 */
export function underActors(g: THREE.Object3D, mats: SceneMaterials): void {
  g.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (o.material === mats.locOpaque || o.material === mats.opaque) {
      o.material = mats.locDecal;
      o.renderOrder = RENDER_ORDER_DECAL;
    } else if (o.material === mats.locAlpha || o.material === mats.alpha) o.material = mats.locDecalAlpha;
  });
}

/** One actor (or scenery) in the slab layering: an OrderEntry with its own distance and its tile tie bias. */
export interface SlabEntry extends OrderEntry {
  /** Its distance before any tie bias or push (where actorMesh puts its slab with no layer). */
  own: number;
  /** Tiles nearer it is drawn than others on its own tile (our player over them, pets under: negative). */
  tie: number;
  /** Scenery ordered with the actors: ranked, never layered. */
  scenery?: boolean;
  /** Where its slab goes (set by layerSlabs). */
  at?: number;
}

const sameTile = (a: OrderEntry, b: OrderEntry) => Math.floor(a.pos.x) === Math.floor(b.pos.x) && Math.floor(a.pos.z) === Math.floor(b.pos.z);
const overlaps = (a: OrderEntry, b: OrderEntry) =>
  Math.abs(a.pos.x - b.pos.x) < (sizeX(a.size) + sizeX(b.size)) / 2 && Math.abs(a.pos.z - b.pos.z) < (sizeZ(a.size) + sizeZ(b.size)) / 2;

/**
 * The client paints a tile's actors one after another, the farthest first, and our own player last
 * (pets first): a tie only among actors standing on the same tile. An actor on the next tile toward the
 * camera is painted after ours whatever the bias, and so is every wall and loc nearer than its tile.
 * So the tie bias moves an actor's key only while another actor shares its tile (it was a bias against
 * everything: our player 0.15 tiles nearer than its tile let it show through the player in front and
 * over the wall on its tile's near edge). Edits the keys in place.
 */
export function applyTileTies(list: SlabEntry[]): void {
  const actors = list.filter((e) => !e.scenery);
  for (const e of actors) if (e.tie && actors.some((o) => o !== e && sameTile(o, e))) e.key -= e.tie;
}

/**
 * Where each actor's depth slab goes, from a list sorted farthest first: at its key, or brought forward
 * just far enough (`gap`) not to share a slab with an actor it overlaps on the ground that was placed
 * before it, by at most `max`. Only actors whose footprints overlap can cut into each other on screen;
 * the pull used to chain through everyone within `gap` of the one before in distance, so in a raid
 * party the nearest actor was drawn up to `max` (0.6 tiles) nearer than where it stands, over walls and
 * scenery the client paints over it. Scenery is left out (it keeps its key). Sets each actor's `at`.
 */
export function layerSlabs(sorted: SlabEntry[], gap: number, max: number): void {
  const placed: SlabEntry[] = [];
  for (const e of sorted) {
    if (e.scenery) continue;
    let lim = Infinity;
    for (const p of placed) if (overlaps(p, e)) lim = Math.min(lim, p.at!);
    e.at = Math.max(e.key - max, Math.min(e.key, lim - gap));
    placed.push(e);
  }
}
