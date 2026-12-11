/**
 * What the client draws over its interface for the mouse (newer recordings, `ix`): the right-click menu,
 * the mouseover text in the top-left corner, the item selected to use (outlined white) and the item being
 * dragged (under the mouse, half see-through). Composed at 1x in the client's interface pixels.
 *
 * The menu is the client's own (not RuneLite's): a 0x5d5447 box, a black title bar with "Choose Option",
 * a black frame round the options, one 15-pixel row each in the bold font, white, the one under the mouse
 * yellow. Sized as the client sizes it: its widest text plus 8 across, 15 a row plus 22 down.
 */
import type { HudFrame, HudLayout, HudRegion } from './draw';
import { FONT } from './plan';
import { Surface } from './surface';
import type { GlyphFont } from './font';
import type { HudInteract } from './state';

export const MENU_BACKGROUND = 0x5d5447;
const TITLE = 'Choose Option';
export const ROW_H = 15;
const DRAG_ALPHA = 128;
/** The last surface drawn for each sample: its menu with that row hovered (-1 none), or its mouseover text (-2). */
const drawn = new WeakMap<HudInteract, { hover: number; sf: Surface }>();

/** An entry's text as the menu shows it: the option, then the target when there is one. */
export const entryText = ([option, target]: readonly [string, string]) => (target ? `${option} ${target}` : option);

/** The menu's size for its entries, as the client works it out. */
export function menuSize(f: Pick<GlyphFont, 'taggedWidth'>, entries: readonly (readonly [string, string])[]): { w: number; h: number } {
  let w = f.taggedWidth(TITLE);
  for (const e of entries) w = Math.max(w, f.taggedWidth(entryText(e)));
  return { w: w + 8, h: entries.length * ROW_H + 22 };
}

/** The row (0 the top entry) under the mouse, or -1. */
export function menuRowAt(menu: { x: number; y: number }, w: number, rows: number, mx: number, my: number): number {
  if (mx <= menu.x || mx >= menu.x + w) return -1;
  for (let i = 0; i < rows; i++) {
    const base = menu.y + 31 + i * ROW_H;
    if (my > base - 13 && my < base + 3) return i;
  }
  return -1;
}

/** The mouseover text: the top entry, and "/ N more options" past the top one and Cancel. Null when it shows none. */
export function mouseoverText(ix: HudInteract): string | null {
  if (ix.menu || !ix.top || ix.count < 2) return null;
  return entryText(ix.top) + (ix.count > 2 ? `<col=ffffff> / ${ix.count - 2} more options` : '');
}

/** The regions for the frame's interact state, in interface pixels (drawHud maps them to the canvas). */
export function interactRegions(frame: HudFrame, layout: HudLayout): HudRegion[] {
  const ix = frame.interact;
  if (!ix) return [];
  const a = layout.assets;
  const out: HudRegion[] = [];
  const p = layout.world?.pointer;
  if (ix.selected) {
    const piece = [...frame.state.side.values()].flat().find((it) => it.k === 'item' && it.x === ix.selected!.x && it.y === ix.selected!.y);
    const icon = a.selectedIcon(ix.selected.id, piece && piece.k === 'item' ? piece.qty : 1);
    if (icon) {
      const sf = new Surface(icon.width, icon.height);
      sf.pixels(icon, 0, 0);
      out.push({ x: ix.selected.x, y: ix.selected.y, surface: sf });
    }
  }
  // Held, not yet dragged: faded in its slot, as the client draws the item it is about to drag.
  const h = frame.heldItem;
  if (h) {
    const icon = a.icon(h.id, Math.max(1, h.qty));
    if (icon) {
      const sf = new Surface(icon.width, icon.height);
      sf.pixels(icon, 0, 0, DRAG_ALPHA);
      out.push({ x: h.x, y: h.y, surface: sf });
    }
  }
  if (ix.dragged && p && p.x >= 0) {
    const icon = a.icon(ix.dragged.id, 1);
    if (icon) {
      const sf = new Surface(icon.width, icon.height);
      sf.pixels(icon, 0, 0, DRAG_ALPHA);
      // The client moves it with the mouse from where it was picked up: from its slot, as far as the mouse went since
      // the drag began (within the client's few pixels' dead zone of the press). Unknown, it is held by its middle.
      const grab = frame.interactSince !== undefined ? layout.world?.pointerAt?.(frame.interactSince) : null;
      if (grab && grab.x >= 0) out.push({ x: ix.dragged.x + p.x - grab.x, y: ix.dragged.y + p.y - grab.y, surface: sf });
      else out.push({ x: p.x - (icon.width >> 1), y: p.y - (icon.height >> 1), surface: sf });
    }
  }
  const f = a.font(FONT.B12);
  if (!f) return out;
  // Never bigger than the recorded canvas (replays are untrusted), drawn once per sample (and hovered row).
  const [cw, ch] = frame.state.ui?.canvas ?? [765, 503];
  const text = mouseoverText(ix);
  if (text) {
    let m = drawn.get(ix);
    if (!m || m.hover !== -2) {
      const sf = new Surface(Math.min(cw, f.taggedWidth(text) + 6), 20);
      f.drawTagged(sf, text, 4, 15, 0xffffff, 0x000000);
      drawn.set(ix, (m = { hover: -2, sf }));
    }
    out.push({ x: 0, y: 0, surface: m.sf });
  }
  if (ix.menu) {
    const size = menuSize(f, ix.menu.entries);
    const w = Math.min(cw, size.w);
    const h = Math.min(ch, size.h);
    const hover = p ? menuRowAt(ix.menu, w, ix.menu.entries.length, p.x, p.y) : -1;
    const m = drawn.get(ix);
    if (m && m.hover === hover) {
      out.push({ x: ix.menu.x, y: ix.menu.y, surface: m.sf });
      return out;
    }
    const sf = new Surface(w, h);
    sf.fillRect(0, 0, w, h, MENU_BACKGROUND);
    sf.fillRect(1, 1, w - 2, 16, 0x000000);
    sf.fillRect(1, 18, w - 2, 1, 0x000000);
    sf.fillRect(1, h - 2, w - 2, 1, 0x000000);
    sf.fillRect(1, 18, 1, h - 19, 0x000000);
    sf.fillRect(w - 2, 18, 1, h - 19, 0x000000);
    f.drawTagged(sf, TITLE, 3, 14, MENU_BACKGROUND, -1);
    ix.menu.entries.forEach((e, i) => f.drawTagged(sf, entryText(e), 3, 31 + i * ROW_H, i === hover ? 0xffff00 : 0xffffff, 0x000000));
    drawn.set(ix, { hover, sf });
    out.push({ x: ix.menu.x, y: ix.menu.y, surface: sf });
  }
  return out;
}
