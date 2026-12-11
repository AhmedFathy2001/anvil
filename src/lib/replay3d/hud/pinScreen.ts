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
