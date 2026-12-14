/**
 * The game's notification popup (interface 660: "Combat Task Completed!", a new collection log item, a
 * league task and the rest share it). Its script opens the banner across and then down, holds it, and
 * closes it up and then in, a few pixels on every client cycle. The recording catches it only when the
 * interface is walked (about every 50 ms while it moves, up to 100 ms or more after a still spell), so
 * drawn sample by sample it steps 10 to 40 pixels at a time and stalls between walks.
 *
 * Between two samples the popup is played as the game plays it: the banner (its first piece, the
 * background sprite) moves POPUP_STEP_PX a client cycle, the width leg before the height leg when it
 * opens and after it when it closes, finishing at the later sample's time. A piece's x and width follow
 * the width leg and its y and height the height leg (the script places every piece from the banner's
 * size). What the recording holds at each sample is never changed: only the frames between are filled.
 */
import type { HudState, SideItem } from './state';

/** The notification display interface (RuneLite InterfaceID.NOTIFICATION_DISPLAY). */
export const NOTIFICATION_DISPLAY = 660;
/** A game tick (ms): the gap between ticks when a recording doesn't say. */
export const GAME_TICK_MS = 600;
/** The client's cycle (ms): the popup's script moves it once a cycle. */
export const CLIENT_CYCLE_MS = 20;
/** Pixels the banner's width or height changes a cycle (measured on recorded popups: 0.2 px/ms either leg). */
export const POPUP_STEP_PX = 4;

type Rect = { x: number; y: number; w: number; h: number };
type Clip = { rows?: [number, number]; cols?: [number, number] };

/** The banner: the popup's first piece, its background sprite, when it is one. */
function banner(items: readonly SideItem[]): Extract<SideItem, { k: 'sprite' }> | null {
  const b = items[0];
  return b && b.k === 'sprite' ? b : null;
}

/** What a piece is, whatever its place: its kind and look, and how many such came before it (the two text boxes share a colour). */
function pieceKeys(items: readonly SideItem[]): string[] {
  const seen = new Map<string, number>();
  return items.map((it) => {
    const look = it.k === 'sprite' ? it.sprite : it.k === 'text' ? `${it.font}:${it.text}` : it.k === 'box' ? `${it.colour}:${it.filled}` : it.k === 'item' ? it.id : it.k === 'model' ? `${it.type}:${it.id}` : it.k === 'engine' ? it.content : it.k === 'nest' ? it.group : '';
    const base = `${it.k}:${look}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}#${n}`;
  });
}

const lerp = (a: number, b: number, u: number) => Math.round(a + (b - a) * u);
const lerp2 = (a: readonly [number, number], b: readonly [number, number], u: number): [number, number] => [lerp(a[0], b[0], u), lerp(a[1], b[1], u)];

/**
 * How far into the move from sample `a` to `b` the game is `sinceMs` after `a` (`gapMs` apart): pixels of
 * the two legs done, in whole client steps, or null when the banner doesn't move or isn't comparable.
 */
export function popupProgress(a: readonly SideItem[], b: readonly SideItem[], gapMs: number, sinceMs: number): { done: number; total: number } | null {
  const ba = banner(a);
  const bb = banner(b);
  if (!ba || !bb || ba.sprite !== bb.sprite || !(gapMs > 0)) return null;
  const total = Math.abs(bb.w - ba.w) + Math.abs(bb.h - ba.h);
  if (!total) return null;
  // As long as the game takes for it at its pace, ending at the later sample (a walk that came late found it
  // already moving: it started a little before the gap's end, not at the earlier sample).
  const dur = Math.min(gapMs, (total / POPUP_STEP_PX) * CLIENT_CYCLE_MS);
  const into = sinceMs - (gapMs - dur);
  if (into <= 0) return { done: 0, total };
  const done = Math.min(total, Math.floor(((into / dur) * total) / POPUP_STEP_PX) * POPUP_STEP_PX);
  return { done, total };
}

/** A sample's clip for a piece: its own, else the banner's rectangle (the layer every piece sits in). */
function clipOf(it: SideItem, frame: Rect): { rows: [number, number]; cols: [number, number] } {
  const c = it as Clip;
  return { rows: c.rows ?? [frame.y, frame.y + frame.h], cols: c.cols ?? [frame.x, frame.x + frame.w] };
}

/**
 * The popup `done` pixels into the move from `a` to `b` (popupProgress): `a`'s pieces, each that `b` also
 * holds placed between the two by the legs done. Pieces `b` lacks stay where they were, cut to the banner,
 * and pieces only `b` has appear with `b` (the game shows and hides them at a size, not gradually).
 */
export function popupBetween(a: readonly SideItem[], b: readonly SideItem[], done: number): SideItem[] {
  const ba = banner(a)!;
  const bb = banner(b)!;
  const dW = Math.abs(bb.w - ba.w);
  const dH = Math.abs(bb.h - ba.h);
  // Opening: across, then down. Closing: up, then in.
  const opening = bb.w + bb.h > ba.w + ba.h;
  const wDone = opening ? Math.min(done, dW) : Math.max(0, done - dH);
  const hDone = opening ? Math.max(0, done - dW) : Math.min(done, dH);
  const share = dW + dH ? done / (dW + dH) : 1;
  const uw = dW ? wDone / dW : share;
  const uh = dH ? hDone / dH : share;
  const fa: Rect = { x: ba.x, y: ba.y, w: ba.w, h: ba.h };
  const fb: Rect = { x: bb.x, y: bb.y, w: bb.w, h: bb.h };
  const ka = pieceKeys(a);
  const kb = pieceKeys(b);
  const inB = new Map<string, SideItem>();
  kb.forEach((k, i) => inB.set(k, b[i]));
  // The banner now: every piece is cut to it, as the layer it sits in cuts it.
  const now: Rect = { x: lerp(fa.x, fb.x, uw), y: lerp(fa.y, fb.y, uh), w: lerp(fa.w, fb.w, uw), h: lerp(fa.h, fb.h, uh) };
  const out: SideItem[] = [];
  a.forEach((p, i) => {
    const q = inB.get(ka[i]);
    if (!q || q.k !== p.k) {
      // Gone by the later sample (a line hidden as the banner closes): where it was, cut to the banner as it shrinks.
      if (i === 0 || (p.k !== 'sprite' && p.k !== 'text' && p.k !== 'item')) out.push(p);
      else {
        const c = clipOf(p, fa);
        const rows: [number, number] = [Math.max(c.rows[0], now.y), Math.min(c.rows[1], now.y + now.h)];
        const cols: [number, number] = [Math.max(c.cols[0], now.x), Math.min(c.cols[1], now.x + now.w)];
        if (rows[0] < rows[1] && cols[0] < cols[1]) out.push({ ...p, rows, cols });
      }
      return;
    }
    const t = { ...p, x: lerp(p.x, q.x, uw), y: lerp(p.y, q.y, uh) } as SideItem & Partial<Rect> & Clip;
    if ('w' in p && 'w' in q) {
      t.w = lerp(p.w, q.w, uw);
      t.h = lerp(p.h, q.h, uh);
    }
    // The layer cuts the pieces the banner doesn't cover yet: a recorded cut where there is one, else the banner's edge.
    if ((p.k === 'sprite' || p.k === 'text' || p.k === 'item') && i > 0 && ((p as Clip).rows || (q as Clip).rows || (p as Clip).cols || (q as Clip).cols)) {
      const ca = clipOf(p, fa);
      const cb = clipOf(q, fb);
      t.rows = lerp2(ca.rows, cb.rows, uh);
      t.cols = lerp2(ca.cols, cb.cols, uw);
    }
    out.push(t as SideItem);
  });
  return out;
}

const tweened = new WeakMap<HudState, { b: readonly SideItem[]; byDone: Map<number, HudState> }>();

/**
 * `st` (the sample shown, `sinceMs` after it) with the popup placed as the game had it then, moving towards
 * `next` (the sample after, `gapMs` after `st`); `st` itself when there is no popup or it holds still.
 * The same frame comes back for the same step, so a frame drawn twice reuses what it drew.
 */
export function popupAt(st: HudState, next: HudState | undefined, gapMs: number, sinceMs: number): HudState {
  const a = st.side.get(NOTIFICATION_DISPLAY);
  const b = next?.side.get(NOTIFICATION_DISPLAY);
  if (!a || !b || a === b) return st;
  const p = popupProgress(a, b, gapMs, sinceMs);
  if (!p || p.done <= 0) return st;
  let memo = tweened.get(st);
  if (memo?.b !== b) tweened.set(st, (memo = { b, byDone: new Map() }));
  let out = memo.byDone.get(p.done);
  if (!out) {
    out = { ...st, side: new Map(st.side).set(NOTIFICATION_DISPLAY, popupBetween(a, b, p.done)) };
    memo.byDone.set(p.done, out);
  }
  return out;
}
