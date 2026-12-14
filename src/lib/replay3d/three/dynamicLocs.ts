/**
 * Locs that came after the map loaded (fires, opened doors, things players build), as the plugin
 * records them (planner.ts DynamicLoc): built and placed the way the map places its own locs
 * (sceneMesh.ts), on the ground they stand on.
 */
import * as THREE from 'three';

import { CYCLE_MS, type SeqTiming } from '../actors';
import type { ReplayCache } from '../cache';
import type { ContourGroundInfo } from '../rs/config/loctype/LocModelLoader';
import { iconModel, iconSpec } from '../hud/itemIcon';
import { Model } from '../rs/model/Model';
import { LocEntity } from '../rs/scene/entity/LocEntity';
import { parseDynamicLocs, type DynamicLoc, type GroundItem } from '../planner';
import type { ReplayRenderer } from './ReplayRenderer';
import { LEVELLED } from './culling';
import { underActors } from './drawOrder';
import { locVaries } from '../vars';
import { locSlotKey, mapLocModel, type BuiltScene, type MapAnimLoc } from './sceneMesh';

/** The loc as a placed object in scene units, or null when it can't be built or lies off the map. */
/** `frame`: the frame of its animation to pose it in (-1 for its resting model); `seq`: that animation, when not its own. */
export function dynamicLocObject(cache: ReplayCache, renderer: ReplayRenderer, l: DynamicLoc, frame = -1, seq?: number): THREE.Group | null {
  const built = renderer.builtScene;
  if (!built) return null;
  const { scene, bounds } = built;
  let locType;
  try {
    locType = cache.locTypes.load(l.id);
    if (locType.transforms) locType = locType.transform(cache.varManager, cache.locTypes, locVaries(locType, cache.recordedVars));
  } catch {
    return null;
  }
  if (!locType) return null;
  let sizeX = locType.sizeX;
  let sizeY = locType.sizeY;
  if (l.rotation === 1 || l.rotation === 3) [sizeX, sizeY] = [sizeY, sizeX];
  const [ox, oy] = locOrigin(l, sizeX, sizeY);
  const tileX = ox - bounds.baseX;
  const tileY = oy - bounds.baseY;
  if (tileX < 0 || tileY < 0 || tileX >= scene.sizeX || tileY >= scene.sizeY || l.plane >= scene.levels) return null;
  const hm = scene.tileHeights[l.plane];
  const cx = (v: number) => Math.min(v, scene.sizeX);
  const cy = (v: number) => Math.min(v, scene.sizeY);
  const startX = (sizeX >> 1) + tileX;
  const endX = ((sizeX + 1) >> 1) + tileX;
  const startY = (sizeY >> 1) + tileY;
  const endY = ((sizeY + 1) >> 1) + tileY;
  const height = (hm[cx(endX)][cy(endY)] + hm[cx(startX)][cy(endY)] + hm[cx(startX)][cy(startY)] + hm[cx(endX)][cy(startY)]) >> 2;
  const entityX = (tileX << 7) + (sizeX << 6);
  const entityZ = (tileY << 7) + (sizeY << 6);
  const contour: ContourGroundInfo = {
    type: locType.contourGroundType,
    param: locType.contourGroundParam,
    heightMap: hm,
    heightMapAbove: l.plane < scene.levels - 1 ? scene.tileHeights[l.plane + 1] : undefined,
    entityX,
    entityY: height,
    entityZ,
  };
  let model;
  try {
    const own = locType.seqId >= 0 ? locType.seqId : (locType.randomSeqIds?.[0] ?? -1);
    const anim = seq !== undefined && seq >= 0 ? seq : own;
    model = cache.locModels.getModelAnimated(locType, l.type, l.rotation, frame >= 0 ? anim : -1, frame, contour);
  } catch {
    // Its animation's frames not fetched: at rest.
    if (frame >= 0) return dynamicLocObject(cache, renderer, l, -1);
    return null;
  }
  if (!model) return null;
  const g = renderer.modelGroup(model, true);
  if (!g) return null;
  // On the floor it stands on, as actors stand (a bridge's floor included).
  const at = renderer.worldToScene((bounds.baseX << 7) + entityX, (bounds.baseY << 7) + entityZ, l.plane);
  g.position.copy(at);
  // Hidden with the level its tile is drawn from, as the map's own are (culling.ts, roofs.ts).
  g.userData.level = scene.getTileMinLevel(l.plane, tileX, tileY);
  // Its footprint (tiles, turned), for drawing scenery in the client's order (drawOrder.ts).
  g.userData.locSize = [sizeX, sizeY];
  return g;
}

/**
 * A recorded loc's south-west tile. The plugin records a loc where RuneLite says it is: for the
 * scenery shapes that take the loc's size (10 and 11), its middle tile, rounded down on an even
 * side (origin + (size - 1) / 2: a 3x3 one tile in, a 4x4 one tile in, a 2x2 on its origin; Vasa
 * Nistirio's 4x4 crystals, recorded one tile in, sit under the 4x4 hitbox the game puts on them,
 * and the players hitting one stand just south of it, not on it); every other shape stands on its tile.
 */
export function locOrigin(l: Pick<DynamicLoc, 'x' | 'y' | 'type'>, sizeX: number, sizeY: number): [number, number] {
  if (l.type !== 10 && l.type !== 11) return [l.x, l.y];
  return [l.x - ((sizeX - 1) >> 1), l.y - ((sizeY - 1) >> 1)];
}

/** The animation a loc plays on its own (fires flicker, debris falls), else -1; and whether it starts on a random frame. */
export function dynamicLocSeq(cache: ReplayCache, id: number): number {
  return dynamicLocAnim(cache, id).seq;
}

export function dynamicLocAnim(cache: ReplayCache, id: number): { seq: number; random: boolean } {
  try {
    let t = cache.locTypes.load(id);
    if (t.transforms) t = t.transform(cache.varManager, cache.locTypes) ?? t;
    let seq = t.seqId;
    if (seq < 0 && t.randomSeqIds?.length) seq = t.randomSeqIds[0];
    return { seq, random: t.seqRandomStart };
  } catch {
    return { seq: -1, random: false };
  }
}

/**
 * The frame a loc's animation shows `cycles` after it started, stepped as the client steps a loc's
 * (DynamicObject): each frame for its length, then back `frameStep` frames at the end (a seq whose
 * frameStep is its length starts over, 1 holds its last frame); a seq without one plays once and the
 * loc rests in its plain model after it (-1).
 */
export function locFrameAt(t: SeqTiming, cycles: number): number {
  const n = t.lengths.length;
  if (n === 0) return -1;
  let total = 0;
  for (const l of t.lengths) total += l;
  // The client starts the clock one cycle in (cycleStart = cycle - 1).
  let e = Math.max(0, Math.floor(cycles)) + 1;
  let from = 0;
  if (e > total) {
    if (t.frameStep < 1 || t.frameStep > n) return -1;
    from = n - t.frameStep;
    let loop = 0;
    for (let i = from; i < n; i++) loop += t.lengths[i];
    if (loop <= 0) return n - 1;
    e = ((e - total - 1) % loop) + 1;
  }
  let f = from;
  while (f < n - 1 && e > t.lengths[f]) e -= t.lengths[f++];
  return f;
}

/**
 * Whether a floor decoration (shape 22) that came mid-play has settled into its plain model:
 * one whose own animation is a single held frame (frameStep 1 or more), past that frame. Its held frame is
 * how it lands (Xarpus's acid as a gathered drop, an exhumed as a stub), and the real client shows it
 * spread out (the acid splat, the full exhumed) a tick later: the server moves it on, and recorders
 * up to now never kept floor decorations' animations (`la` holds scenery and walls only).
 */
export function groundLocSettled(type: number, t: SeqTiming, cycles: number): boolean {
  return type === 22 && t.lengths.length === 1 && t.frameStep >= 1 && cycles + 1 > t.lengths[0];
}

/**
 * Cycles into its animation a loc is at time `ms`: since it came (`since`, ms; not known: long ago),
 * plus, for a loc the client starts on a random frame, a fixed offset of its own (from `seed`), so
 * a field of them doesn't move in step.
 */
export function locCycles(t: SeqTiming, ms: number, since: number | undefined, random: boolean, seed: number): number {
  const c = since !== undefined && Number.isFinite(since) ? (ms - since) / CYCLE_MS : 100_000 + ms / CYCLE_MS;
  if (!random || t.frameStep === -1) return c;
  let total = 0;
  for (const l of t.lengths) total += l;
  return c + (total > 0 ? hash(seed) % total : 0);
}

function hash(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * The map's own animated locs (BuiltScene.animated), drawn moving: each posed in the frame its
 * animation is at, the posed models kept so a looping animation is built once.
 */
export class MapLocAnimator {
  readonly group = new THREE.Group();
  private readonly shown: { g: THREE.Group | null; key: string }[] = [];
  private readonly posed = new Map<string, THREE.Group | null>();

  constructor(
    private readonly cache: ReplayCache,
    private readonly renderer: ReplayRenderer,
    readonly built: BuiltScene,
    private readonly timing: (seq: number) => SeqTiming | undefined,
  ) {
    for (let i = 0; i < built.animated.length; i++) this.shown.push({ g: null, key: '' });
    // Its children hide with the level they are drawn from (culling.ts, roofs.ts).
    this.group.userData[LEVELLED] = true;
  }

  /**
   * `taken`: the slots (locSlotKey) a loc that came mid-play stands in now; the map's loc there is gone.
   * `gone`: the map locs recorded as gone (goneLocKey: slot and id); hidden only if it is that same loc.
   * A multiloc that follows a recorded var shows the variant the vars in force now pick (vars.ts).
   */
  update(ms: number, taken?: ReadonlySet<string>, gone?: ReadonlySet<string>): void {
    const { animated, bounds } = this.built;
    animated.forEach((a, i) => {
      const e = a.entity;
      let frame = GONE;
      const variant = a.varies ? variantOf(this.cache, e.id) : 0;
      if (!mapLocHidden(a, taken, gone) && variant !== -1) {
        const tm = e.seqId >= 0 ? this.timing(e.seqId) : undefined;
        const seed = (((bounds.baseX + e.tileX) & 0x3fff) << 16) | (((bounds.baseY + e.tileY) & 0x3fff) << 2) | e.level;
        frame = tm ? locFrameAt(tm, locCycles(tm, ms, undefined, e.seqRandomStart, seed)) : -1;
      }
      const key = frame === GONE ? 'gone' : `${variant}:${frame}`;
      const s = this.shown[i];
      if (s.key === key) return;
      if (s.g) {
        this.group.remove(s.g);
        if (this.posed.get(`${i},${s.key}`) !== s.g) disposeGroup(s.g);
      }
      s.key = key;
      s.g = frame === GONE ? null : this.pose(a, i, frame, key);
      if (s.g) this.group.add(s.g);
    });
  }

  private pose(a: MapAnimLoc, i: number, frame: number, key: string): THREE.Group | null {
    const k = `${i},${key}`;
    if (this.posed.has(k)) return this.posed.get(k) ?? null;
    let g: THREE.Group | null = null;
    const build = (f: number) => {
      const m = mapLocModel(this.cache, this.built.scene, a.entity, f);
      const out = m ? this.renderer.modelGroup(m.model, true) : null;
      if (out && m) {
        // A floor decoration under whoever stands on it, as the map's own (drawOrder.ts).
        if (a.floor) underActors(out, this.renderer.modelResources().mats);
        out.position.set(a.x / 128, -m.height / 128, -a.y / 128);
        out.userData.level = a.level;
        // Placed for good: its matrices are worked out once.
        out.traverse((o) => {
          o.updateMatrix();
          o.matrixAutoUpdate = false;
        });
      }
      return out;
    };
    try {
      g = build(frame);
    } catch {
      // Its animation's frames not fetched: at rest, as the map drew it before.
      try {
        g = frame >= 0 ? build(-1) : null;
      } catch {
        g = null;
      }
    }
    // Kept for when the loop comes round again, up to a bound (then built again each time).
    if (this.posed.size < MAX_POSED) this.posed.set(k, g);
    return g;
  }

  dispose(): void {
    const seen = new Set<THREE.Group>();
    for (const g of this.posed.values()) if (g) seen.add(g);
    for (const s of this.shown) if (s.g) seen.add(s.g);
    for (const g of seen) disposeGroup(g);
    this.group.removeFromParent();
    this.group.clear();
    this.posed.clear();
  }
}

function disposeGroup(g: THREE.Object3D): void {
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.geometry.dispose();
  });
}

/** MapLocAnimator: a map loc replaced by one that came mid-play, not drawn. */
const GONE = -3;

/** The type a multiloc turns into with the vars in force now (cache.varManager), or -1 for none. */
export function variantOf(cache: ReplayCache, id: number): number {
  try {
    const t = cache.locTypes.load(id);
    return t.transforms ? (t.transform(cache.varManager, cache.locTypes, locVaries(t, cache.recordedVars))?.id ?? -1) : id;
  } catch {
    return -1;
  }
}

/**
 * The slot (sceneMesh locSlotKey) a recorded loc takes: its south-west tile (locOrigin, by the size
 * its type gives it), plane and layer.
 */
export function dynamicLocSlot(cache: ReplayCache, l: DynamicLoc): string {
  let sx = 1;
  let sy = 1;
  try {
    const t = cache.locTypes.load(l.id);
    [sx, sy] = l.rotation === 1 || l.rotation === 3 ? [t.sizeY, t.sizeX] : [t.sizeX, t.sizeY];
  } catch {
    // Unknown: as a 1x1.
  }
  const [x, y] = locOrigin(l, sx, sy);
  return locSlotKey(l.plane, x, y, l.type);
}

/**
 * Every slot the replay's recorded locs take (dl) or leave (dr: the map's own gone since it loaded) at some
 * tick: what buildSceneGeometry keeps apart.
 */
export function replacedSlots(cache: ReplayCache, frames: readonly (readonly unknown[])[]): Set<string> {
  const seen = new Set<string>();
  const out = new Set<string>();
  for (const f of frames) {
    const ui = f[5] as { dl?: unknown; dr?: unknown } | null | undefined;
    if (!ui || typeof ui !== 'object') continue;
    for (const field of ['dl', 'dr'] as const) {
      if (!(field in ui)) continue;
      for (const l of parseDynamicLocs(ui[field])) {
        const k = dynamicLocKey(l);
        if (seen.has(k)) continue;
        seen.add(k);
        out.add(dynamicLocSlot(cache, l));
      }
    }
  }
  return out;
}

/** A map loc that went (dr), by slot and id: `${slot}#${id}`. Hidden only while that same loc is the map's there. */
export const goneLocKey = (slot: string, id: number) => `${slot}#${id}`;

/** Whether a map loc held apart is hidden now: a recorded loc stands in its slot, or it is recorded as gone (that same loc). */
export function mapLocHidden(a: Pick<MapAnimLoc, 'slot' | 'entity'>, taken?: ReadonlySet<string>, gone?: ReadonlySet<string>): boolean {
  if (!a.slot) return false;
  return !!taken?.has(a.slot) || !!gone?.has(goneLocKey(a.slot, a.entity.id));
}

/** Per tick, the map locs gone since the map loaded (dr, newer recorders), as goneLocKey keys; the same set while unchanged. */
export function goneLocsByTick(cache: ReplayCache, frames: readonly (readonly unknown[])[]): ReadonlySet<string>[] {
  const out: ReadonlySet<string>[] = [];
  let cur: ReadonlySet<string> = new Set();
  for (const f of frames) {
    const ui = f[5] as { dr?: unknown } | null | undefined;
    if (ui && typeof ui === 'object' && 'dr' in ui) cur = new Set(parseDynamicLocs(ui.dr).map((l) => goneLocKey(dynamicLocSlot(cache, l), l.id)));
    out.push(cur);
  }
  return out;
}

/** Posed models MapLocAnimator keeps (beyond it, poses are built again when they come round). */
const MAX_POSED = 6000;

/**
 * The items on each tile as the client shows them: up to three, all at the same spot on the tile,
 * raised by the tallest loc model standing on it (items lying on a table sit on its top). `items`
 * in the order they came; the newest three shown. As the client's ground item pile does it (the
 * 317-era client's addGroundItem: its height is the tallest object's model height on the tile).
 */
export function groundItemObjects(cache: ReplayCache, renderer: ReplayRenderer, items: readonly GroundItem[]): Map<string, THREE.Group> {
  const out = new Map<string, THREE.Group>();
  const built = renderer.builtScene;
  if (!built) return out;
  const tiles = new Map<string, GroundItem[]>();
  for (const it of items) {
    const k = `${it.x},${it.y},${it.plane}`;
    const l = tiles.get(k) ?? [];
    l.push(it);
    tiles.set(k, l);
  }
  for (const [k, list] of tiles) {
    const lift = tileObjectHeight(cache, built, list[0].x, list[0].y, list[0].plane);
    for (const it of list.slice(-3)) {
      let model;
      try {
        model = iconModel(cache, iconSpec(cache, it.id, it.qty));
      } catch {
        continue;
      }
      if (!model) continue;
      const g = renderer.modelGroup(model);
      if (!g) continue;
      const at = renderer.worldToScene((it.x << 7) + 64, (it.y << 7) + 64, it.plane);
      g.position.copy(at);
      g.position.y += lift / 128;
      // Hidden with the level its tile is drawn from, as the locs are (culling.ts LEVELLED, roofs.ts):
      // an item upstairs showed through the floor the roof hiding left.
      const tx = it.x - built.bounds.baseX;
      const ty = it.y - built.bounds.baseY;
      if (tx >= 0 && ty >= 0 && tx < built.scene.sizeX && ty < built.scene.sizeY) g.userData.level = built.scene.getTileMinLevel(it.plane, tx, ty);
      out.set(`${k},${it.id},${it.qty}`, g);
    }
  }
  return out;
}

/** The tallest model height (1/128 tile) of the locs standing on a world tile (none: 0). */
export function tileObjectHeight(cache: ReplayCache, built: BuiltScene, wx: number, wy: number, plane: number): number {
  const { scene, bounds } = built;
  const tx = wx - bounds.baseX;
  const ty = wy - bounds.baseY;
  if (tx < 0 || ty < 0 || tx >= scene.sizeX || ty >= scene.sizeY) return 0;
  // A bridge's deck: what stands on level 1 is held a level down, with the deck.
  const level = plane > 0 && (scene.tileRenderFlags[1][tx][ty] & 2) === 2 ? plane - 1 : plane;
  const tile = scene.tiles[Math.min(level, scene.levels - 1)]?.[tx]?.[ty];
  let top = 0;
  for (const loc of tile?.locs ?? []) {
    let m: Model | undefined;
    try {
      m = loc.entity instanceof Model ? loc.entity : loc.entity instanceof LocEntity ? mapLocModel(cache, scene, loc.entity, -1)?.model : undefined;
    } catch {
      m = undefined;
    }
    if (!m) continue;
    m.calculateBoundsCylinder();
    top = Math.max(top, m.height);
  }
  return top;
}

/** A recorded loc's identity (the same loc at the same spot, turned the same way). */
export const dynamicLocKey = (l: DynamicLoc) => `${l.id},${l.x},${l.y},${l.plane},${l.type},${l.rotation}`;
