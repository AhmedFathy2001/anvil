/**
 * RuneLite's panel overlays at the corners of the game view, laid out as its OverlayRenderer lays them:
 * each snap corner (top left: 5 in and 20 down from the viewport's corner) takes its overlays in
 * priority order (highest first), each at the corner and the corner then moved past it by 2 pixels.
 * The game interfaces RuneLite manages as overlays (WidgetOverlay: the ToA, ToB, CoX and other raid
 * huds) come first at top left, where the client drew them, so Opponent Information and the info boxes
 * stack under them. An overlay the player dragged somewhere stays there and moves no corner.
 *
 * Info boxes are drawn as InfoBoxOverlay and InfoBoxComponent draw them: a panel wrapping after four
 * boxes (its preferred size, or the size the player gave it), each box the overlay background with
 * its two border strokes, the image centred (scaled down when bigger than the box) and its text along
 * the bottom with a shadow (or an outline). Adapted from RuneLite (BSD-2-Clause, see
 * THIRD_PARTY_NOTICES.md). Layout is pure; drawing takes a 2D context in canvas pixels.
 */
import type { Argb, CanvasRect, InfoBoxShown, OverlayPlace, OverlaySnap, RuneLiteLook } from './parse';
import { css } from './parse';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** OverlayRenderer: the corner insets and the gap between stacked overlays. */
export const BORDER = 5;
export const BORDER_TOP = BORDER + 15;
export const PADDING = 2;
/** Overlay priorities (Overlay.PRIORITY_*): WidgetOverlay, Opponent Information; info boxes keep the default. */
export const PRIORITY_HIGHEST = 1;
export const PRIORITY_HIGH = 0.75;
export const PRIORITY_DEFAULT = 0.25;

/** An overlay to place: its name (where the player's place for it is stored), corner, priority and size. */
export interface PanelOverlay {
  name: string;
  position: OverlaySnap;
  priority: number;
  w: number;
  h: number;
}

/** The chatbox's message area (InterfaceID.Chatbox.CHATAREA, 162:34) on the canvas, and whether it is hidden (closed). */
export interface ChatArea extends CanvasRect {
  hidden: boolean;
}

/**
 * The snap corners for a viewport on the canvas (OverlayRenderer.buildSnapCorners). Resizable, with the
 * chat area known: ABOVE_CHATBOX_RIGHT is at the chat area's right edge, and with the chatbox closed
 * it and BOTTOM_LEFT drop by the chat area's height. Without it the chatbox is taken as shown, and
 * ABOVE_CHATBOX_RIGHT as BOTTOM_RIGHT.
 */
export function snapCorners(vp: CanvasRect, canvasW: number, resized: boolean, chat?: ChatArea): Record<OverlaySnap, [number, number]> {
  const topLeft: [number, number] = [vp.x + BORDER, vp.y + BORDER_TOP];
  const topCenter: [number, number] = [vp.x + Math.trunc(vp.w / 2), vp.y + BORDER];
  const topRight: [number, number] = [vp.x + vp.w - BORDER, topCenter[1]];
  const bottomLeft: [number, number] = [topLeft[0], vp.y + vp.h - BORDER];
  const bottomRight: [number, number] = [topRight[0], bottomLeft[1]];
  if (resized && chat?.hidden) bottomLeft[1] += chat.h;
  return {
    TOP_LEFT: topLeft,
    TOP_CENTER: topCenter,
    TOP_RIGHT: topRight,
    BOTTOM_LEFT: bottomLeft,
    BOTTOM_RIGHT: bottomRight,
    ABOVE_CHATBOX_RIGHT: resized && chat ? [vp.x + chat.w - BORDER, bottomLeft[1]] : [...bottomRight],
    CANVAS_TOP_RIGHT: resized ? [canvasW, 0] : topRight,
  };
}

/** Resizable classic (interface 161): its side panel's width and its chatbox's height (tab buttons included), and the chat area's size. */
const CLASSIC_SIDE_W = 250;
const CLASSIC_CHATBOX_H = 165;
const CHAT_AREA_W = 519;
const CHAT_AREA_H = 142;

/**
 * Where RuneLite snaps overlays in the resizable classic layout: its viewport layer (HUD_CONTAINER_FRONT)
 * is the game view left of the side panel and above the chatbox, and the chat area sits at the bottom
 * left over the chatbox's tab buttons.
 */
export function classicSnapView(canvas: readonly [number, number], chatHidden: boolean): { vp: CanvasRect; chat: ChatArea } {
  const [w, h] = canvas;
  const vp = { x: 0, y: 0, w: Math.max(0, w - CLASSIC_SIDE_W), h: Math.max(0, h - CLASSIC_CHATBOX_H) };
  return { vp, chat: { x: 0, y: vp.h, w: CHAT_AREA_W, h: CHAT_AREA_H, hidden: chatHidden } };
}

/** OverlayUtil.transformPosition: the overlay's corner from the snap corner. */
function transform(p: OverlaySnap, w: number, h: number): [number, number] {
  switch (p) {
    case 'TOP_CENTER':
      return [-Math.trunc(w / 2), 0];
    case 'BOTTOM_LEFT':
      return [0, -h];
    case 'BOTTOM_RIGHT':
    case 'ABOVE_CHATBOX_RIGHT':
      return [-w, -h];
    case 'CANVAS_TOP_RIGHT':
    case 'TOP_RIGHT':
      return [-w, 0];
    default:
      return [0, 0];
  }
}

/** OverlayUtil.shiftSnapCorner. */
function shift(p: OverlaySnap, corner: [number, number], b: CanvasRect): void {
  switch (p) {
    case 'BOTTOM_LEFT':
      corner[0] = Math.max(corner[0], b.x + b.w + PADDING);
      break;
    case 'BOTTOM_RIGHT':
      corner[0] = Math.min(corner[0], b.x - PADDING);
      break;
    case 'ABOVE_CHATBOX_RIGHT':
      corner[1] = Math.min(corner[1], b.y - PADDING);
      break;
    default:
      corner[1] = Math.max(corner[1], b.y + b.h + PADDING);
  }
}

/**
 * A moved overlay's place on the canvas (OverlayManager.convertOriginToAbsolute) when measured from the
 * canvas's sides or centre; from the HUD container or chatbox (not recorded) it is taken as it stands.
 */
function fromOrigin(loc: readonly [number, number], p: { originX?: string; originY?: string }, canvas: readonly [number, number]): [number, number] {
  const x = p.originX === 'RIGHT' ? canvas[0] + loc[0] : p.originX === 'CENTER' ? Math.trunc(canvas[0] / 2) + loc[0] : loc[0];
  const y = p.originY === 'BOTTOM' ? canvas[1] + loc[1] : p.originY === 'CENTER' ? Math.trunc(canvas[1] / 2) + loc[1] : loc[1];
  return [x, y];
}

/**
 * Where each overlay's top-left lands (null for one with no size). `widgets` are the TOP_LEFT game
 * interfaces as drawn (priority highest, never moved here); `canvas` clamps what would fall off it.
 */
export function placeOverlays(
  vp: CanvasRect,
  canvas: readonly [number, number],
  resized: boolean,
  widgets: readonly CanvasRect[],
  overlays: readonly PanelOverlay[],
  places: ReadonlyMap<string, OverlayPlace>,
  /** The chat area (resizable), for ABOVE_CHATBOX_RIGHT and a closed chatbox. */
  chat?: ChatArea,
): ([number, number] | null)[] {
  const corners = snapCorners(vp, canvas[0], resized, chat);
  // Copies: overlays move them as they are placed.
  const at = new Map<OverlaySnap, [number, number]>();
  const corner = (p: OverlaySnap) => at.get(p) ?? (at.set(p, [...corners[p]] as [number, number]), at.get(p)!);
  for (const w of widgets) {
    const p = (w as { position?: OverlaySnap }).position ?? 'TOP_LEFT';
    if (w.w + w.h > 0) shift(p, corner(p), w);
  }
  // Higher priority first, ties in the order given (OverlayManager's sort is stable).
  const order = overlays.map((o, i) => ({ o, i, pos: places.get(o.name)?.position ?? o.position })).sort((a, b) => b.o.priority - a.o.priority || a.i - b.i);
  const out: ([number, number] | null)[] = overlays.map(() => null);
  const clamp = (x: number, y: number, w: number, h: number): [number, number] => [Math.max(0, Math.min(x, canvas[0] - w)), Math.max(0, Math.min(y, canvas[1] - h))];
  for (const { o, i, pos } of order) {
    if (o.w <= 0 || o.h <= 0) continue;
    const place = places.get(o.name);
    const loc = place?.location ? fromOrigin(place.location, place, canvas) : null;
    if (loc) {
      out[i] = clamp(loc[0], loc[1], o.w, o.h);
      continue;
    }
    const c = corner(pos);
    const [tx, ty] = transform(pos, o.w, o.h);
    const p = clamp(c[0] + tx, c[1] + ty, o.w, o.h);
    out[i] = p;
    shift(pos, c, { x: p[0], y: p[1], w: o.w, h: o.h });
  }
  return out;
}

/** InfoBoxOverlay's gap between boxes and the boxes a row (or column) holds before it wraps. */
const GAP = 1;
const WRAP = 4;
/** InfoBoxComponent: the text's baseline above the box's bottom, and the size below which it writes small. */
const SEPARATOR = 3;
const SMALL_BELOW = 32;

/** The boxes' places in their panel and the panel's size (PanelComponent with wrapping, no border). */
export function infoBoxLayout(count: number, size: number, vertical: boolean, preferred: [number, number] | null): { at: [number, number][]; w: number; h: number } {
  const pref = preferred ?? [WRAP * (size + GAP), WRAP * (size + GAP)];
  const at: [number, number][] = [];
  let width = 0;
  let height = 0;
  let x = 0;
  let y = 0;
  let totalW = 0;
  let totalH = 0;
  for (let i = 0; i < count; i++) {
    at.push([x, y]);
    if (vertical) {
      height += size + GAP;
      y = height;
      width = Math.max(width, size);
    } else {
      width += size + GAP;
      x = width;
      height = Math.max(height, size);
    }
    totalW = Math.max(totalW, width);
    totalH = Math.max(totalH, height);
    if (vertical && pref[1] > 0 && height >= pref[1]) {
      height = 0;
      y = 0;
      x += size + GAP;
      width += size + GAP;
    } else if (!vertical && pref[0] > 0 && width >= pref[0]) {
      width = 0;
      x = 0;
      y += size + GAP;
      height += size + GAP;
    }
  }
  if (count) {
    if (vertical) totalH -= GAP;
    else totalW -= GAP;
  }
  return { at, w: totalW, h: totalH };
}

/** The size an info box's image is drawn at (InfoBoxManager.updateInfoBoxImage: scaled down to fit, never up). */
export function infoBoxImageSize(w: number, h: number, size: number): [number, number] {
  const box = Math.max(2, size);
  if (box >= w && box >= h) return [w, h];
  const k = Math.min(box / w, box / h);
  return [Math.trunc(w * k), Math.trunc(h * k)];
}

/** BackgroundComponent's two strokes for a background colour: outside (darker) and inside (lighter). */
export function backgroundStrokes(bg: Argb): [string, string] {
  const r = (bg >> 16) & 0xff;
  const g = (bg >> 8) & 0xff;
  const b = bg & 0xff;
  const a = Math.min(255, Math.trunc((bg >>> 24) * 1.4));
  const out = `rgba(${Math.trunc(r * 0.8)},${Math.trunc(g * 0.8)},${Math.trunc(b * 0.8)},${a / 255})`;
  const ins = `rgba(${Math.min(255, Math.trunc(r * 1.2))},${Math.min(255, Math.trunc(g * 1.2))},${Math.min(255, Math.trunc(b * 1.2))},${a / 255})`;
  return [out, ins];
}

/** BackgroundComponent: the fill, then the outside and inside strokes (1 pixel, Java's draw(Rectangle)). */
export function drawBackground(c: Ctx2D, x: number, y: number, w: number, h: number, bg: Argb): void {
  const [out, ins] = backgroundStrokes(bg);
  c.fillStyle = css(bg);
  c.fillRect(x, y, w, h);
  c.lineWidth = 1;
  c.strokeStyle = out;
  c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  c.strokeStyle = ins;
  c.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
}

/** A line of text in a game font: the image (with the black shadow), its baseline row and advance width; null when not at hand. */
export type TextOf = (font: number, text: string, rgb: number, plain?: boolean) => { img: CanvasImageSource & { width: number; height: number }; ascent: number; width: number } | null;

/** Text as RuneLite's TextComponent writes it at a baseline: a shadow down-right (in the image) or a black outline, then the colour. */
export function drawText(c: Ctx2D, textOf: TextOf, font: number, s: string, x: number, baseline: number, colour: Argb, outline: boolean): number {
  // The image carries the shadow; an outlined line has none (RuneLite draws the outline instead).
  const t = textOf(font, s, colour & 0xffffff, outline);
  if (!t) return 0;
  if (outline) {
    const k = textOf(font, s, 0, true);
    if (k) for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) c.drawImage(k.img, x + dx, baseline + dy - k.ascent);
  }
  c.drawImage(t.img, x, baseline - t.ascent);
  return t.width;
}

/** The infobox panel's size for the boxes shown (no boxes: 0 by 0). */
export function infoBoxPanelSize(n: number, look: RuneLiteLook, place: OverlayPlace | undefined): { w: number; h: number; at: [number, number][] } {
  return infoBoxLayout(n, look.infoBoxSize, look.infoBoxVertical, place?.size ?? null);
}

/** Draws the info boxes (their images by key, null while not decoded) with the panel's top-left at (x, y), canvas pixels. */
export function drawInfoBoxes(
  c: Ctx2D,
  boxes: readonly InfoBoxShown[],
  at: readonly [number, number][],
  x: number,
  y: number,
  look: RuneLiteLook,
  /** A box's image by its key (`ibi`), else what its name falls back to (infoBoxFallback), else null. */
  image: (key: string, name: string) => (CanvasImageSource & { width: number; height: number }) | null,
  textOf: TextOf,
  smallFont: number,
): void {
  const size = look.infoBoxSize;
  const font = size < SMALL_BELOW ? smallFont : look.infoBoxFont;
  c.save();
  c.imageSmoothingEnabled = false;
  for (let i = 0; i < boxes.length && i < at.length; i++) {
    const b = boxes[i];
    const bx = x + at[i][0];
    const by = y + at[i][1];
    drawBackground(c, bx, by, size, size, look.background);
    const img = image(b.image, b.name);
    if (img) {
      const [w, h] = infoBoxImageSize(img.width, img.height, size);
      c.imageSmoothingEnabled = w !== img.width;
      c.drawImage(img, bx + Math.trunc((size - w) / 2), by + Math.trunc((size - h) / 2), w, h);
      c.imageSmoothingEnabled = false;
    }
    if (b.text) {
      const t = textOf(font, b.text, 0xffffff);
      const tw = t?.width ?? 0;
      drawText(c, textOf, font, b.text, bx + Math.trunc((size - tw) / 2), by + size - SEPARATOR, b.colour, look.infoBoxOutline);
    }
  }
  c.restore();
}
