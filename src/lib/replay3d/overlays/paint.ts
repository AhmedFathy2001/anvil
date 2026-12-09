/**
 * Draws RuneLite's core plugin overlays (ground markers, NPC indicators, tile indicators, object
 * markers) over a replay frame the way the plugins draw them over the game: tile outlines on the
 * ground through the camera, the NPC's convex hull, names above heads. Drawn on the playback's 2D
 * layer, under the health bars and hitsplats, so the live view and an export draw the same.
 */
import * as THREE from 'three';

import { css, npcHighlight, type Argb, type PluginTick, type TileStyle } from './parse';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** An actor as the playback has it now. */
export interface OverlayActor {
  key: string;
  npcId: number;
  /** Where it is drawn (world, 1/128 tile, its centre). */
  x: number;
  y: number;
  plane: number;
  /** Its true (server) tile, south-west corner, when recorded. */
  trueTile: [number, number] | null;
  hpRatio: number;
  hpScale: number;
  /** The posed model (asked for only when needed: it poses the frame): its height in tiles, the meshes to take a hull from; null when not drawn. */
  model: () => { height: number; object: THREE.Object3D; feet: THREE.Vector3 } | null;
}

export interface OverlayWorld {
  worldToScene(x: number, y: number, plane: number): THREE.Vector3;
  inBounds(x: number, y: number): boolean;
  npc(id: number): { name: string; size: number; follower: boolean } | null;
  loc(id: number): { sizeX: number; sizeY: number } | null;
}

const TILE = 128;
const v = new THREE.Vector3();

function project(cam: THREE.Camera, p: THREE.Vector3, w: number, h: number): [number, number] | null {
  v.copy(p).project(cam);
  if (v.z > 1 || v.z < -1) return null;
  return [(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h];
}

/** The corners of a box of tiles on the ground (world 1/128 tile), on screen; null if any is off the map or behind. */
function areaPoly(world: OverlayWorld, cam: THREE.Camera, w: number, h: number, x0: number, y0: number, x1: number, y1: number, plane: number): [number, number][] | null {
  const out: [number, number][] = [];
  for (const [x, y] of [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ]) {
    // The far edges sit on the next tile's corner: take its height from just inside.
    const cx = Math.min(x, x1 - 1);
    const cy = Math.min(y, y1 - 1);
    if (!world.inBounds(cx, cy)) return null;
    const p = world.worldToScene(cx, cy, plane);
    p.x = (x - cx) / TILE + p.x;
    p.z = -(y - cy) / TILE + p.z;
    const s = project(cam, p, w, h);
    if (!s) return null;
    out.push(s);
  }
  return out;
}

function strokePoly(c: Ctx2D, poly: readonly [number, number][], border: Argb, fill: Argb | null, width: number): void {
  if (poly.length < 2) return;
  c.beginPath();
  c.moveTo(poly[0][0], poly[0][1]);
  for (let i = 1; i < poly.length; i++) c.lineTo(poly[i][0], poly[i][1]);
  c.closePath();
  if (fill != null && fill >>> 24) {
    c.fillStyle = css(fill);
    c.fill();
  }
  if (width > 0 && border >>> 24) {
    c.lineWidth = width;
    c.strokeStyle = css(border);
    c.stroke();
  }
}

/** Text the way RuneLite's overlays write it: the colour over a black shadow one pixel down-right. */
function label(c: Ctx2D, s: string, x: number, y: number, colour: Argb, scale: number): void {
  const px = Math.max(9, Math.round(12 * scale));
  c.font = `bold ${px}px Arial, Helvetica, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const d = Math.max(1, Math.round(scale));
  c.fillStyle = '#000';
  c.fillText(s, x + d, y + d);
  c.fillStyle = css(colour, 255);
  c.fillText(s, x, y);
}

/** Andrew's monotone chain: the convex hull of points, counter-clockwise. */
export function convexHull(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts.slice();
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: [number, number][] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

const MAX_HULL_POINTS = 4000;
const wp = new THREE.Vector3();

/** The model's outline on screen, as the client's convex hull of its projected vertices. */
function modelHull(cam: THREE.Camera, obj: THREE.Object3D, w: number, h: number): [number, number][] | null {
  const pts: [number, number][] = [];
  obj.updateWorldMatrix(true, true);
  obj.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.visible) return;
    const pos = o.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) return;
    const step = Math.max(1, Math.ceil(pos.count / MAX_HULL_POINTS));
    for (let i = 0; i < pos.count; i += step) {
      wp.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      const s = project(cam, wp, w, h);
      if (s) pts.push(s);
    }
  });
  return pts.length >= 3 ? convexHull(pts) : null;
}

function tileStyle(c: Ctx2D, world: OverlayWorld, cam: THREE.Camera, w: number, h: number, t: [number, number] | null, plane: number, st: TileStyle | null, scale: number): void {
  if (!t || !st) return;
  const poly = areaPoly(world, cam, w, h, t[0] * TILE, t[1] * TILE, (t[0] + 1) * TILE, (t[1] + 1) * TILE, plane);
  if (poly) strokePoly(c, poly, st.colour, st.fill, st.border * scale);
}

/**
 * Everything the plugins showed on this tick, through `cam` onto a w×h area. `scale` is the game's
 * pixel size here (line widths and text follow it), `plane` the level the player is on, `me` the
 * player's true tile.
 */
export function paintPluginOverlays(c: Ctx2D, cam: THREE.Camera, w: number, h: number, scale: number, tick: PluginTick, plane: number, actors: readonly OverlayActor[], world: OverlayWorld): void {
  const { settings: st } = tick;
  c.save();
  c.lineJoin = 'miter';
  const texts: (() => void)[] = [];
  // Object markers: the tiles the object stands on (its model's hull isn't separable from the map's).
  if (st.objects) {
    const o = st.objects;
    for (const m of st.objects.marks) {
      if (m.plane !== plane) continue;
      const size = world.loc(m.id);
      const sx = Math.max(1, Math.min(5, size?.sizeX ?? 1));
      const sy = Math.max(1, Math.min(5, size?.sizeY ?? 1));
      const poly = areaPoly(world, cam, w, h, m.x * TILE, m.y * TILE, (m.x + sx) * TILE, (m.y + sy) * TILE, plane);
      if (!poly) continue;
      const border = m.border ?? o.colour;
      const flags = m.flags || o.flags;
      const fill = m.fill ?? ((flags & 1) !== 0 ? 0x32000000 : ((Math.floor((border >>> 24) / 12) << 24) | (border & 0xffffff)) >>> 0);
      strokePoly(c, poly, border, fill, o.border * scale);
    }
  }
  // Ground markers: each marked tile, its fill black at the set opacity, its label in its colour.
  if (st.ground) {
    const g = st.ground;
    for (const m of g.marks) {
      if (m.plane !== plane) continue;
      const poly = areaPoly(world, cam, w, h, m.x * TILE, m.y * TILE, (m.x + 1) * TILE, (m.y + 1) * TILE, plane);
      if (!poly) continue;
      strokePoly(c, poly, m.colour, (g.fillAlpha << 24) >>> 0, g.border * scale);
      if (m.label) {
        const at = project(cam, world.worldToScene(m.x * TILE + 64, m.y * TILE + 64, plane), w, h);
        const text = m.label;
        if (at) texts.push(() => label(c, text, at[0], at[1], m.colour, scale));
      }
    }
  }
  // Tile indicators: under the mouse, where we walk to, where we truly stand.
  if (st.tiles) {
    const me = actors.find((a) => a.key === 'me');
    tileStyle(c, world, cam, w, h, tick.hovered, plane, st.tiles.hovered, scale);
    tileStyle(c, world, cam, w, h, tick.destination, plane, st.tiles.destination, scale);
    tileStyle(c, world, cam, w, h, me?.trueTile ?? null, plane, st.tiles.current, scale);
  }
  // NPC indicators.
  if (st.npcs && st.npcs.patterns.length) {
    const n = st.npcs;
    for (const a of actors) {
      if (a.npcId < 0 || a.plane !== plane) continue;
      const type = world.npc(a.npcId);
      const hl = type && npcHighlight(n, a.npcId, type.name);
      if (!hl || !type) continue;
      if (n.ignorePets && type.follower) continue;
      if (n.ignoreDead && a.hpScale > 0 && a.hpRatio === 0) continue;
      const size = Math.max(1, Math.min(5, type.size));
      const half = (size * TILE) / 2;
      const width = n.border * scale;
      const s = hl.styles;
      if (s.has('tile')) {
        const p = areaPoly(world, cam, w, h, a.x - half, a.y - half, a.x + half, a.y + half, plane);
        if (p) strokePoly(c, p, hl.colour, n.fill, width);
      }
      if (s.has('swtile')) {
        // The south-west tile of the area it covers.
        const x0 = a.x - half;
        const y0 = a.y - half;
        const p = areaPoly(world, cam, w, h, x0, y0, x0 + TILE, y0 + TILE, plane);
        if (p) strokePoly(c, p, hl.colour, n.fill, width);
      }
      if (a.trueTile && (s.has('truetile') || s.has('swtruetile'))) {
        const [tx, ty] = a.trueTile;
        if (s.has('truetile')) {
          const p = areaPoly(world, cam, w, h, tx * TILE, ty * TILE, (tx + size) * TILE, (ty + size) * TILE, plane);
          if (p) strokePoly(c, p, hl.colour, n.fill, width);
        }
        if (s.has('swtruetile')) {
          const p = areaPoly(world, cam, w, h, tx * TILE, ty * TILE, (tx + 1) * TILE, (ty + 1) * TILE, plane);
          if (p) strokePoly(c, p, hl.colour, n.fill, width);
        }
      }
      const model = a.model();
      if (model && (s.has('hull') || s.has('outline'))) {
        const hull = modelHull(cam, model.object, w, h);
        // An outline is the model's silhouette; its hull, unfilled, is the nearest a 2D layer comes.
        if (hull) strokePoly(c, hull, hl.colour, s.has('hull') ? n.fill : null, width);
      }
      if (n.names && model) {
        const p = model.feet.clone();
        p.y += model.height + 40 / TILE;
        const at = project(cam, p, w, h);
        const name = type.name.replace(/<[^>]*>/g, '');
        if (at) texts.push(() => label(c, name, at[0], at[1], hl.colour, scale));
      }
    }
  }
  for (const t of texts) t();
  c.restore();
}
