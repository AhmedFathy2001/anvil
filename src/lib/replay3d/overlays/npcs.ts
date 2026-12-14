/**
 * NPC Indicators as RuneLite draws them (core plugin npchighlight and the client's NpcOverlay, both
 * BSD-2-Clause, see THIRD_PARTY_NOTICES.md): which NPCs it skips (not interactable, dying, pets), the
 * model's convex hull and its outline (ModelOutlineRenderer: the pixels within the outline width of
 * the model's silhouette, faded over the feather), both from the model as posed on this frame with
 * its spot animations, as the client's NPC model carries them.
 */
import * as THREE from 'three';

/** NPCs that reach 0 hitpoints and are not dying (NpcUtil.isDying's "return false" ids). */
const NEVER_DYING = new Set([
  412, 421, 422, 458, 459, 460, 461, 462, 463, 476, 537, 682, 911, 963, 1024, 1072, 1073, 1134, 1475, 1543, 1605, 1606, 1607, 1608, 3313, 3509, 3897, 3898, 3899, 3996, 3997, 3998, 4484, 4863,
  5353, 5354, 6333, 6334, 6335, 6337, 6338, 6346, 6394, 6395, 6396, 6398, 6399, 6477, 6594, 6600, 6601, 6611, 7234, 7392, 7407, 7797, 7884, 7888, 8194, 10955, 10956, 11993, 12076, 12823,
]);
/** Death forms: always dying. */
const ALWAYS_DYING = new Set([413, 7408, 7885, 7889, 8341, 8613, 8622, 9424, 9433, 10401, 10769, 10773]);
/** Zalcano (weak) and Amoxliatl: dying at 0 hitpoints whatever their menu. */
const DYING_AT_ZERO = new Set([9050, 13685]);
/** NPC param: never hidden as dead. */
export const PARAM_DEATH_HIDER_EXCLUDE = 1799;

/** What the painter knows of an NPC type. */
export interface NpcInfo {
  name: string;
  size: number;
  follower: boolean;
  interactable: boolean;
  /** Has an "Attack" option. */
  attack: boolean;
  /** Param 1799 set (never counted as dead). */
  deathExclude: boolean;
  /** Hitpoints (stat 3 in the cache), null when unset. */
  hitpoints: number | null;
  /** Param 510, the long name the HP hud and Opponent Information show, when set. */
  hpName: string | null;
  combatLevel: number;
}

/** NpcUtil.isDying, with the client's "dead" as health ratio 0 while a bar shows. */
export function isDying(npcId: number, info: Pick<NpcInfo, 'attack' | 'deathExclude'>, hpRatio: number, hpScale: number): boolean {
  if (NEVER_DYING.has(npcId)) return false;
  if (ALWAYS_DYING.has(npcId)) return true;
  const dead = hpScale > 0 && hpRatio === 0;
  if (DYING_AT_ZERO.has(npcId)) return dead;
  return info.attack && dead && !info.deathExclude;
}

const wp = new THREE.Vector3();
const MAX_POINTS = 60_000;
/** ModelOutlineRenderer.MAX_OUTLINE_WIDTH. */
export const MAX_OUTLINE_WIDTH = 50;
/** The largest area one outline is worked out over (game pixels): bigger than any view. */
export const MAX_OUTLINE_PIXELS = 1_000_000;
/** Outlines and hulls worked out per frame at most (each projects a model). */
export const MAX_MODEL_SHAPES = 48;

/**
 * The posed model's triangles on screen (CSS pixels), three [x, y] pairs a triangle; corners behind the
 * camera drop their triangle. Every mesh under `obj` (the NPC and its spot animations), posed first.
 */
export function projectedTriangles(cam: THREE.Camera, obj: THREE.Object3D, w: number, h: number): Float32Array {
  obj.traverse((o) => (o.userData.flushPose as (() => void) | undefined)?.());
  obj.updateWorldMatrix(true, true);
  const out: number[] = [];
  obj.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.visible || out.length > MAX_POINTS * 2) return;
    const pos = o.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) return;
    const index = o.geometry.getIndex();
    const n = index ? index.count : pos.count;
    const tri: number[] = [];
    for (let i = 0; i + 2 < n; i += 3) {
      tri.length = 0;
      for (let k = 0; k < 3; k++) {
        wp.fromBufferAttribute(pos, index ? index.getX(i + k) : i + k).applyMatrix4(o.matrixWorld).project(cam);
        if (wp.z > 1 || wp.z < -1) break;
        tri.push((wp.x * 0.5 + 0.5) * w, (-wp.y * 0.5 + 0.5) * h);
      }
      if (tri.length === 6) out.push(...tri);
    }
  });
  return Float32Array.from(out);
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

/** The hull of projected triangles' corners (the client's Model.getConvexHull: every vertex as posed). */
export function trianglesHull(tris: Float32Array): [number, number][] | null {
  if (tris.length < 6) return null;
  const pts: [number, number][] = [];
  for (let i = 0; i < tris.length; i += 2) pts.push([tris[i], tris[i + 1]]);
  const hull = convexHull(pts);
  return hull.length >= 3 ? hull : null;
}


/**
 * The outline as an RGBA image: `mask` is the silhouette (1 = model pixel) on a mw×mh grid; each other
 * pixel within `width` of it takes the colour at the alpha of its nearest model pixel's offset.
 */
export function outlinePixels(mask: Uint8Array, mw: number, mh: number, width: number, feather: number, argb: number): Uint8ClampedArray<ArrayBuffer> {
  width = Math.max(0, Math.min(MAX_OUTLINE_WIDTH, Math.trunc(width)));
  const faded = (Math.max(0, Math.min(4, feather)) / 4) * (width - 0.5);
  // Each pixel's distance to the model (an exact Euclidean distance transform, linear in the pixels):
  // the nearest model pixel is the one the outline's offsets would reach it from first.
  const d2 = squaredDistances(mask, mw, mh);
  const out = new Uint8ClampedArray(new ArrayBuffer(mw * mh * 4));
  const a0 = argb >>> 24;
  const w2 = width * width;
  for (let k = 0; k < mw * mh; k++) {
    if (mask[k] || d2[k] > w2) continue;
    const d = Math.sqrt(d2[k]);
    const outer = width - d + 0.5;
    out[k * 4] = (argb >> 16) & 0xff;
    out[k * 4 + 1] = (argb >> 8) & 0xff;
    out[k * 4 + 2] = argb & 0xff;
    out[k * 4 + 3] = Math.round(a0 * (outer < faded ? outer / faded : 1));
  }
  return out;
}

/** Squared distance from each pixel to the nearest set one (Felzenszwalb and Huttenlocher's two passes); Infinity with none. */
function squaredDistances(mask: Uint8Array, mw: number, mh: number): Float64Array {
  const f = new Float64Array(mw * mh);
  for (let k = 0; k < f.length; k++) f[k] = mask[k] ? 0 : Infinity;
  const n = Math.max(mw, mh);
  const line = new Float64Array(n);
  const res = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const pass = (len: number) => {
    let k = 0;
    let first = -1;
    for (let q = 0; q < len; q++) if (line[q] < Infinity) { first = q; break; }
    if (first < 0) {
      res.fill(Infinity, 0, len);
      return;
    }
    v[0] = first;
    z[0] = -Infinity;
    z[1] = Infinity;
    for (let q = first + 1; q < len; q++) {
      if (line[q] === Infinity) continue;
      let sx = 0;
      for (;;) {
        const p = v[k];
        sx = (line[q] + q * q - (line[p] + p * p)) / (2 * q - 2 * p);
        if (sx <= z[k] && k > 0) k--;
        else break;
      }
      if (sx <= z[k]) {
        v[k] = q;
        z[k + 1] = Infinity;
        continue;
      }
      k++;
      v[k] = q;
      z[k] = sx;
      z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      const p = v[k];
      res[q] = (q - p) * (q - p) + line[p];
    }
  };
  for (let x = 0; x < mw; x++) {
    for (let y = 0; y < mh; y++) line[y] = f[y * mw + x];
    pass(mh);
    for (let y = 0; y < mh; y++) f[y * mw + x] = res[y];
  }
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) line[x] = f[y * mw + x];
    pass(mw);
    for (let x = 0; x < mw; x++) f[y * mw + x] = res[x];
  }
  return f;
}

/**
 * The model's silhouette on the grid of game pixels (`s` CSS pixels each, the grid's corner at game pixel
 * gx, gy; mw x mh of them): 1 where a pixel's centre lies in any triangle, as the client's rasteriser
 * fills a model. Worked out here, not filled on a canvas and read back: that path of thousands of
 * triangles and the read back (getImageData) cost a slow machine most of its frame, every frame an NPC
 * is outlined (NPC Indicators, Interact Highlight).
 */
export function silhouetteMask(tris: Float32Array, s: number, gx: number, gy: number, mw: number, mh: number): Uint8Array {
  const mask = new Uint8Array(mw * mh);
  for (let i = 0; i + 5 < tris.length; i += 6) {
    let ax = tris[i] / s - gx;
    let ay = tris[i + 1] / s - gy;
    let bx = tris[i + 2] / s - gx;
    let by = tris[i + 3] / s - gy;
    const cx = tris[i + 4] / s - gx;
    const cy = tris[i + 5] / s - gy;
    let area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (!(area !== 0)) continue;
    // One winding for all (swap a and b): the inside is where every edge function is >= 0.
    if (area < 0) {
      [ax, bx] = [bx, ax];
      [ay, by] = [by, ay];
      area = -area;
    }
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const x1 = Math.min(mw - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const y1 = Math.min(mh - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        if ((bx - ax) * (py - ay) - (by - ay) * (px - ax) < 0) continue;
        if ((cx - bx) * (py - by) - (cy - by) * (px - bx) < 0) continue;
        if ((ax - cx) * (py - cy) - (ay - cy) * (px - cx) < 0) continue;
        mask[y * mw + x] = 1;
      }
    }
  }
  return mask;
}

type Canvas2D = HTMLCanvasElement | OffscreenCanvas;
let scratch: Canvas2D | null = null;
function canvas(w: number, h: number): Canvas2D | null {
  if (typeof OffscreenCanvas !== 'undefined') scratch ??= new OffscreenCanvas(w, h);
  else if (typeof document !== 'undefined') scratch ??= document.createElement('canvas');
  if (!scratch) return null;
  if (scratch.width < w) scratch.width = w;
  if (scratch.height < h) scratch.height = h;
  return scratch;
}

/**
 * Draws the model's outline as ModelOutlineRenderer does, at the game's pixel size: the silhouette is
 * filled on a grid of game pixels (`s` CSS pixels each), the outline worked out there, and laid over
 * the frame unsmoothed. `width` in game pixels (a whole number, as the client takes it).
 */
export function drawOutline(c: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, tris: Float32Array, s: number, width: number, feather: number, argb: number): void {
  width = Math.min(MAX_OUTLINE_WIDTH, Math.trunc(width));
  if (width <= 0 || !(argb >>> 24) || tris.length < 6) return;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < tris.length; i += 2) {
    x0 = Math.min(x0, tris[i]);
    x1 = Math.max(x1, tris[i]);
    y0 = Math.min(y0, tris[i + 1]);
    y1 = Math.max(y1, tris[i + 1]);
  }
  const gx = Math.floor(x0 / s) - width - 1;
  const gy = Math.floor(y0 / s) - width - 1;
  const mw = Math.ceil(x1 / s) - gx + width + 2;
  const mh = Math.ceil(y1 / s) - gy + width + 2;
  if (mw <= 0 || mh <= 0 || mw * mh > MAX_OUTLINE_PIXELS) return;
  const mask = silhouetteMask(tris, s, gx, gy, mw, mh);
  const cv = canvas(mw, mh);
  const g = cv?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!cv || !g) return;
  g.setTransform(1, 0, 0, 1, 0, 0);
  const px = outlinePixels(mask, mw, mh, width, feather, argb);
  g.clearRect(0, 0, mw, mh);
  g.putImageData(new ImageData(px, mw, mh), 0, 0);
  c.save();
  c.imageSmoothingEnabled = false;
  c.drawImage(cv, 0, 0, mw, mh, gx * s, gy * s, mw * s, mh * s);
  c.restore();
}
