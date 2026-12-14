/**
 * The client's bitmap fonts, from their glyph sprites (one sprite group of 256 frames per font,
 * indexed by Latin-1 code) and the font's metrics (index 13: each glyph's advance, then the ascent),
 * as the client spaces them. Without metrics, advances are estimated from the glyphs (left bearing
 * plus width), which runs narrow glyphs such as "1" into the next.
 */
import type { SpriteFrame } from './sprites';
import type { Surface } from './surface';

/** The game's chat message colour codes. */
const MESSAGE_CODES: Record<string, number> = { mes_hl_red: 0xef1020, red: 0xff0000, gre: 0x00ff00, blu: 0x0000ff, yel: 0xffff00, cya: 0x00ffff, mag: 0xff00ff, whi: 0xffffff, bla: 0x000000, or1: 0xffb000, or2: 0xff9040, or3: 0xff7000, gr1: 0xc0ff00, gr2: 0x80ff00, gr3: 0x40ff00, dbl: 0x000080 };

/** Characters outside Latin-1 that the game's fonts hold, at their Windows-1252 codes (the client's charset). */
const CP1252: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c,
  0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};

/**
 * A character's glyph in a font (a dash in a message is the font's dash, not a blank). A no-break
 * space (the game puts one in player names, "RIP\u00a0Base") is the space: the fonts' own slot for it
 * is empty and takes no room, so it would run the words together.
 */
export function glyphCode(c: number): number {
  if (c === 0xa0) return 0x20;
  return c < 256 ? c : (CP1252[c] ?? 0x3f);
}

/** The colour a line leaves open (`open`: the one open at its start), as a <col=> value, or null. */
function openColour(line: string, open: string | null): string | null {
  for (const m of line.matchAll(/<col=([0-9a-fA-F]{1,6})>|<\/col>/g)) open = m[1] ?? null;
  return open;
}

export class GlyphFont {
  readonly advances: Int32Array;
  /** Rows from the top of the glyph canvas to the baseline. */
  readonly ascent: number;
  /** The most any glyph reaches above the baseline, and below it (the client's maxAscent and maxDescent). */
  readonly maxAscent: number;
  readonly maxDescent: number;
  /**
   * The chat icons `<img=n>` draws (the client's mod icons: the cache's mod_icons sprites, MOD_ICONS), when
   * the font has them; an icon it lacks (RuneLite adds its own past the cache's) takes no room and draws nothing.
   */
  icon?: (n: number) => SpriteFrame | undefined;

  constructor(
    readonly glyphs: SpriteFrame[],
    metrics?: Uint8Array | null,
  ) {
    this.advances = new Int32Array(256);
    if (metrics && metrics.length >= 257) {
      for (let c = 0; c < 256; c++) this.advances[c] = metrics[c];
      this.ascent = metrics[256];
    } else this.ascent = this.estimate(glyphs);
    // As the client measures them: from the highest glyph top and the lowest glyph bottom.
    let top = Infinity;
    let bottom = -Infinity;
    for (const g of glyphs) {
      if (!g) continue;
      if (g.height && g.offsetY < top) top = g.offsetY;
      if (g.offsetY + g.height > bottom) bottom = g.offsetY + g.height;
    }
    this.maxAscent = Number.isFinite(top) ? this.ascent - top : this.ascent;
    this.maxDescent = Number.isFinite(bottom) ? Math.max(0, bottom - this.ascent) : 0;
  }

  /** Advances from the glyphs (no metrics), and the ascent. */
  private estimate(glyphs: SpriteFrame[]): number {
    for (let c = 0; c < 256; c++) {
      const g = glyphs[c];
      this.advances[c] = g && g.width ? g.offsetX + g.width : 0;
    }
    const space = Math.max(3, this.advances[0x69] + 1 /* 'i' */);
    this.advances[32] = space;
    const cap = glyphs[0x41]; // 'A'
    return cap && cap.height ? cap.offsetY + cap.height : (glyphs[0]?.canvasHeight ?? 12) - 2;
  }

  /**
   * The lines of a text component `width` x `height` as the client breaks them: at <br>, and, unless
   * the component is too short for two lines, wrapped to its width.
   */
  componentLines(text: string, width: number, height: number, lineHeight = this.ascent): string[] {
    const one = height < lineHeight + this.maxAscent + this.maxDescent && height < 2 * lineHeight;
    return this.wrapTagged(text, one ? 0 : width);
  }

  /** The baseline of a component's first line (the client's top, centre and bottom alignments; 3 spreads the lines). */
  firstBaseline(y: number, height: number, yAlign: number, lines: number, lineHeight: number): number {
    const rest = lineHeight * (lines - 1);
    if (yAlign === 0) return y + this.maxAscent;
    if (yAlign === 2) return y + height - this.maxDescent - rest;
    if (yAlign === 1 || lines === 1) return y + Math.trunc((height - this.maxAscent - this.maxDescent - rest) / 2) + this.maxAscent;
    return y + Math.max(0, Math.trunc((height - this.maxAscent - this.maxDescent - rest) / (lines + 1))) + this.maxAscent;
  }

  /**
   * Text with the client's markup: <col=rrggbb> ... </col> colours a run; <img=n> is an icon run (`img`);
   * <lt> and <gt> are the brackets themselves; other tags (<u>, <br>) are dropped; the game's message codes (@mes_hl_red@ and the like) colour what follows.
   */
  static runs(text: string, colour: number): { text: string; colour: number; img?: number }[] {
    const out: { text: string; colour: number; img?: number }[] = [];
    let c = colour;
    let last = 0;
    const re = /<col=([0-9a-fA-F]{1,6})>|<\/col>|<img=(\d{1,4})>|<(lt|gt)>|<[^>]*>|@([a-z_]+)@/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (m.index > last) out.push({ text: text.slice(last, m.index), colour: c });
      if (m[1]) c = parseInt(m[1], 16);
      else if (m[0] === '</col>') c = colour;
      else if (m[2]) out.push({ text: '', colour: c, img: Number(m[2]) });
      // The client's escapes for a bracket the text itself holds ("<lt>col=...<gt>" shows as typed).
      else if (m[3]) out.push({ text: m[3] === 'lt' ? '<' : '>', colour: c });
      else if (m[4]) c = MESSAGE_CODES[m[4]] ?? c;
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last), colour: c });
    return out;
  }

  /**
   * Markup text as the client lays it out in a text component `width` wide: split at <br>, and a line
   * that runs past the width broken at its last space (the space dropped). A colour still open at a break
   * is carried onto the next line. A word wider than the box stays whole on its own line.
   */
  wrapTagged(text: string, width: number): string[] {
    const out: string[] = [];
    let open: string | null = null;
    for (const para of text.split(/<br>/i)) {
      let line = open ? `<col=${open}>` : '';
      let words = 0;
      for (const word of para.split(' ')) {
        const next = words ? `${line} ${word}` : line + word;
        if (words && width > 0 && this.taggedWidth(next) > width) {
          out.push(line);
          open = openColour(line, open);
          line = (open ? `<col=${open}>` : '') + word;
        } else line = next;
        words++;
      }
      out.push(line);
      open = openColour(line, open);
    }
    return out;
  }

  /** Width of markup text (tags take no room). */
  taggedWidth(text: string): number {
    return GlyphFont.runs(text, 0).reduce((w, r) => w + (r.img === undefined ? this.width(r.text) : (this.icon?.(r.img)?.canvasWidth ?? 0)), 0);
  }

  /** Draws markup text (runs) from x with its baseline at y, each run in its colour, with the shadow. */
  drawTagged(s: Surface, text: string, x: number, y: number, rgb: number, shadow = 0x000000, alpha = 255): void {
    for (const r of GlyphFont.runs(text, rgb)) {
      if (r.img !== undefined) {
        // As the client draws a chat icon: its bottom on the baseline, no shadow.
        const ic = this.icon?.(r.img);
        if (ic) {
          s.sprite(ic, x, y - ic.canvasHeight, alpha);
          x += ic.canvasWidth;
        }
        continue;
      }
      this.draw(s, r.text, x, y, r.colour, shadow, alpha);
      x += this.width(r.text);
    }
  }

  width(text: string): number {
    let w = 0;
    for (let i = 0; i < text.length; i++) w += this.advances[glyphCode(text.charCodeAt(i))];
    return w;
  }

  /**
   * Draws `text` with its baseline at `y` (the client's convention). `shadow` (a colour, or -1 for
   * none) is drawn one pixel down-right first, as the client does.
   */
  draw(s: Surface, text: string, x: number, y: number, rgb: number, shadow = 0x000000, alpha = 255): void {
    const top = y - this.ascent;
    if (shadow >= 0) this.run(s, text, x + 1, top + 1, shadow, alpha);
    this.run(s, text, x, top, rgb, alpha);
  }

  drawCentered(s: Surface, text: string, cx: number, y: number, rgb: number, shadow = 0x000000, alpha = 255): void {
    this.draw(s, text, cx - (this.width(text) >> 1), y, rgb, shadow, alpha);
  }

  drawRight(s: Surface, text: string, right: number, y: number, rgb: number, shadow = 0x000000, alpha = 255): void {
    this.draw(s, text, right - this.width(text), y, rgb, shadow, alpha);
  }

  private run(s: Surface, text: string, x: number, top: number, rgb: number, alpha: number): void {
    for (let i = 0; i < text.length; i++) {
      const c = glyphCode(text.charCodeAt(i));
      s.mask(this.glyphs[c], x, top, rgb, alpha);
      x += this.advances[c];
    }
  }
}
