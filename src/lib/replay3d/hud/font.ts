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

export class GlyphFont {
  readonly advances: Int32Array;
  /** Rows from the top of the glyph canvas to the baseline. */
  readonly ascent: number;

  constructor(
    readonly glyphs: SpriteFrame[],
    metrics?: Uint8Array | null,
  ) {
    this.advances = new Int32Array(256);
    if (metrics && metrics.length >= 257) {
      for (let c = 0; c < 256; c++) this.advances[c] = metrics[c];
      this.ascent = metrics[256];
      return;
    }
    for (let c = 0; c < 256; c++) {
      const g = glyphs[c];
      this.advances[c] = g && g.width ? g.offsetX + g.width : 0;
    }
    const space = Math.max(3, this.advances[0x69] + 1 /* 'i' */);
    this.advances[32] = space;
    this.advances[160] = space;
    const cap = glyphs[0x41]; // 'A'
    this.ascent = cap && cap.height ? cap.offsetY + cap.height : (glyphs[0]?.canvasHeight ?? 12) - 2;
  }

  /**
   * Text with the client's markup: <col=rrggbb> ... </col> colours a run; other tags (<img=n>, <u>,
   * <br>) are dropped; the game's message codes (@mes_hl_red@ and the like) colour what follows.
   */
  static runs(text: string, colour: number): { text: string; colour: number }[] {
    const out: { text: string; colour: number }[] = [];
    let c = colour;
    let last = 0;
    const re = /<col=([0-9a-fA-F]{1,6})>|<\/col>|<[^>]*>|@([a-z_]+)@/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (m.index > last) out.push({ text: text.slice(last, m.index), colour: c });
      if (m[1]) c = parseInt(m[1], 16);
      else if (m[0] === '</col>') c = colour;
      else if (m[2]) c = MESSAGE_CODES[m[2]] ?? c;
      last = m.index + m[0].length;
    }
    if (last < text.length) out.push({ text: text.slice(last), colour: c });
    return out;
  }

  /** Width of markup text (tags take no room). */
  taggedWidth(text: string): number {
    return GlyphFont.runs(text, 0).reduce((w, r) => w + this.width(r.text), 0);
  }

  /** Draws markup text (runs) from x with its baseline at y, each run in its colour, with the shadow. */
  drawTagged(s: Surface, text: string, x: number, y: number, rgb: number, shadow = 0x000000, alpha = 255): void {
    for (const r of GlyphFont.runs(text, rgb)) {
      this.draw(s, r.text, x, y, r.colour, shadow, alpha);
      x += this.width(r.text);
    }
  }

  width(text: string): number {
    let w = 0;
    for (let i = 0; i < text.length; i++) w += this.advances[text.charCodeAt(i) & 0xff];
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
      const c = text.charCodeAt(i) & 0xff;
      s.mask(this.glyphs[c], x, top, rgb, alpha);
      x += this.advances[c];
    }
  }
}
