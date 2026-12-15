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
  let out = projScratch;
  let n = 0;
  const v = cam.matrixWorldInverse.elements;
  const p = cam.projectionMatrix.elements;
  obj.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.visible || n > MAX_POINTS * 2) return;
    const pos = o.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) return;
    const index = o.geometry.getIndex();
    const count = index ? index.count : pos.count;
    const m = o.matrixWorld.elements;
    if (out.length < n + count * 2) {
      const more = new Float32Array(Math.max(out.length * 2, n + count * 2));
      more.set(out.subarray(0, n));
      out = projScratch = more;
    }
    for (let i = 0; i + 2 < count; i += 3) {
      let k = 0;
      for (; k < 3; k++) {
        const at = index ? index.getX(i + k) : i + k;
        // Vector3.applyMatrix4 (world, then view, then projection: Vector3.project) step for step, so the
        // corners land on exactly the same numbers as before, without a call per step.
        let x = pos.getX(at);
        let y = pos.getY(at);
        let z = pos.getZ(at);
        let iw = 1 / (m[3] * x + m[7] * y + m[11] * z + m[15]);
        let x1 = (m[0] * x + m[4] * y + m[8] * z + m[12]) * iw;
        let y1 = (m[1] * x + m[5] * y + m[9] * z + m[13]) * iw;
        let z1 = (m[2] * x + m[6] * y + m[10] * z + m[14]) * iw;
        x = x1;
        y = y1;
        z = z1;
        iw = 1 / (v[3] * x + v[7] * y + v[11] * z + v[15]);
        x1 = (v[0] * x + v[4] * y + v[8] * z + v[12]) * iw;
        y1 = (v[1] * x + v[5] * y + v[9] * z + v[13]) * iw;
        z1 = (v[2] * x + v[6] * y + v[10] * z + v[14]) * iw;
        x = x1;
        y = y1;
        z = z1;
        iw = 1 / (p[3] * x + p[7] * y + p[11] * z + p[15]);
        x1 = (p[0] * x + p[4] * y + p[8] * z + p[12]) * iw;
        y1 = (p[1] * x + p[5] * y + p[9] * z + p[13]) * iw;
        z1 = (p[2] * x + p[6] * y + p[10] * z + p[14]) * iw;
        if (z1 > 1 || z1 < -1) break;
        out[n + k * 2] = (x1 * 0.5 + 0.5) * w;
        out[n + k * 2 + 1] = (-y1 * 0.5 + 0.5) * h;
      }
      if (k === 3) n += 6;
    }
  });
  return out.slice(0, n);
}

/** projectedTriangles' working buffer (grown as needed, never shrunk; the result is a copy). */
let projScratch = new Float32Array(0);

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
  // Each pixel's distance to the model (an exact Euclidean distance transform, within the width):
  // the nearest model pixel is the one the outline's offsets would reach it from first.
  // Narrow outlines (all real ones) look only `width` columns either side; past that the two-pass
  // transform's linear time is the cheaper.
  const d2 = width <= WINDOW_WIDTH_MAX ? squaredDistancesWithin(mask, mw, mh, width) : squaredDistances(mask, mw, mh);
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
export function squaredDistances(mask: Uint8Array, mw: number, mh: number): Float64Array {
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
 * Squared distance from each pixel to the nearest set one, for the pixels within `width` of one (the
 * rest Infinity): the exact Euclidean distance transform cut off at the outline's width. First each
 * pixel's distance along its column to the nearest set pixel (two sweeps, cut off past `width`), then
 * along each row the least dx² + dy² over the `width` columns either side. Exact: the nearest set pixel
 * within `width` lies within `width` columns, and is the nearest set one of its own column.
 */
export function squaredDistancesWithin(mask: Uint8Array, mw: number, mh: number, width: number): Float64Array {
  const far = width + 1;
  if (colScratch.length < mw * mh) colScratch = new Int32Array(mw * mh);
  const col = colScratch;
  for (let x = 0; x < mw; x++) {
    let d = far;
    for (let y = 0, k = x; y < mh; y++, k += mw) {
      d = mask[k] ? 0 : d < far ? d + 1 : far;
      col[k] = d;
    }
    d = far;
    for (let y = mh - 1, k = (mh - 1) * mw + x; y >= 0; y--, k -= mw) {
      d = mask[k] ? 0 : d < far ? d + 1 : far;
      if (d < col[k]) col[k] = d;
    }
  }
  const f = new Float64Array(mw * mh);
  const w2 = width * width;
  for (let y = 0; y < mh; y++) {
    const row = y * mw;
    for (let x = 0; x < mw; x++) {
      const k = row + x;
      if (mask[k]) continue;
      let best = Infinity;
      const a = Math.max(0, x - width);
      const b = Math.min(mw - 1, x + width);
      for (let xx = a; xx <= b; xx++) {
        const dy = col[row + xx];
        if (dy === far) continue;
        const dx = xx - x;
        const d2 = dx * dx + dy * dy;
        if (d2 < best) best = d2;
      }
      f[k] = best <= w2 ? best : Infinity;
    }
  }
  return f;
}

/** Widest outline squaredDistancesWithin works out (its row step looks 2 * width + 1 columns a pixel). */
const WINDOW_WIDTH_MAX = 12;

/** squaredDistancesWithin's column distances (grown as needed). */
let colScratch = new Int32Array(0);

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
      // Each edge's test is monotone along the row (every step of it rounds monotonically), so the
      // pixels that pass all three are one run: its ends are found with the same test, then filled.
      runLo = x0;
      runHi = x1;
      clipRun(ax, ay, bx, by, py);
      if (runLo <= runHi) clipRun(bx, by, cx, cy, py);
      if (runLo <= runHi) clipRun(cx, cy, ax, ay, py);
      if (runLo <= runHi) mask.fill(1, y * mw + runLo, y * mw + runHi + 1);
    }
  }
  return mask;
}

/** The run of a row silhouetteMask fills, [runLo, runHi], as clipRun narrows it. */
let runLo = 0;
let runHi = -1;

/**
 * Narrows [runLo, runHi] to the pixels of row `py` (their centres, x + 0.5) that pass the edge from
 * (x0, y0) to (x1, y1): those where (x1 - x0) * (py - y0) - (y1 - y0) * (px - x0) is not below 0, the
 * test worked out exactly as for each pixel. Along a row it only rises or only falls (every step of it
 * rounds monotonically), so the pixels that pass are one side of a point, found from where the edge
 * crosses the row by the test itself.
 */
function clipRun(x0: number, y0: number, x1: number, y1: number, py: number): void {
  const ex = x1 - x0;
  const ey = y1 - y0;
  const c = ex * (py - y0);
  if (ey === 0) {
    if (c - ey * (runLo + 0.5 - x0) < 0) runHi = runLo - 1;
    return;
  }
  const cross = x0 + c / ey - 0.5;
  let b = Number.isFinite(cross) ? Math.max(runLo - 1, Math.min(runHi + 1, Math.floor(cross))) : runLo;
  if (ey > 0) {
    // Passes up to some x: the last one that does.
    while (b + 1 <= runHi && !(c - ey * (b + 1 + 0.5 - x0) < 0)) b++;
    while (b >= runLo && c - ey * (b + 0.5 - x0) < 0) b--;
    if (b < runHi) runHi = b;
  } else {
    // Passes from some x on: the first one that does.
    while (b - 1 >= runLo && !(c - ey * (b - 1 + 0.5 - x0) < 0)) b--;
    while (b <= runHi && c - ey * (b + 0.5 - x0) < 0) b++;
    if (b > runLo) runLo = b;
  }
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
