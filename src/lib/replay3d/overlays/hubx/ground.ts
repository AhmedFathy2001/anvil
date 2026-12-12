/**
 * Drawing on the ground for the hubx modules: paint.ts's projection, tile polygons, polygon strokes
 * and RuneLite text, again here because a hubx module can't import paint.ts (paint -> health ->
 * hud -> catalog -> hubx/registry is a cycle that breaks the registry's load).
 */
import * as THREE from 'three';

import { css, type Argb } from '../parse';
import type { OverlayWorld } from '../paint';

const TILE = 128;
const v = new THREE.Vector3();

/** A scene point on screen (w x h); null when behind the camera. */
export function project(cam: THREE.Camera, p: THREE.Vector3, w: number, h: number): [number, number] | null {
  v.copy(p).project(cam);
  if (v.z > 1 || v.z < -1) return null;
  return [(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h];
}

/** A point on the ground (world 1/128 tile), `up` local units above it, on screen; null off the map or behind. */
export function groundPoint(world: Pick<OverlayWorld, 'worldToScene' | 'inBounds'>, cam: THREE.Camera, w: number, h: number, x: number, y: number, plane: number, up = 0): [number, number] | null {
  if (!world.inBounds(x, y)) return null;
  const p = world.worldToScene(x, y, plane);
  p.y += up / TILE;
  return project(cam, p, w, h);
}

/** paint.areaPoly: a box of tiles' corners (south-west, south-east, north-east, north-west) on screen. */
export function areaPoly(world: Pick<OverlayWorld, 'worldToScene' | 'inBounds'>, cam: THREE.Camera, w: number, h: number, x0: number, y0: number, x1: number, y1: number, plane: number): [number, number][] | null {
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

/** OverlayUtil.renderPolygon: the border, then the fill over it. */
export function strokePoly(c: CanvasRenderingContext2D, poly: readonly [number, number][], border: Argb, fill: Argb | null, width: number): void {
  if (poly.length < 2) return;
  c.beginPath();
  c.moveTo(poly[0][0], poly[0][1]);
  for (let i = 1; i < poly.length; i++) c.lineTo(poly[i][0], poly[i][1]);
  c.closePath();
  if (width > 0 && border >>> 24) {
    c.lineWidth = width;
    c.strokeStyle = css(border);
    c.stroke();
  }
  if (fill != null && fill >>> 24) {
    c.fillStyle = css(fill);
    c.fill();
  }
}

/** A filled polygon. */
export function fillPoly(c: CanvasRenderingContext2D, pts: readonly [number, number][], colour: Argb): void {
  if (pts.length < 3) return;
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.closePath();
  c.fillStyle = css(colour);
  c.fill();
}

/** Andrew's monotone chain: the convex hull of points, anticlockwise. */
export function convexHull(pts: readonly [number, number][]): [number, number][] {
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

/**
 * OverlayUtil.renderTextLocation at a getCanvasTextLocation point: the text's left at x - width / 2,
 * its baseline at y, a black shadow one pixel down-right, the colour opaque; in a game font.
 */
export function textAt(c: CanvasRenderingContext2D, world: Pick<OverlayWorld, 'text'>, s: string, x: number, y: number, colour: Argb, scale: number, font: number): void {
  // The game font's line comes with the black shadow already drawn.
  const t = world.text?.(font, s, colour & 0xffffff);
  if (t) {
    const left = Math.round(x - Math.trunc(t.width / 2) * scale);
    const top = Math.round(y - t.ascent * scale);
    c.save();
    c.imageSmoothingEnabled = false;
    c.drawImage(t.img, left, top, t.img.width * scale, t.img.height * scale);
    c.restore();
    return;
  }
  c.save();
  c.font = `${Math.max(9, Math.round((font === 494 ? 11 : 13) * scale))}px Arial, Helvetica, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.fillStyle = '#000';
  c.fillText(s, x + scale, y + scale);
  c.fillStyle = css((colour | 0xff000000) >>> 0);
  c.fillText(s, x, y);
  c.restore();
}
