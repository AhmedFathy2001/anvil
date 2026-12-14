/**
 * A small RGBA pixel buffer the interface is composed on, the way the client composes it: sprites
 * blitted at whole pixels, glyphs tinted, everything at 1x. The renderer then scales each surface
 * onto the page's canvas with nearest-neighbour sampling. Pure (no DOM), so it runs in tests.
 */
import type { PixelSprite } from './itemIcon';
import type { SpriteFrame } from './sprites';

export class Surface {
  readonly data: Uint8ClampedArray;
  /** Rows drawing may touch, [clipTop, clipBottom): a scroll layer's visible rows while its contents are drawn. */
  clipTop = 0;
  clipBottom = Infinity;
  /** Columns drawing may touch, [clipLeft, clipRight): a layer's visible columns. */
  clipLeft = 0;
  clipRight = Infinity;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }

  clear(): void {
    this.data.fill(0);
  }

  /** Source-over blend of one pixel. `a` 0-255. */
  plot(x: number, y: number, rgb: number, a = 255): void {
    if (x < this.clipLeft || y < this.clipTop || x >= this.width || y >= this.height || y >= this.clipBottom || x >= this.clipRight || a <= 0) return;
    this.put((y * this.width + x) * 4, (rgb >> 16) & 0xff, (rgb >> 8) & 0xff, rgb & 0xff, a);
  }

  /**
   * One pixel at byte `i`, already clipped (`a` > 0): what plot writes. The blits below clip whole rows
   * and columns first and call this, rather than plot per pixel (the interface is redrawn on every change,
   * and that per-pixel bounds check and packing was most of its cost on a slow machine).
   */
  private put(i: number, r: number, g: number, b: number, a: number): void {
    const d = this.data;
    if (a >= 255) {
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
      return;
    }
    const sa = a / 255;
    const da = d[i + 3] / 255;
    const oa = sa + da * (1 - sa);
    d[i] = (r * sa + d[i] * da * (1 - sa)) / oa;
    d[i + 1] = (g * sa + d[i + 1] * da * (1 - sa)) / oa;
    d[i + 2] = (b * sa + d[i + 2] * da * (1 - sa)) / oa;
    d[i + 3] = oa * 255;
  }

  /** The columns [x0, x1) of x, x + 1, ... (w of them) that plot would draw in. */
  private cols(x: number, w: number): [number, number] {
    return [x + Math.max(0, Math.ceil(this.clipLeft - x)), Math.min(x + w, this.width, this.clipRight)];
  }

  /** The rows [y0, y1) of y, y + 1, ... (h of them) that plot would draw in. */
  private rows(y: number, h: number): [number, number] {
    return [y + Math.max(0, Math.ceil(this.clipTop - y)), Math.min(y + h, this.height, this.clipBottom)];
  }

  fillRect(x: number, y: number, w: number, h: number, rgb: number, a = 255): void {
    if (a <= 0) return;
    const r = (rgb >> 16) & 0xff;
    const g = (rgb >> 8) & 0xff;
    const b = rgb & 0xff;
    const [x0, x1] = this.cols(Math.max(0, x), Math.min(this.width, x + w) - Math.max(0, x));
    const [y0, y1] = this.rows(Math.max(0, y), Math.min(this.height, y + h) - Math.max(0, y));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0, i = (yy * this.width + x0) * 4; xx < x1; xx++, i += 4) this.put(i, r, g, b, a);
  }

  /**
   * A cache sprite with its canvas offset applied (x, y is the sprite canvas's top-left). `alpha`
   * scales its own alpha. `clip` limits the rows drawn (for orb fill levels): [y0, y1) in canvas rows.
   */
  sprite(s: SpriteFrame | undefined, x: number, y: number, alpha = 255, clip?: [number, number]): void {
    if (!s || !s.width) return;
    const ox = x + s.offsetX;
    const oy = y + s.offsetY;
    const src = s.rgba;
    // Sprite columns [sx0, sx1) land on the surface's drawable columns; rows likewise.
    const [cx0, cx1] = this.cols(ox, s.width);
    const [cy0, cy1] = this.rows(oy, s.height);
    for (let py = cy0; py < cy1; py++) {
      const sy = py - oy;
      const cy = s.offsetY + sy;
      if (clip && (cy < clip[0] || cy >= clip[1])) continue;
      let k = (sy * s.width + (cx0 - ox)) * 4;
      let i = (py * this.width + cx0) * 4;
      for (let px = cx0; px < cx1; px++, k += 4, i += 4) {
        const a = src[k + 3];
        if (!a) continue;
        const sa = (a * alpha) / 255;
        if (sa > 0) this.put(i, src[k], src[k + 1], src[k + 2], sa);
      }
    }
  }

  /**
   * A sprite stretched (nearest) so its canvas fills w x h at x, y: how the client draws an untiled graphic
   * in a bigger component. `alpha` scales its own alpha; `clip` limits the rows drawn, [y0, y1) from y.
   */
  spriteScaled(s: SpriteFrame | undefined, x: number, y: number, w: number, h: number, alpha = 255, clip?: [number, number]): void {
    if (!s || !s.width) return;
    const cw = s.canvasWidth || s.width;
    const ch = s.canvasHeight || s.height;
    const src = s.rgba;
    const [cx0, cx1] = this.cols(x, w);
    const [cy0, cy1] = this.rows(y, h);
    // Only the rows and columns that land on this surface.
    for (let dy = Math.max(0, -y, clip ? clip[0] : 0); dy < Math.min(h, this.height - y, clip ? clip[1] : h); dy++) {
      const py = y + dy;
      if (py < cy0 || py >= cy1) continue;
      const sy = Math.floor((dy * ch) / h) - s.offsetY;
      if (sy < 0 || sy >= s.height) continue;
      const row = sy * s.width;
      for (let dx = Math.max(0, -x, cx0 - x); dx < Math.min(w, this.width - x, cx1 - x); dx++) {
        const sx = Math.floor((dx * cw) / w) - s.offsetX;
        if (sx < 0 || sx >= s.width) continue;
        const k = (row + sx) * 4;
        const a = src[k + 3];
        if (!a) continue;
        const sa = (a * alpha) / 255;
        if (sa > 0) this.put((py * this.width + x + dx) * 4, src[k], src[k + 1], src[k + 2], sa);
      }
    }
  }

  /** A sprite repeated from x, y to fill w x h (a tiled component). `clip` as spriteScaled's. */
  spriteTiled(s: SpriteFrame | undefined, x: number, y: number, w: number, h: number, alpha = 255, clip?: [number, number]): void {
    if (!s || !s.width) return;
    const cw = s.canvasWidth || s.width;
    const ch = s.canvasHeight || s.height;
    const src = s.rgba;
    const [cx0, cx1] = this.cols(x, w);
    const [cy0, cy1] = this.rows(y, h);
    for (let dy = Math.max(0, -y, clip ? clip[0] : 0); dy < Math.min(h, this.height - y, clip ? clip[1] : h); dy++) {
      const py = y + dy;
      if (py < cy0 || py >= cy1) continue;
      const sy = (dy % ch) - s.offsetY;
      if (sy < 0 || sy >= s.height) continue;
      const row = sy * s.width;
      const dx0 = Math.max(0, -x, cx0 - x);
      let sxc = dx0 % cw;
      for (let dx = dx0, i = (py * this.width + x + dx0) * 4; dx < Math.min(w, this.width - x, cx1 - x); dx++, i += 4) {
        const sx = sxc - s.offsetX;
        if (++sxc === cw) sxc = 0;
        if (sx < 0 || sx >= s.width) continue;
        const k = (row + sx) * 4;
        const a = src[k + 3];
        if (!a) continue;
        const sa = (a * alpha) / 255;
        if (sa > 0) this.put(i, src[k], src[k + 1], src[k + 2], sa);
      }
    }
  }

  /** A sprite's alpha mask in one colour (glyphs). */
  mask(s: SpriteFrame | undefined, x: number, y: number, rgb: number, alpha = 255): void {
    if (!s || !s.width) return;
    const r = (rgb >> 16) & 0xff;
    const g = (rgb >> 8) & 0xff;
    const b = rgb & 0xff;
    const ox = x + s.offsetX;
    const oy = y + s.offsetY;
    const src = s.rgba;
    const [cx0, cx1] = this.cols(ox, s.width);
    const [cy0, cy1] = this.rows(oy, s.height);
    for (let py = cy0; py < cy1; py++) {
      let k = ((py - oy) * s.width + (cx0 - ox)) * 4 + 3;
      let i = (py * this.width + cx0) * 4;
      for (let px = cx0; px < cx1; px++, k += 4, i += 4) {
        const a = src[k];
        if (!a) continue;
        const sa = (a * alpha) / 255;
        if (sa > 0) this.put(i, r, g, b, sa);
      }
    }
  }

  /** An item icon (0 = transparent). */
  pixels(p: PixelSprite | undefined, x: number, y: number, alpha = 255): void {
    if (!p || alpha <= 0) return;
    const [cx0, cx1] = this.cols(x, p.width);
    const [cy0, cy1] = this.rows(y, p.height);
    for (let py = cy0; py < cy1; py++) {
      let k = (py - y) * p.width + (cx0 - x);
      let i = (py * this.width + cx0) * 4;
      for (let px = cx0; px < cx1; px++, k++, i += 4) {
        const c = p.pixels[k];
        if (c) this.put(i, (c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff, alpha);
      }
    }
  }
}
