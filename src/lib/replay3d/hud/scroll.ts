/**
 * Interface scrolling between ticks (newer recordings). Each tick carries the scroll layers shown
 * (`sl`: [widgetId, x, y, w, h, scrollX, scrollY], canvas pixels, the scroll they were drawn at) when
 * they change, and the frame after a tick carries where they scrolled to on each client frame in
 * between (`sc`: [[ms after the tick, [widgetId, scrollX, scrollY]...]...], only the layers that
 * moved). The interface itself is recorded once a tick, so a frame in between shows the tick's pieces
 * inside a layer moved by how far it scrolled since, cut to the layer.
 *
 * Pure. Replays are untrusted: everything is capped and checked.
 */
import type { SideItem } from './state';

export interface ScrollLayer {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The scroll the tick's pieces were drawn at. */
  sx: number;
  sy: number;
}

/** Between two ticks: from `at` (0-1 of the way to the next tick) every layer listed is scrolled to these (layers not listed: as drawn). */
export interface ScrollSample {
  at: number;
  scroll: ReadonlyMap<number, readonly [number, number]>;
}

const MAX_LAYERS = 16;
const MAX_SAMPLES = 60;
/** The furthest a layer may sit, reach or scroll (interface pixels). */
const BOUND = 1 << 16;

const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 0x7fffffff ? v : null);

/** A tick's `sl`, or [] when it isn't one. */
export function parseScrollLayers(v: unknown): ScrollLayer[] {
  if (!Array.isArray(v)) return [];
  const out: ScrollLayer[] = [];
  for (const e of v.slice(0, MAX_LAYERS)) {
    if (!Array.isArray(e) || e.length < 7) continue;
    const n = e.slice(0, 7).map(int);
    if (n.some((x) => x === null)) continue;
    const [id, x, y, w, h, sx, sy] = n as number[];
    if (id < 0 || w <= 0 || h <= 0 || w > BOUND || h > BOUND || Math.abs(x) > BOUND || Math.abs(y) > BOUND || sx < 0 || sy < 0 || sx > BOUND || sy > BOUND) continue;
    out.push({ id, x, y, w, h, sx, sy });
  }
  return out;
}

/**
 * The frame's `sc` as samples over the tick before (`wallMs` long): each sample holds every layer's
 * scroll so far (a layer once moved keeps its place until it moves again). [] when there are none.
 */
export function parseScrollSamples(v: unknown, wallMs: number): ScrollSample[] {
  if (!Array.isArray(v) || !(wallMs > 0)) return [];
  const out: ScrollSample[] = [];
  let cur = new Map<number, readonly [number, number]>();
  let last = -1;
  for (const e of v.slice(0, MAX_SAMPLES)) {
    if (!Array.isArray(e) || e.length < 2) continue;
    const ms = int(e[0]);
    if (ms === null || ms < 0) continue;
    const next = new Map(cur);
    for (const s of e.slice(1, 1 + MAX_LAYERS)) {
      if (!Array.isArray(s) || s.length < 3) continue;
      const [id, sx, sy] = s.slice(0, 3).map(int);
      if (id === null || sx === null || sy === null || sx < 0 || sy < 0 || sx > BOUND || sy > BOUND) continue;
      if (next.has(id) || next.size < MAX_LAYERS) next.set(id, [sx, sy]);
    }
    const at = Math.min(1, ms / wallMs);
    // In order only: a sample earlier than the one before is a broken recording's.
    if (at < last) continue;
    last = at;
    cur = next;
    out.push({ at, scroll: next });
  }
  return out;
}

/** The index of the sample showing `f` (0-1) of the way through a tick, or -1 before the first. */
export function scrollSampleAt(samples: readonly ScrollSample[] | undefined, f: number): number {
  let k = -1;
  if (samples) for (let i = 0; i < samples.length && samples[i].at <= f; i++) k = i;
  return k;
}

const within = (l: ScrollLayer, px: number, py: number) => px >= l.x && px < l.x + l.w && py >= l.y && py < l.y + l.h;

/**
 * The interface with each scrolled layer's pieces moved by how far it scrolled since the tick and cut
 * to the layer. A piece belongs to the smallest layer of its interface that holds its top-left (where
 * it shows, when a layer already cuts it). `side` itself when nothing moved.
 */
export function scrollSide(
  side: ReadonlyMap<number, readonly SideItem[]>,
  layers: readonly ScrollLayer[],
  scroll: ReadonlyMap<number, readonly [number, number]>,
): ReadonlyMap<number, readonly SideItem[]> {
  const moved = (l: ScrollLayer) => {
    const s = scroll.get(l.id);
    return !!s && (s[0] !== l.sx || s[1] !== l.sy);
  };
  if (!layers.some(moved)) return side;
  const out = new Map(side);
  const groups = new Set(layers.filter(moved).map((l) => l.id >>> 16));
  for (const g of groups) {
    const items = side.get(g);
    if (!items) continue;
    const own = layers.filter((l) => l.id >>> 16 === g).sort((a, b) => a.w * a.h - b.w * b.h);
    const next: SideItem[] = [];
    for (const it of items) {
      if (it.k === 'engine' || it.k === 'model' || it.k === 'nest') {
        next.push(it);
        continue;
      }
      const rows = 'rows' in it ? it.rows : undefined;
      const cols = 'cols' in it ? it.cols : undefined;
      const px = cols ? Math.max(it.x, cols[0]) : it.x;
      const py = rows ? Math.max(it.y, rows[0]) : it.y;
      const l = own.find((o) => within(o, px, py));
      if (!l || !moved(l)) {
        next.push(it);
        continue;
      }
      const [sx, sy] = scroll.get(l.id)!;
      const x = it.x + l.sx - sx;
      const y = it.y + l.sy - sy;
      if (it.k === 'box') {
        // Boxes carry no clip: one moved wholly out of the layer is gone.
        if (x + it.w > l.x && x < l.x + l.w && y + it.h > l.y && y < l.y + l.h) next.push({ ...it, x, y });
        continue;
      }
      next.push({ ...it, x, y, rows: rows ?? [l.y, l.y + l.h], cols: cols ?? [l.x, l.x + l.w] });
    }
    out.set(g, next);
  }
  return out;
}
