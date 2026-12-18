/**
 * An object's clickbox as RuneLite draws it (Perspective.getClickbox), raster at game pixels: each drawn face's
 * screen bounds grown 5 px a side, their union, cut to the convex hull of the model's box on screen. Then
 * OverlayUtil-style drawing: the outline (Graphics2D.draw, 1 px, each edge on the pixels right of and below
 * it) and the fill over it. The mask and its picture are pure (typed arrays in, out); `drawClickbox` puts the
 * picture on a canvas.
 */
import * as THREE from 'three';

import type { Argb } from '../parse';

/** The model's faces grown this much a side (Perspective.calculate2DBounds). */
const GROW = 5;
/** The largest clickbox raster made (game pixels a side): past it, a model filling the view, it is cut. */
const MAX_SIDE = 2048;

export interface ClickboxMask {
  /** Its top-left (game pixels) and size; `inside` 1 per pixel of the clickbox, row by row. */
  x: number;
  y: number;
  w: number;
  h: number;
  inside: Uint8Array;
}

/** Whether (px, py) is inside a convex polygon (either winding), edges counted in. */
function inConvex(poly: readonly (readonly [number, number])[], px: number, py: number): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i];
    const [bx, by] = poly[(i + 1) % poly.length];
    const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    if (cross === 0) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/**
 * The clickbox of faces given as screen rectangles (x0, y0, x1, y1 each, game pixels, already grown), cut to
 * `hull` and the view (vw x vh); null when nothing of it is in view.
 */
export function clickboxMask(rects: ArrayLike<number>, hull: readonly (readonly [number, number])[], vw: number, vh: number): ClickboxMask | null {
  if (rects.length < 4 || hull.length < 3) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [hx, hy] of hull) {
    x0 = Math.min(x0, hx);
    y0 = Math.min(y0, hy);
    x1 = Math.max(x1, hx);
    y1 = Math.max(y1, hy);
  }
  x0 = Math.max(0, Math.floor(x0));
  y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(vw, Math.ceil(x1), x0 + MAX_SIDE);
  y1 = Math.min(vh, Math.ceil(y1), y0 + MAX_SIDE);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 0 || h <= 0) return null;
  // The rectangles' union by a difference grid: +1/-1 at their corners, summed over rows and columns.
  const W = w + 1;
  const d = new Int32Array(W * (h + 1));
  for (let i = 0; i + 3 < rects.length; i += 4) {
    const a = Math.max(x0, rects[i]) - x0;
    const b = Math.max(y0, rects[i + 1]) - y0;
    const c = Math.min(x1, rects[i + 2]) - x0;
    const e = Math.min(y1, rects[i + 3]) - y0;
    if (a >= c || b >= e) continue;
    d[b * W + a]++;
    d[b * W + c]--;
    d[e * W + a]--;
    d[e * W + c]++;
  }
  const inside = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let run = 0;
    for (let x = 0; x < w; x++) {
      run += d[y * W + x];
      d[y * W + x] = run + (y > 0 ? d[(y - 1) * W + x] : 0);
      // A pixel is filled when its centre is in the union and in the box's hull.
      if (d[y * W + x] > 0 && inConvex(hull, x0 + x + 0.5, y0 + y + 0.5)) inside[y * w + x] = 1;
    }
  }
  return { x: x0, y: y0, w, h, inside };
}

/**
 * The clickbox's picture (RGBA, one pixel more right and down than the mask for the outline's far edges): the
 * outline in `border`, then the fill over it in `fill`.
 */
export function clickboxPixels(m: ClickboxMask, border: Argb, fill: Argb): { w: number; h: number; rgba: Uint8ClampedArray<ArrayBuffer> } {
  const w = m.w + 1;
  const h = m.h + 1;
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < m.w && y < m.h ? m.inside[y * m.w + x] : 0);
  // A vertical edge on the line left of (x, y), a horizontal one on the line above it.
  const v = (x: number, y: number) => at(x - 1, y) !== at(x, y);
  const hz = (x: number, y: number) => at(x, y - 1) !== at(x, y);
  const rgba = new Uint8ClampedArray(w * h * 4);
  const ao = border >>> 24;
  const af = fill >>> 24;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const line = v(x, y) || v(x, y - 1) || hz(x, y) || hz(x - 1, y);
      const inner = at(x, y) === 1;
      if (!line && !inner) continue;
      const fa = inner ? af : 0;
      const oa = line ? ao : 0;
      // Fill over outline: alpha fa + oa (1 - fa), colour mixed by their shares.
      const a = fa + (oa * (255 - fa)) / 255;
      if (a <= 0) continue;
      const k = (y * w + x) * 4;
      const mix = (s: number) => (((fill >> s) & 0xff) * fa + ((border >> s) & 0xff) * ((oa * (255 - fa)) / 255)) / a;
      rgba[k] = mix(16);
      rgba[k + 1] = mix(8);
      rgba[k + 2] = mix(0);
      rgba[k + 3] = a;
    }
  return { w, h, rgba };
}

const v3 = new THREE.Vector3();

/**
 * A model's clickbox mask on screen: `verts` (three.js scene units, three a vertex) and its triangles, with
 * its box, through `cam` onto a layer w x h at `scale` layer pixels a game pixel. Null when off screen.
 */
export function modelClickbox(
  cam: THREE.Camera,
  w: number,
  h: number,
  scale: number,
  verts: Float32Array,
  faces: Uint32Array,
  box: readonly [number, number, number, number, number, number],
): ClickboxMask | null {
  const gw = Math.floor(w / scale);
  const gh = Math.floor(h / scale);
  const n = verts.length / 3;
  const sx = new Int32Array(n);
  const sy = new Int32Array(n);
  const ok = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    v3.set(verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]).project(cam);
    if (v3.z > 1 || v3.z < -1) continue;
    ok[i] = 1;
    sx[i] = Math.floor(((v3.x * 0.5 + 0.5) * w) / scale);
    sy[i] = Math.floor(((-v3.y * 0.5 + 0.5) * h) / scale);
  }
  const rects: number[] = [];
  for (let f = 0; f + 2 < faces.length; f += 3) {
    const a = faces[f];
    const b = faces[f + 1];
    const c = faces[f + 2];
    if (!ok[a] || !ok[b] || !ok[c]) continue;
    const minX = Math.min(sx[a], sx[b], sx[c]) - GROW;
    const maxX = Math.max(sx[a], sx[b], sx[c]) + GROW;
    const minY = Math.min(sy[a], sy[b], sy[c]) - GROW;
    const maxY = Math.max(sy[a], sy[b], sy[c]) + GROW;
    if (maxX < 0 || minX > gw || maxY < 0 || minY > gh) continue;
    rects.push(minX, minY, maxX, maxY);
  }
  if (!rects.length) return null;
  // The box's corners on screen, their convex hull (Jarvis in the client; any hull of the points is the same).
  const pts: [number, number][] = [];
  for (const bx of [box[0], box[3]])
    for (const by of [box[1], box[4]])
      for (const bz of [box[2], box[5]]) {
        v3.set(bx, by, bz).project(cam);
        if (v3.z > 1 || v3.z < -1) return null;
        pts.push([Math.floor(((v3.x * 0.5 + 0.5) * w) / scale), Math.floor(((-v3.y * 0.5 + 0.5) * h) / scale)]);
      }
  return clickboxMask(rects, hullOf(pts), gw, gh);
}

/** Andrew's monotone chain: the convex hull of points. */
export function hullOf(pts: readonly [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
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

let scratch: HTMLCanvasElement | OffscreenCanvas | null = null;

/** The clickbox drawn on a layer at `scale` layer pixels a game pixel: outline in `border`, fill in `fill`. */
export function drawClickbox(c: CanvasRenderingContext2D, m: ClickboxMask, border: Argb, fill: Argb, scale: number): void {
  const px = clickboxPixels(m, border, fill);
  scratch ??= typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(px.w, px.h) : typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!scratch) return;
  if (scratch.width < px.w) scratch.width = px.w;
  if (scratch.height < px.h) scratch.height = px.h;
  const sc = scratch.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!sc) return;
  sc.clearRect(0, 0, px.w, px.h);
  sc.putImageData(new ImageData(px.rgba, px.w, px.h), 0, 0);
  c.save();
  c.imageSmoothingEnabled = false;
  c.drawImage(scratch, 0, 0, px.w, px.h, m.x * scale, m.y * scale, px.w * scale, px.h * scale);
  c.restore();
}
