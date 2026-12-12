/**
 * RuneLite's Mouse Tooltips (MouseHighlightOverlay) as drawn by its TooltipOverlay: the top menu entry
 * ("Attack Kephri (level-627)") in a box by the mouse, over the interface (ABOVE_WIDGETS), under the
 * cursor. The box is the overlay background with its two border strokes, 4 pixels round the text; the
 * text white, <col=..> runs in their colour, with the black shadow; under the cursor by 24 (or above it),
 * kept on the canvas. Adapted from RuneLite (BSD-2-Clause, see THIRD_PARTY_NOTICES.md).
 *
 * Not recorded, so not followed: the entry's menu action (RuneLite leaves out right-click-only actions,
 * and interface entries when "Interface tooltips" is off; the replay has only the text) and the game's
 * own tooltip timers. The layout is pure; the box is drawn onto a HUD surface.
 */
import { Surface } from '../hud/surface';
import type { Argb, MouseTooltips, RuneLiteLook } from './parse';

/** TooltipOverlay: below the cursor by this much. */
export const UNDER_OFFSET = 24;
/** TooltipComponent: padding round the text. */
const OFFSET = 4;
/** RuneScape Small (the default tooltip font) as RuneLite measures it: line height 12, descent 1. */
const LINE = 12;
const DESCENT = 1;

/** What Mouse Tooltips shows for the top menu entry [option, target] (null: nothing). */
export function mouseTooltipText(m: MouseTooltips | null, top: readonly [string, string] | null, menuOpen: boolean): string | null {
  if (!m || menuOpen || !top) return null;
  const [option, target] = top;
  if (!option) return null;
  if (option === 'Walk here' || option === 'Cancel' || option === 'Continue') return null;
  if (option === 'Move' && target.includes('Sliding piece')) return null;
  return target ? `${option} ${target}` : option;
}

/** The tooltip's box on the canvas for a text `w` wide in `lines` lines, the mouse at (mx, my). */
export function tooltipBox(w: number, lines: number, mx: number, my: number, canvas: readonly [number, number], above: boolean): { x: number; y: number; w: number; h: number } {
  const bw = w + OFFSET * 2;
  const bh = lines * LINE + OFFSET * 2;
  // TooltipOverlay keeps last frame's size (the same tooltip: this one's) plus its 2 px padding below.
  const x = Math.min(canvas[0] - bw, mx);
  const y = above ? Math.max(0, my - (bh + 2)) : Math.min(canvas[1] - (bh + 2), my + UNDER_OFFSET);
  return { x, y, w: bw, h: bh };
}

/** The font a tooltip box needs: widths with markup, and markup drawn with a shadow. */
export interface TooltipFont {
  taggedWidth(text: string): number;
  drawTagged(s: Surface, text: string, x: number, y: number, rgb: number, shadow?: number, alpha?: number): void;
}

/** BackgroundComponent on a surface: the fill, then the outside (darker) and inside (lighter) 1 px strokes. */
export function surfaceBackground(sf: Surface, x: number, y: number, w: number, h: number, bg: Argb): void {
  const r = (bg >> 16) & 0xff;
  const g = (bg >> 8) & 0xff;
  const b = bg & 0xff;
  const a = Math.min(255, Math.trunc((bg >>> 24) * 1.4));
  const rgb = (k: number) => (Math.min(255, Math.trunc(r * k)) << 16) | (Math.min(255, Math.trunc(g * k)) << 8) | Math.min(255, Math.trunc(b * k));
  sf.fillRect(x, y, w, h, bg & 0xffffff, bg >>> 24);
  const frame = (fx: number, fy: number, fw: number, fh: number, c: number) => {
    sf.fillRect(fx, fy, fw + 1, 1, c, a);
    sf.fillRect(fx, fy + fh, fw + 1, 1, c, a);
    sf.fillRect(fx, fy + 1, 1, fh - 1, c, a);
    sf.fillRect(fx + fw, fy + 1, 1, fh - 1, c, a);
  };
  // Java's draw(Rectangle) covers width + 1 pixels: outside w - 1 wide, inside w - 3 from 1 in.
  frame(x, y, w - 1, h - 1, rgb(0.8));
  frame(x + 1, y + 1, w - 3, h - 3, rgb(1.2));
}

/** TooltipOverlay: the gap under each tooltip of a stack. */
const PADDING = 2;

/** TooltipComponent's lines: split at each break, trailing empty lines dropped (Java's split). */
export function tooltipLines(text: string): string[] {
  const lines = text.split(/<\/?br>/);
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * Where TooltipOverlay puts a stack of tooltips (each `[width, lines]` of text): one under another, 2 px
 * apart, all from one corner by the mouse, the stack kept on the canvas. Each box's top-left, relative
 * to the stack's, and the stack's place.
 */
export function tooltipStack(texts: readonly (readonly [number, number])[], mx: number, my: number, canvas: readonly [number, number], above: boolean): { x: number; y: number; boxes: { y: number; w: number; h: number }[]; w: number; h: number } {
  let w = 0;
  let h = 0;
  const boxes = texts.map(([tw, n]) => {
    const b = { y: h, w: tw + OFFSET * 2, h: n * LINE + OFFSET * 2 };
    h += b.h + PADDING;
    w = Math.max(w, b.w);
    return b;
  });
  const x = Math.min(canvas[0] - w, mx);
  const y = above ? Math.max(0, my - h) : Math.min(canvas[1] - h, my + UNDER_OFFSET);
  return { x, y, boxes, w, h: h - PADDING };
}

/**
 * The tooltips under the mouse as one surface and where it goes on the canvas, or null when none shows:
 * Mouse Tooltips' box first, then any `extra` tooltips other plugins add (Item Stats), stacked below.
 */
export function mouseTooltipRegion(
  f: TooltipFont,
  m: MouseTooltips | null,
  look: RuneLiteLook,
  top: readonly [string, string] | null,
  menuOpen: boolean,
  mouse: { x: number; y: number } | null,
  canvas: readonly [number, number],
  extra: readonly string[] = [],
): { x: number; y: number; surface: Surface } | null {
  if (!mouse || mouse.x < 0) return null;
  const text = mouseTooltipText(m, top, menuOpen);
  const all = [...(text ? [text.split(/<\/?br>/).slice(0, 8)] : []), ...extra.map(tooltipLines).filter((l) => l.length)];
  if (!all.length) return null;
  const widths = all.map((lines) => Math.min(canvas[0], Math.max(...lines.map((l) => f.taggedWidth(l)))));
  const st = tooltipStack(all.map((l, i) => [widths[i], l.length] as const), mouse.x, mouse.y, canvas, look.tooltipAbove);
  const sf = new Surface(st.w, st.h);
  all.forEach((lines, i) => {
    const b = st.boxes[i];
    surfaceBackground(sf, 0, b.y, b.w, b.h, look.background);
    lines.forEach((l, j) => f.drawTagged(sf, l, OFFSET, b.y + OFFSET + (j + 1) * LINE - DESCENT, 0xffffff, 0x000000));
  });
  return { x: st.x, y: st.y, surface: sf };
}
