/**
 * What the client draws over its interface for the mouse (newer recordings, `ix`): the right-click menu,
 * the mouseover text in the top-left corner, the item selected to use (outlined white) and the item being
 * dragged (under the mouse, half see-through). Composed at 1x in the client's interface pixels.
 *
 * The menu is the client's own (not RuneLite's): a 0x5d5447 box, a black title bar with "Choose Option",
 * a black frame round the options, one 15-pixel row each in the bold font, white, the one under the mouse
 * yellow. Sized as the client sizes it: its widest text plus 8 across, 15 a row plus 22 down.
 *
 * A row that opens a sub-menu ("Teleport" on a Giantsoul amulet) ends in a small arrow, and its sub-menu
 * shows beside it in the same style (newer recordings, `sub`): the client's own box, the title bar only
 * when the box has room for one. Without the client's box it goes right of the row, else left.
 */
import type { HudFrame, HudLayout, HudRegion } from './draw';
import { FONT } from './plan';
import { Surface } from './surface';
import type { GlyphFont } from './font';
import type { HudInteract } from './state';
import { onRecordedInterface } from './modern';
import { CLASSIC_CLIENT, CLASSIC_VIEW } from '../clientFrame';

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

/** The title bar and frame above the first row: a sub-menu without the title starts its rows 4 down. */
const TITLED_TOP = 19;

/** The row (0 the top entry) under the mouse, or -1. `top`: the first row's top in the box. */
export function menuRowAt(menu: { x: number; y: number }, w: number, rows: number, mx: number, my: number, top = TITLED_TOP): number {
  if (mx <= menu.x || mx >= menu.x + w) return -1;
  for (let i = 0; i < rows; i++) {
    const base = menu.y + top + 12 + i * ROW_H;
    if (my > base - 13 && my < base + 3) return i;
  }
  return -1;
}

/** The mouseover text: the top entry, and "/ N more options" past the top one and Cancel. Null when it shows none. */
export function mouseoverText(ix: HudInteract): string | null {
  if (ix.menu || !ix.top || ix.count < 2) return null;
  return entryText(ix.top) + (ix.count > 2 ? `<col=ffffff> / ${ix.count - 2} more options` : '');
}

/**
 * Whether a recorded point (client pixels) is on the interface: the layout's own test, else (a recorded
 * interface) off the game view (the fixed client's frame) or on the resizable layout's panels, minimap or chat.
 */
export function onInterfaceAt(layout: HudLayout, frame: HudFrame, x: number, y: number): boolean {
  if (layout.onInterface) return layout.onInterface(x, y);
  const c = frame.state.ui?.canvas;
  if (c && c[0] === CLASSIC_CLIENT[0] && c[1] === CLASSIC_CLIENT[1]) {
    const v = CLASSIC_VIEW;
    return x < v.x || y < v.y || x >= v.x + v.w || y >= v.y + v.h;
  }
  return onRecordedInterface(layout.recordedModern ?? null, x, y) || onChatButtons(frame, x, y);
}

/** The chatbox's button row as recorded (sprite 1018 in interface 162): interface whether the chatbox is open or closed, in any layout. */
const CHAT_BUTTON_ROW = 1018;
const CHAT_GROUP = 162;
function onChatButtons(frame: HudFrame, x: number, y: number): boolean {
  const row = frame.state.side?.get(CHAT_GROUP)?.find((it) => it.k === 'sprite' && it.sprite === CHAT_BUTTON_ROW);
  return !!row && row.k === 'sprite' && x >= row.x && y >= row.y && x < row.x + row.w && y < row.y + row.h;
}

/**
 * The recorded mouse where it still means something: always with the player's own camera; with the
 * viewer's own camera (`free`) only over the interface, which looks the same from any camera. Over the
 * game view the scene under it has moved, so the mouse, and what follows it (the mouseover text, the
 * tooltip, the item dragged), are left out.
 */
export function shownMouse(layout: HudLayout, frame: HudFrame): { x: number; y: number } | null {
  const p = layout.world?.pointer;
  if (!p || p.x < 0) return null;
  return !p.free || onInterfaceAt(layout, frame, p.x, p.y) ? p : null;
}

/** The regions for the frame's interact state, in interface pixels (drawHud maps them to the canvas). */
export function interactRegions(frame: HudFrame, layout: HudLayout): HudRegion[] {
  const ix = frame.interact;
  if (!ix) return [];
  const a = layout.assets;
  const out: HudRegion[] = [];
  // The mouse where it means something (shownMouse); with the viewer's own camera what it pointed at in the scene has moved.
  const p = shownMouse(layout, frame);
  const free = !!layout.world?.pointer?.free;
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
  // The mouseover text names what is under the mouse: not shown once the mouse over the scene is left out.
  const text = free && !p ? null : mouseoverText(ix);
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
    const sub = ix.sub;
    const size = menuSize(f, ix.menu.entries);
    // The client's width when recorded (it leaves room for a sub-menu's arrow), never narrower than the text.
    const w = Math.min(cw, Math.max(size.w, sub?.width ?? 0));
    const h = Math.min(ch, size.h);
    // The client opens the menu centred across the mouse, its top at it. Opened over the scene, its
    // options were for what lay under the mouse there: with the viewer's own camera that has moved.
    if (free && !onInterfaceAt(layout, frame, ix.menu.x + (w >> 1), ix.menu.y)) return out;
    const so = sub?.open && sub.open.entries.length && sub.rows.includes(sub.open.row) ? sub.open : null;
    const box = so ? subMenuBox(f, so, ix.menu, w, cw, ch) : null;
    const subHover = so && box && p ? menuRowAt(box, box.w, so.entries.length, p.x, p.y, box.top) : -1;
    // The row whose sub-menu shows stays lit while the mouse is off the menu's other rows.
    let hover = p ? menuRowAt(ix.menu, w, ix.menu.entries.length, p.x, p.y) : -1;
    if (hover < 0 && so) hover = so.row;
    const m = drawn.get(ix);
    if (m && m.hover === hover) out.push({ x: ix.menu.x, y: ix.menu.y, surface: m.sf });
    else {
      const sf = menuSurface(f, w, h, ix.menu.entries, hover, TITLED_TOP, sub?.rows);
      drawn.set(ix, { hover, sf });
      out.push({ x: ix.menu.x, y: ix.menu.y, surface: sf });
    }
    if (so && box) {
      const sm = drawnSub.get(so);
      if (sm && sm.hover === subHover) out.push({ x: box.x, y: box.y, surface: sm.sf });
      else {
        const sf = menuSurface(f, box.w, box.h, so.entries, subHover, box.top);
        drawnSub.set(so, { hover: subHover, sf });
        out.push({ x: box.x, y: box.y, surface: sf });
      }
    }
  }
  return out;
}

/** The last sub-menu surface drawn for each sample, with that row hovered (-1 none). */
const drawnSub = new WeakMap<object, { hover: number; sf: Surface }>();

/** One menu box: the frame, the title bar when the rows start below one, each row (hovered yellow), arrows on `arrows` rows. */
function menuSurface(f: GlyphFont, w: number, h: number, entries: readonly (readonly [string, string])[], hover: number, top: number, arrows?: readonly number[]): Surface {
  const sf = new Surface(w, h);
  sf.fillRect(0, 0, w, h, MENU_BACKGROUND);
  if (top >= TITLED_TOP) {
    sf.fillRect(1, 1, w - 2, 16, 0x000000);
    f.drawTagged(sf, TITLE, 3, 14, MENU_BACKGROUND, -1);
  }
  const y0 = Math.max(1, top - 1);
  sf.fillRect(1, y0, w - 2, 1, 0x000000);
  sf.fillRect(1, h - 2, w - 2, 1, 0x000000);
  sf.fillRect(1, y0, 1, h - 1 - y0, 0x000000);
  sf.fillRect(w - 2, y0, 1, h - 1 - y0, 0x000000);
  entries.forEach((e, i) => {
    const colour = i === hover ? 0xffff00 : 0xffffff;
    const base = top + 12 + i * ROW_H;
    f.drawTagged(sf, entryText(e), 3, base, colour, 0x000000);
    // The arrow: a small triangle pointing right, its shadow under it as the text's.
    if (arrows?.includes(i))
      for (let k = 0; k < 4; k++) {
        sf.fillRect(w - 9 + k + 1, base - 8 + k + 1, 1, 7 - 2 * k, 0x000000);
        sf.fillRect(w - 9 + k, base - 8 + k, 1, 7 - 2 * k, colour);
      }
  });
  return sf;
}

/**
 * Where the sub-menu shows: the client's box when it gave one (kept on the canvas), its rows starting under a
 * title bar only when its height leaves room for one. Else sized like a menu without the title, beside its row:
 * right of the menu, or left when it wouldn't fit.
 */
export function subMenuBox(
  f: Pick<GlyphFont, 'taggedWidth'>,
  so: NonNullable<NonNullable<HudInteract['sub']>['open']>,
  menu: { x: number; y: number },
  menuW: number,
  cw: number,
  ch: number,
): { x: number; y: number; w: number; h: number; top: number } {
  const n = so.entries.length;
  let w = so.w;
  let h = so.h;
  let x = so.x;
  let y = so.y;
  if (!(w > 0 && h >= n * ROW_H)) {
    w = 0;
    for (const e of so.entries) w = Math.max(w, f.taggedWidth(entryText(e)));
    w += 8;
    h = n * ROW_H + 7;
    x = menu.x + menuW + w <= cw ? menu.x + menuW : menu.x - w;
    y = menu.y + TITLED_TOP + so.row * ROW_H - 4;
  }
  w = Math.min(cw, w);
  h = Math.min(ch, h);
  x = Math.max(0, Math.min(cw - w, x));
  y = Math.max(0, Math.min(ch - h, y));
  return { x, y, w, h, top: Math.max(4, h - 3 - n * ROW_H) };
}
