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
