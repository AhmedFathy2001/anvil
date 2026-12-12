// Shortcuts and skulls: where the road runs on the board. Pure geometry, so the board and the tests
// agree. The road winds left to right, turns, and comes back, row after row; its slots are spaced
// evenly along it: slot 0 is the start, 1..n the steps, n + 1 the finish.

export const ROAD_W = 1000;

export interface RoadLayout {
  w: number;
  h: number;
  /** Slot → its point: 0 the start, 1..n the steps, n + 1 the finish. */
  pts: [number, number][];
  /** The road as an SVG path. */
  d: string;
  /** Units between two slots along the road. */
  gap: number;
  /** How much bigger than full size the stones are drawn (stoneScale). */
  k: number;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Slots per row for a board this many pixels wide: about one every 72px, 5 to 14. */
export function slotsPerRow(px: number): number {
  return Math.max(5, Math.min(14, Math.round(px / 72)));
}

/**
 * How much bigger the stones are drawn than at full width: a phone's few steps a row get room for
 * bigger stones, so the rows, margins and turns grow with them.
 */
export function stoneScale(perRow: number): number {
  return Math.max(1, Math.min(2.4, 12 / perRow));
}

/** The road for `n` steps with about `perRow` slots on each row. */
export function roadLayout(n: number, perRow: number): RoadLayout {
  const k = stoneScale(perRow);
  const slots = n + 2;
  const rows = Math.max(1, Math.ceil(slots / perRow));
  // Wide enough that a stone on the turn (out past the row's end) stays on the board.
  const margin = 70 * k + 12;
  const rowH = 130 * k;
  const top = 80 * k;
  const radius = rowH / 2;
  const left = margin, right = ROAD_W - margin;
  const dense: [number, number][] = [];
  for (let r = 0; r < rows; r++) {
    const y0 = top + r * rowH;
    const ltr = r % 2 === 0;
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const x = ltr ? left + (right - left) * t : right - (right - left) * t;
      // A gentle wave, so the road reads as a path rather than a grid row.
      const y = y0 + Math.sin(t * Math.PI * 2 + r * 1.3) * 10 * k;
      if (i > 0 || r === 0) dense.push([x, y]);
    }
    if (r < rows - 1) {
      // The turn: half a circle out past the row's end, down to the next row.
      const cx = ltr ? right : left;
      const cy = y0 + radius;
      const [, yEnd] = dense[dense.length - 1];
      for (let i = 1; i < 24; i++) {
        const a = -Math.PI / 2 + (Math.PI * i) / 24;
        const x = cx + (ltr ? 1 : -1) * Math.cos(a) * radius * 0.6;
        const y = cy + Math.sin(a) * radius + (yEnd - y0) * (1 - i / 24);
        dense.push([x, y]);
      }
    }
  }
  const cum = [0];
  for (let i = 1; i < dense.length; i++) cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const L = cum[cum.length - 1];
  const pts: [number, number][] = [];
  let j = 0;
  for (let s = 0; s < slots; s++) {
    const target = (L * s) / (slots - 1);
    while (j < cum.length - 2 && cum[j + 1] < target) j++;
    const seg = cum[j + 1] - cum[j] || 1;
    const t = Math.min(1, Math.max(0, (target - cum[j]) / seg));
    pts.push([r1(dense[j][0] + (dense[j + 1][0] - dense[j][0]) * t), r1(dense[j][1] + (dense[j + 1][1] - dense[j][1]) * t)]);
  }
  const d = dense.map((p, i) => `${i ? 'L' : 'M'}${r1(p[0])} ${r1(p[1])}`).join('');
  return { w: ROAD_W, h: top + (rows - 1) * rowH + 80 * k, pts, d, gap: L / (slots - 1), k };
}

/** A curved hop from one slot to another, bowed to one side; `peak` is where its label sits. */
export function jumpArc(a: [number, number], b: [number, number], up: boolean): { d: string; peak: [number, number]; points: [number, number][] } {
  const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const bow = Math.min(160, len * 0.35) * (up ? 1 : -1);
  const cx = mx + (-dy / len) * bow, cy = my + (dx / len) * bow;
  const at = (t: number): [number, number] => [r1((1 - t) ** 2 * a[0] + 2 * (1 - t) * t * cx + t * t * b[0]), r1((1 - t) ** 2 * a[1] + 2 * (1 - t) * t * cy + t * t * b[1])];
  return { d: `M${r1(a[0])} ${r1(a[1])}Q${r1(cx)} ${r1(cy)} ${r1(b[0])} ${r1(b[1])}`, peak: at(0.5), points: Array.from({ length: 13 }, (_, i) => at(i / 12)) };
}

// ------------------------------------------------------------------------------------------------
// The wide road: one long winding path across open ground (the board's design), with room beside it
// for each shortcut's and skull's sign. Phones keep the rows above (roadLayout).

export const WIDE_W = 1376;
const BAND_H = 580;
/** One band of road, bottom left to top right, through open ground. About 60 steps. */
const BAND: [number, number][] = [[80, 500], [240, 470], [370, 518], [520, 460], [610, 360], [470, 280], [310, 295], [170, 220], [270, 120], [470, 90], [680, 140], [800, 255], [740, 380], [860, 485], [1050, 508], [1190, 430], [1110, 310], [1190, 190], [1290, 110]];
/** Units between two steps on the wide road, as designed. */
const WIDE_GAP = 52;
/** The tightest the steps may sit before the road takes another band. */
const MIN_GAP = 50;
/**
 * How far apart two neighbouring steps must be, centre to centre, at full size: half a jump's
 * diamond (52 corner to corner) and half a stone (36), with a little air.
 */
export const ADJ_CLEAR = 46;
/** How far a band may squeeze or stretch from its designed height. */
const V_MIN = 0.95, V_MAX = 1.8;

export interface WideLayout extends RoadLayout {
  /** The road's centre line, finely sampled: what a sign must keep clear of. */
  dense: [number, number][];
}

function spline(P: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    for (let k = 0; k < 30; k++) {
      const t = k / 30, t2 = t * t, t3 = t2 * t;
      const c = (a: number, b: number, c2: number, d: number) => 0.5 * (2 * b + (-a + c2) * t + (2 * a - 5 * b + 4 * c2 - d) * t2 + (-a + 3 * b - 3 * c2 + d) * t3);
      out.push([c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(P[P.length - 1]);
  return out;
}

/** The waypoints for `bands` bands, each `v` times the designed height, stacked down the board. */
function wideWaypoints(bands: number, v: number): [number, number][] {
  const h = BAND_H * v;
  const pts: [number, number][] = [];
  for (let b = 0; b < bands; b++) {
    // A lone band climbs bottom left to top right, as designed. Stacked bands run downward instead,
    // each one mirrored, so one band's end sits above the next one's start.
    for (const [x, y] of BAND) {
      const down = bands > 1;
      const yy = down ? BAND_H - y : y;
      const xx = down && b % 2 === 1 ? WIDE_W - x : x;
      pts.push([xx, b * h + yy * v]);
    }
  }
  return pts;
}

function lengthOf(d: [number, number][]): number[] {
  const cum = [0];
  for (let i = 1; i < d.length; i++) cum.push(cum[i - 1] + Math.hypot(d[i][0] - d[i - 1][0], d[i][1] - d[i - 1][1]));
  return cum;
}

/** The wide road for `n` steps: slot 0 the start, 1..n the steps, n + 1 the finish. */
export function wideLayout(n: number): WideLayout {
  const slots = n + 2;
  const need = (gap: number) => gap * (slots - 1);
  const lengthAt = (bands: number, v: number) => {
    const cum = lengthOf(spline(wideWaypoints(bands, v)));
    return cum[cum.length - 1];
  };
  // As few bands as hold the road at no tighter than MIN_GAP with each band at its tallest. Then
  // stretch the bands' height until the road is long enough for its steps at the designed spacing;
  // a band never squeezes below V_MIN (its turns would pinch the stones together), so a road too
  // short for its bands just spaces its steps out a little.
  let bands = 1;
  while (bands < 12 && lengthAt(bands, V_MAX) < need(MIN_GAP)) bands++;
  let lo = V_MIN, hi = V_MAX;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (lengthAt(bands, mid) < need(WIDE_GAP)) lo = mid;
    else hi = mid;
  }
  const v = hi;
  const dense = spline(wideWaypoints(bands, v));
  const cum = lengthOf(dense);
  const L = cum[cum.length - 1];
  const pts: [number, number][] = [];
  let j = 0;
  for (let s = 0; s < slots; s++) {
    const target = (L * s) / (slots - 1);
    while (j < cum.length - 2 && cum[j + 1] < target) j++;
    const seg = cum[j + 1] - cum[j] || 1;
    const t = Math.min(1, Math.max(0, (target - cum[j]) / seg));
    pts.push([r1(dense[j][0] + (dense[j + 1][0] - dense[j][0]) * t), r1(dense[j][1] + (dense[j + 1][1] - dense[j][1]) * t)]);
  }
  const d = dense.map((p, i) => `${i ? 'L' : 'M'}${r1(p[0])} ${r1(p[1])}`).join('');
  // Room under the road for the legend along the bottom edge.
  const h = (bands > 1 ? Math.max(...dense.map((p) => p[1])) + 80 : BAND_H * v) + 44;
  const gap = L / (slots - 1);
  // A road spaced out wider than designed draws its stones a little bigger, up to a quarter, as long
  // as the closest two steps (on the tightest turn) still keep ADJ_CLEAR units apart at that size.
  let closest = Infinity;
  for (let i = 1; i < pts.length; i++) closest = Math.min(closest, Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const k = Math.max(1, Math.min(1.25, closest / ADJ_CLEAR));
  return { w: WIDE_W, h: r1(h), pts, d, gap, k, dense: dense.map(([x, y]) => [r1(x), r1(y)]) };
}

/**
 * Where each jump's sign stands: in open ground near its square, clear of the road, the steps and
 * the other signs. Steps placed earlier get first pick, so the same road always gets the same signs.
 */
export function signSpots(layout: WideLayout, steps: number[]): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  const taken: [number, number][] = [];
  const far = (p: [number, number], list: [number, number][]) => list.reduce((m, q) => Math.min(m, Math.hypot(p[0] - q[0], p[1] - q[1])), Infinity);
  // A coarse copy of the road is plenty to measure clearance against.
  const road = layout.dense.filter((_, i) => i % 3 === 0);
  // A sign is its picture over its pill, about 92 by 84 units at full size: measure clearance at its
  // corners and edges too, so no part of it sits on the road, a stone or a stone's number.
  const k = layout.k;
  const box: [number, number][] = [[0, 0], [0, -32], [-26, -20], [26, -20], [-26, 6], [26, 6], [-44, 30], [44, 30], [-22, 30], [22, 30], [0, 34]].map(([x, y]) => [x * k, y * k] as [number, number]);
  const stones = layout.pts;
  const clearance = (p: [number, number]) =>
    box.reduce((m, [dx, dy]) => {
      const q: [number, number] = [p[0] + dx, p[1] + dy];
      return Math.min(m, far(q, road) - 18, far(q, stones) - 30 * k);
    }, Infinity);
  for (const step of [...steps].sort((a, b) => a - b)) {
    const [sx, sy] = layout.pts[step];
    let best: { p: [number, number]; score: number } | null = null;
    for (const r of [80, 104, 130, 160, 200, 240].map((x) => x * k)) {
      for (let a = 0; a < 32; a++) {
        const ang = (a / 32) * Math.PI * 2;
        const p: [number, number] = [r1(sx + Math.cos(ang) * r), r1(sy + Math.sin(ang) * r)];
        // Inside the board, and above the legend along its bottom edge.
        if (p[0] < 56 || p[0] > layout.w - 56 || p[1] < 50 || p[1] > layout.h - 80) continue;
        const apart = far(p, taken);
        if (apart < 110 * k) continue;
        const clear = clearance(p);
        // Clear of the road first; then the nearest such spot, so the tether stays short.
        const score = Math.min(clear, 30) * 3 - r * 0.3 + Math.min(apart, 200) * 0.05;
        if (clear >= 4 && (!best || score > best.score)) best = { p, score };
      }
      if (best) break;
    }
    if (best) {
      out.set(step, best.p);
      taken.push(best.p);
    }
  }
  return out;
}
