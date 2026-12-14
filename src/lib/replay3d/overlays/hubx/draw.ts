/**
 * RuneLite's overlay components as the hub plugins use them, in game pixels: PanelComponent with
 * LineComponents (wrapped to the panel's width), BackgroundComponent's two strokes, TextComponent's
 * shadowed text. Layout halves are pure (a measure function in); drawing takes a 2D context.
 */
import { css, type Argb } from '../parse';
import type { OverlayWorld } from '../paint';

/** ComponentConstants. */
export const STANDARD_BORDER = 4;
export const STANDARD_WIDTH = 129;

/** FontMetrics.getHeight of RuneLite's fonts, by the game font standing in (small, plain, bold). */
const LINE_HEIGHT: Record<number, number> = { 494: 12, 495: 16, 496: 16 };
export const lineHeight = (font: number) => LINE_HEIGHT[font] ?? 16;

export type Measure = (s: string) => number;

/** A text's advance in a game font (tags removed), or a rough stand-in before the fonts load. */
export function measureWith(world: Pick<OverlayWorld, 'text'>, font: number): Measure {
  return (s) => {
    const t = s.replace(/<[^>]*>/g, '');
    if (!t) return 0;
    return world.text?.(font, t, 0xffffff)?.width ?? Math.round(t.length * (font === 494 ? 5 : 6));
  };
}

/** LineComponent.lineBreakText: words onto lines no wider than `max` (a word wider than it keeps a line). */
export function lineBreak(text: string, max: number, measure: Measure): string[] {
  const words = text.split(' ');
  if (!words.length) return [];
  const lines = [words[0]];
  let left = max - measure(words[0]);
  const space = measure(' ');
  for (let i = 1; i < words.length; i++) {
    const len = measure(words[i]);
    if (len + space > left) {
      lines.push(words[i]);
      left = max - len;
    } else {
      lines[lines.length - 1] += ' ' + words[i];
      left -= space + len;
    }
  }
  return lines;
}

export interface PanelLine {
  left: string;
  right?: string;
  leftColour?: Argb;
  rightColour?: Argb;
}

export interface PanelLayout {
  w: number;
  h: number;
  /** Each line's text, x (from the panel's left) and baseline (from its top), wrapped as LineComponent wraps. */
  texts: { text: string; x: number; y: number; colour: Argb }[];
}

const WHITE = 0xffffffff;

/**
 * A vertical PanelComponent of LineComponents (border 4, no gap), its preferred width `width`: each
 * line is that wide less the borders, wrapping when its two sides don't fit.
 */
export function panelLayout(lines: readonly PanelLine[], width: number, font: number, measure: Measure): PanelLayout {
  const fm = lineHeight(font);
  const inner = width - 2 * STANDARD_BORDER;
  const texts: PanelLayout['texts'] = [];
  let y = STANDARD_BORDER;
  let maxW = 0;
  for (const l of lines) {
    const left = l.left ?? '';
    const right = l.right ?? '';
    const lw = measure(left);
    const rw = measure(right);
    let baseline = y + fm;
    if (inner < lw + rw) {
      const rightSmall = right ? Math.trunc(inner / 3) : 0;
      const ls = lineBreak(left, inner - rightSmall, measure);
      const rs = right ? lineBreak(right, rightSmall, measure) : [];
      const n = Math.max(ls.length, rs.length);
      for (let i = 0; i < n; i++) {
        if (i < ls.length) texts.push({ text: ls[i], x: STANDARD_BORDER, y: baseline, colour: l.leftColour ?? WHITE });
        if (i < rs.length) texts.push({ text: rs[i], x: STANDARD_BORDER + inner - measure(rs[i]), y: baseline, colour: l.rightColour ?? WHITE });
        baseline += fm;
      }
      y += n * fm;
    } else {
      if (left) texts.push({ text: left, x: STANDARD_BORDER, y: baseline, colour: l.leftColour ?? WHITE });
      if (right) texts.push({ text: right, x: STANDARD_BORDER + inner - rw, y: baseline, colour: l.rightColour ?? WHITE });
      y += fm;
    }
    // LineComponent reports its preferred width whatever its text.
    maxW = Math.max(maxW, inner);
  }
  return { w: maxW + 2 * STANDARD_BORDER, h: y + STANDARD_BORDER, texts };
}

/** BackgroundComponent: the fill, a darker outside stroke and a lighter inside one (alpha x1.4 each). */
export function panelBackground(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, bg: Argb): void {
  const [r, g, b, a] = [(bg >> 16) & 0xff, (bg >> 8) & 0xff, bg & 0xff, bg >>> 24];
  const k = (v: number, f: number) => Math.min(255, Math.trunc(v * f));
  c.fillStyle = css(bg);
  c.fillRect(x, y, w, h);
  c.lineWidth = 1;
  // Graphics2D.draw(Rectangle(w - 1, h - 1)) covers w x h pixels: strokes centred on the half pixel.
  c.strokeStyle = `rgba(${k(r, 0.8)},${k(g, 0.8)},${k(b, 0.8)},${k(a, 1.4) / 255})`;
  c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  c.strokeStyle = `rgba(${k(r, 1.2)},${k(g, 1.2)},${k(b, 1.2)},${k(a, 1.4) / 255})`;
  c.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
}

/**
 * TextComponent: black shadow 1 px down-right (or a 1 px outline), then the text. `y` is the baseline. The game-font
 * image already carries the shadow (OverlayWorld.text), so it is drawn once as it is: one shadow, not a second one
 * a pixel further. An outline is drawn from shadowless images: four black copies, then the colour.
 */
export function shadowText(c: CanvasRenderingContext2D, world: Pick<OverlayWorld, 'text'>, font: number, text: string, x: number, y: number, colour: Argb, outline = false): void {
  if (!text) return;
  const rgb = colour & 0xffffff;
  const img = world.text?.(font, text, rgb, outline);
  const shade = outline ? world.text?.(font, text, 0, true) : img;
  const alpha = (colour >>> 24) / 255;
  if (img && shade) {
    c.save();
    c.globalAlpha *= alpha;
    if (outline) for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) c.drawImage(shade.img, x + dx, y + dy - shade.ascent);
    c.drawImage(img.img, x, y - img.ascent);
    c.restore();
    return;
  }
  c.save();
  c.font = `${font === 494 ? 11 : 13}px Arial, sans-serif`;
  c.fillStyle = '#000';
  c.fillText(text, x + 1, y + 1);
  c.fillStyle = css(colour);
  c.fillText(text, x, y);
  c.restore();
}

/** A laid-out panel drawn: its background, then its lines. */
export function drawPanel(c: CanvasRenderingContext2D, world: Pick<OverlayWorld, 'text'>, font: number, p: PanelLayout, x: number, y: number, bg: Argb | null): void {
  if (bg != null) panelBackground(c, x, y, p.w, p.h, bg);
  for (const t of p.texts) shadowText(c, world, font, t.text, x + t.x, y + t.y, t.colour);
}
