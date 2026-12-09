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
    const i = (y * this.width + x) * 4;
    const d = this.data;
    if (a >= 255) {
      d[i] = (rgb >> 16) & 0xff;
      d[i + 1] = (rgb >> 8) & 0xff;
      d[i + 2] = rgb & 0xff;
      d[i + 3] = 255;
      return;
    }
    const sa = a / 255;
    const da = d[i + 3] / 255;
    const oa = sa + da * (1 - sa);
    const mix = (s: number, t: number) => (s * sa + t * da * (1 - sa)) / oa;
    d[i] = mix((rgb >> 16) & 0xff, d[i]);
    d[i + 1] = mix((rgb >> 8) & 0xff, d[i + 1]);
    d[i + 2] = mix(rgb & 0xff, d[i + 2]);
    d[i + 3] = oa * 255;
  }

  fillRect(x: number, y: number, w: number, h: number, rgb: number, a = 255): void {
    for (let yy = Math.max(0, y); yy < Math.min(this.height, y + h); yy++)
      for (let xx = Math.max(0, x); xx < Math.min(this.width, x + w); xx++) this.plot(xx, yy, rgb, a);
  }

  /**
   * A cache sprite with its canvas offset applied (x, y is the sprite canvas's top-left). `alpha`
   * scales its own alpha. `clip` limits the rows drawn (for orb fill levels): [y0, y1) in canvas rows.
   */
  sprite(s: SpriteFrame | undefined, x: number, y: number, alpha = 255, clip?: [number, number]): void {
    if (!s || !s.width) return;
    const ox = x + s.offsetX;
    const oy = y + s.offsetY;
    for (let sy = 0; sy < s.height; sy++) {
      const cy = s.offsetY + sy;
      if (clip && (cy < clip[0] || cy >= clip[1])) continue;
      for (let sx = 0; sx < s.width; sx++) {
        const k = (sy * s.width + sx) * 4;
        const a = s.rgba[k + 3];
        if (!a) continue;
        this.plot(ox + sx, oy + sy, (s.rgba[k] << 16) | (s.rgba[k + 1] << 8) | s.rgba[k + 2], (a * alpha) / 255);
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
    // Only the rows and columns that land on this surface.
    for (let dy = Math.max(0, -y, clip ? clip[0] : 0); dy < Math.min(h, this.height - y, clip ? clip[1] : h); dy++) {
      const sy = Math.floor((dy * ch) / h) - s.offsetY;
      if (sy < 0 || sy >= s.height) continue;
      for (let dx = Math.max(0, -x); dx < Math.min(w, this.width - x); dx++) {
        const sx = Math.floor((dx * cw) / w) - s.offsetX;
        if (sx < 0 || sx >= s.width) continue;
        const k = (sy * s.width + sx) * 4;
        const a = s.rgba[k + 3];
        if (a) this.plot(x + dx, y + dy, (s.rgba[k] << 16) | (s.rgba[k + 1] << 8) | s.rgba[k + 2], (a * alpha) / 255);
      }
    }
  }

  /** A sprite repeated from x, y to fill w x h (a tiled component). `clip` as spriteScaled's. */
  spriteTiled(s: SpriteFrame | undefined, x: number, y: number, w: number, h: number, alpha = 255, clip?: [number, number]): void {
    if (!s || !s.width) return;
    const cw = s.canvasWidth || s.width;
    const ch = s.canvasHeight || s.height;
    for (let dy = Math.max(0, -y, clip ? clip[0] : 0); dy < Math.min(h, this.height - y, clip ? clip[1] : h); dy++) {
      const sy = (dy % ch) - s.offsetY;
      if (sy < 0 || sy >= s.height) continue;
      for (let dx = Math.max(0, -x); dx < Math.min(w, this.width - x); dx++) {
        const sx = (dx % cw) - s.offsetX;
        if (sx < 0 || sx >= s.width) continue;
        const k = (sy * s.width + sx) * 4;
        const a = s.rgba[k + 3];
        if (a) this.plot(x + dx, y + dy, (s.rgba[k] << 16) | (s.rgba[k + 1] << 8) | s.rgba[k + 2], (a * alpha) / 255);
      }
    }
  }

  /** A sprite's alpha mask in one colour (glyphs). */
  mask(s: SpriteFrame | undefined, x: number, y: number, rgb: number, alpha = 255): void {
    if (!s || !s.width) return;
    for (let sy = 0; sy < s.height; sy++)
      for (let sx = 0; sx < s.width; sx++) {
        const a = s.rgba[(sy * s.width + sx) * 4 + 3];
        if (a) this.plot(x + s.offsetX + sx, y + s.offsetY + sy, rgb, (a * alpha) / 255);
      }
  }

  /** An item icon (0 = transparent). */
  pixels(p: PixelSprite | undefined, x: number, y: number, alpha = 255): void {
    if (!p) return;
    for (let sy = 0; sy < p.height; sy++)
      for (let sx = 0; sx < p.width; sx++) {
        const c = p.pixels[sy * p.width + sx];
        if (c) this.plot(x + sx, y + sy, c, alpha);
      }
  }
}
