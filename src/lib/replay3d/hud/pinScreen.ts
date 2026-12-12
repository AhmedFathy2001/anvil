/**
 * The bank PIN screen, drawn empty. A recording never holds the PIN interface (its buttons are shuffled,
 * so where the player clicks is the PIN), only that it was open (`pin`). While it is, the viewer draws the
 * interface from the cache's own layout (widgets.ts), placed in the main modal of the top level the player
 * used, as the client places it: buttons without their digits, the entered-digits area as it starts. What
 * the interface's scripts add at runtime (the digits, the frame they build) is never drawn.
 */
import type { ReplayCache } from '../cache';
import type { SideItem } from './state';
import { layoutInterface, WidgetType, type Rect, type Widget } from './widgets';

export const PIN_GROUP = 213;
/** The top levels (fixed, resizable classic, resizable modern) and the client's main modal size in them. */
const TOP_LEVELS = [548, 161, 164];
const MODAL_W = 512;
const MODAL_H = 334;

/** The rectangle of the main modal (where the bank and the PIN sit) in top level `top` on a canvas, or null. */
export function modalRect(widgets: ReadonlyMap<number, Widget>, canvas: readonly [number, number]): Rect | null {
  const rects = layoutInterface(widgets, { x: 0, y: 0, w: canvas[0], h: canvas[1] });
  for (const w of widgets.values())
    if (w.type === WidgetType.Layer && !w.hidden && w.width === MODAL_W && w.height === MODAL_H && w.widthMode === 0 && w.heightMode === 0) return rects.get(w.id) ?? null;
  return null;
}

/**
 * The stone frame the PIN's script builds round its main layer (the same steelborder the bank records): the
 * tiled backing, the edges, the corners and the close button. What it builds is never in the cache's layout.
 */
export const PIN_FRAME_SPRITES = { back: 297, corners: [310, 311, 312, 313], left: 172, right: 315, top: 314, bottom: 173, close: 535 } as const;

/** The frame's pieces round `r`, cut to it, as the bank's recording places them. */
export function pinFrame(r: Rect): SideItem[] {
  const f = PIN_FRAME_SPRITES;
  const rows: [number, number] = [r.y, r.y + r.h];
  const cols: [number, number] = [r.x, r.x + r.w];
  const cut = { rows, cols, tiled: true, opacity: 0 };
  const [tl, tr, bl, br] = f.corners;
  return [
    { k: 'sprite', x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2, sprite: f.back, ...cut },
    { k: 'sprite', x: r.x, y: r.y, w: 25, h: 30, sprite: tl, opacity: 0, tiled: true },
    { k: 'sprite', x: r.x + r.w - 25, y: r.y, w: 25, h: 30, sprite: tr, opacity: 0, tiled: true },
    { k: 'sprite', x: r.x, y: r.y + r.h - 30, w: 25, h: 30, sprite: bl, opacity: 0, tiled: true },
    { k: 'sprite', x: r.x + r.w - 25, y: r.y + r.h - 30, w: 25, h: 30, sprite: br, opacity: 0, tiled: true },
    { k: 'sprite', x: r.x - 15, y: r.y + 30, w: 36, h: r.h - 60, sprite: f.left, ...cut },
    { k: 'sprite', x: r.x + r.w - 21, y: r.y + 30, w: 36, h: r.h - 60, sprite: f.right, ...cut },
    { k: 'sprite', x: r.x + 25, y: r.y - 15, w: r.w - 50, h: 36, sprite: f.top, ...cut },
    { k: 'sprite', x: r.x + 25, y: r.y + r.h - 21, w: r.w - 50, h: 36, sprite: f.bottom, ...cut },
    { k: 'sprite', x: r.x + r.w - 29, y: r.y + 6, w: 26, h: 23, sprite: f.close, opacity: 0, tiled: false },
  ];
}

/** A digit a script writes on a button: left out. */
const DIGIT = /^\s*\d\s*$/;

/**
 * The PIN interface's own parts laid over `modal`, in its order: sprites, text and boxes, hidden ones (and
 * what they hold) left out, digits blanked.
 */
export function pinItems(widgets: ReadonlyMap<number, Widget>, modal: Rect): SideItem[] {
  const rects = layoutInterface(widgets, modal);
  const hidden = (w: Widget): boolean => {
    for (let p: Widget | undefined = w, n = 0; p && n < 64; p = p.parent >= 0 ? widgets.get(p.parent) : undefined, n++) if (p.hidden) return true;
    return false;
  };
  const out: SideItem[] = [];
  // The frame round the main layer (component 0) first: everything else sits on it.
  const main = [...widgets.values()].find((w) => (w.id & 0xffff) === 0);
  const mr = main && rects.get(main.id);
  if (mr && mr.w > 60 && mr.h > 60) out.push(...pinFrame(mr));
  for (const w of widgets.values()) {
    const r = rects.get(w.id);
    if (!r || hidden(w)) continue;
    if (w.type === WidgetType.Graphic && w.sprite >= 0)
      out.push({ k: 'sprite', x: r.x, y: r.y, w: r.w, h: r.h, sprite: w.sprite, opacity: w.opacity, tiled: w.tiled, flip: (w.flipH ? 1 : 0) | (w.flipV ? 2 : 0) });
    else if (w.type === WidgetType.Text && w.font >= 0 && w.text && !DIGIT.test(w.text))
      out.push({ k: 'text', x: r.x, y: r.y, w: r.w, h: r.h, font: w.font, colour: w.color & 0xffffff, xAlign: w.xAlign, yAlign: w.yAlign, shadow: w.textShadow, text: w.text });
    else if (w.type === WidgetType.Rectangle) out.push({ k: 'box', x: r.x, y: r.y, w: r.w, h: r.h, colour: w.color & 0xffffff, opacity: w.opacity, filled: w.filled });
  }
  return out;
}

/**
 * The PIN screen for a recorded interface: in the main modal of the top level it was drawn in (the first of
 * the game's top levels in `order`), else centred on the canvas. Null when the cache lacks the PIN's layout
 * (fetched only for a replay that shows it).
 */
export function pinScreen(cache: ReplayCache, order: readonly number[], canvas: readonly [number, number]): SideItem[] | null {
  const top = order.find((g) => TOP_LEVELS.includes(g));
  let modal: Rect | null = null;
  try {
    if (top !== undefined) modal = modalRect(cache.interfaceWidgets(top), canvas);
  } catch {
    // Not fetched: centred on the canvas instead.
  }
  try {
    return pinItems(cache.interfaceWidgets(PIN_GROUP), modal ?? { x: (canvas[0] - MODAL_W) >> 1, y: (canvas[1] - MODAL_H) >> 1, w: MODAL_W, h: MODAL_H });
  } catch {
    return null;
  }
}
