/**
 * The player's game window as a fixed-size picture. A replay always shows the client at the size it
 * was recorded (the canvas in the interface patch's `cv`), scaled uniformly to fit wherever it is
 * shown, with black bars round it: the 3D scene with the recorded viewport and projection, the
 * interface at its recorded places, and the pointer, hitsplats and overlays through the same scale.
 * Nothing is laid out again for the viewer's own shape. Pure (no DOM, no three.js).
 */
import { FIXED_VIEW, gameViews, type GameView } from './gameView';

/** The fixed-mode client: its canvas, and where its 512 x 334 game view sits on it. */
export const CLASSIC_CLIENT: readonly [number, number] = [765, 503];
const CLASSIC_VIEW_AT: readonly [number, number] = [4, 4];
/** The fixed client's game view on its canvas. */
export const CLASSIC_VIEW: Rect = { x: CLASSIC_VIEW_AT[0], y: CLASSIC_VIEW_AT[1], w: 512, h: 334 };

/** Biggest canvas a recording may claim (matches hud/state MAX_CANVAS). */
const MAX: readonly [number, number] = [3840, 2160];

/** A rectangle in some canvas's pixels. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The first canvas size a frame's interface patch records (`cv`: [width, height, ...]), or null. */
function recordedCanvas(frames: readonly (readonly unknown[])[]): [number, number] | null {
  for (const f of frames) {
    const ui = f[5];
    const cv = ui && typeof ui === 'object' ? (ui as { cv?: unknown }).cv : undefined;
    if (!Array.isArray(cv)) continue;
    const w = Number(cv[0]);
    const h = Number(cv[1]);
    if (Number.isFinite(w) && Number.isFinite(h) && w >= 1 && h >= 1) return [Math.min(MAX[0], Math.round(w)), Math.min(MAX[1], Math.round(h))];
  }
  return null;
}

/**
 * The client's canvas for a replay: as recorded (`cv`), else the size of its recorded game view (a
 * resizable client's view is the whole canvas), else the fixed-mode client's.
 */
export function clientSize(frames: readonly (readonly unknown[])[]): readonly [number, number] {
  const cv = recordedCanvas(frames);
  if (cv) return cv;
  // Without a recorded view this is the fixed client's 512 x 334 one: its canvas is the fixed client's.
  const v = frames.length ? gameViews(frames)[0] : null;
  if (v && !(v.width === FIXED_VIEW.width && v.height === FIXED_VIEW.height)) return [Math.min(MAX[0], Math.round(v.width)), Math.min(MAX[1], Math.round(v.height))];
  return CLASSIC_CLIENT;
}

/**
 * The client's canvas at each tick: the last `cv` recorded on or before it (the player can resize the
 * window mid-recording), before the first one the first, else clientSize's.
 */
export function canvasesByTick(frames: readonly (readonly unknown[])[]): (readonly [number, number])[] {
  let cur = clientSize(frames);
  return frames.map((f) => {
    const ui = f[5];
    const cv = ui && typeof ui === 'object' ? (ui as { cv?: unknown }).cv : undefined;
    if (Array.isArray(cv)) {
      const w = Number(cv[0]);
      const h = Number(cv[1]);
      if (Number.isFinite(w) && Number.isFinite(h) && w >= 1 && h >= 1) cur = [Math.min(MAX[0], Math.round(w)), Math.min(MAX[1], Math.round(h))];
    }
    return cur;
  });
}

/**
 * Where the game view sits on the client's canvas (client pixels): the whole canvas when it's as big
 * (resizable modes), at the fixed client's own spot there, else centred.
 */
export function viewportIn(client: readonly [number, number], view: Pick<GameView, 'width' | 'height'> | null | undefined): Rect {
  const [cw, ch] = client;
  if (!view || view.width >= cw || view.height >= ch) return { x: 0, y: 0, w: cw, h: ch };
  const fixed = cw === CLASSIC_CLIENT[0] && ch === CLASSIC_CLIENT[1];
  const x = fixed ? CLASSIC_VIEW_AT[0] : Math.round((cw - view.width) / 2);
  const y = fixed ? CLASSIC_VIEW_AT[1] : Math.round((ch - view.height) / 2);
  return { x, y, w: view.width, h: view.height };
}

/** The client fitted whole into a w x h area: its scale (area pixels per client pixel) and where its top-left lands. */
export function fitClient(w: number, h: number, client: readonly [number, number]): { scale: number; x: number; y: number } {
  const scale = Math.max(1e-6, Math.min(w / client[0], h / client[1]));
  return { scale, x: (w - client[0] * scale) / 2, y: (h - client[1] * scale) / 2 };
}

/** The client's frame in a w x h area (whole pixels), and its game view inside it. */
export interface ClientFrame {
  scale: number;
  frame: Rect;
  view: Rect;
}

/** The client and its game view fitted into a w x h output, in whole output pixels (an export's frame). */
export function clientFrame(w: number, h: number, client: readonly [number, number], viewport: Rect): ClientFrame {
  const { scale, x, y } = fitClient(w, h, client);
  // Edges rounded, then sizes from them: a view as big as the canvas is exactly the frame.
  const at = (r: Rect): Rect => {
    const x0 = Math.round(x + r.x * scale);
    const y0 = Math.round(y + r.y * scale);
    return { x: x0, y: y0, w: Math.max(1, Math.round(x + (r.x + r.w) * scale) - x0), h: Math.max(1, Math.round(y + (r.y + r.h) * scale) - y0) };
  };
  const frame = at({ x: 0, y: 0, w: client[0], h: client[1] });
  const view = at(viewport);
  return { scale, frame, view };
}

/** The largest box of `aspect` (width / height) centred in a w x h area. */
export function boxOfAspect(w: number, h: number, aspect: number): Rect {
  if (!(aspect > 0)) return { x: 0, y: 0, w, h };
  const bw = Math.min(w, h * aspect);
  const bh = bw / aspect;
  return { x: (w - bw) / 2, y: (h - bh) / 2, w: bw, h: bh };
}
