// Run: npx tsx --test tests/replay3d-surface-blit.test.ts (pure).
// The interface Surface's clipped blits (hud/surface.ts) against the per-pixel original they replaced:
// the same bytes for every blit, at any place (off every edge), clip, alpha and sprite offset.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Surface } from '../src/lib/replay3d/hud/surface.ts';
import type { PixelSprite } from '../src/lib/replay3d/hud/itemIcon.ts';
import type { SpriteFrame } from '../src/lib/replay3d/hud/sprites.ts';

/** The per-pixel Surface as it was before the clipped blits: every blit must draw exactly what this draws. */
class RefSurface {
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

/** A small seeded generator, so a failure repeats. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function sprite(r: () => number): SpriteFrame {
  const width = 1 + Math.floor(r() * 12);
  const height = 1 + Math.floor(r() * 12);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = r() < 0.25 && i % 4 === 3 ? 0 : Math.floor(r() * 256);
  const offsetX = Math.floor(r() * 4);
  const offsetY = Math.floor(r() * 4);
  return { width, height, rgba, offsetX, offsetY, canvasWidth: width + offsetX + Math.floor(r() * 3), canvasHeight: height + offsetY + Math.floor(r() * 3) };
}

function icon(r: () => number): PixelSprite {
  const width = 1 + Math.floor(r() * 10);
  const height = 1 + Math.floor(r() * 10);
  const pixels = new Int32Array(width * height);
  for (let i = 0; i < pixels.length; i++) pixels[i] = r() < 0.3 ? 0 : Math.floor(r() * 0xffffff) | 0;
  return { width, height, pixels };
}

test('every blit draws what the per-pixel original drew', () => {
  const r = rng(7);
  for (let round = 0; round < 3000; round++) {
    const w = 4 + Math.floor(r() * 20);
    const h = 4 + Math.floor(r() * 20);
    const a = new Surface(w, h);
    const b = new RefSurface(w, h);
    // A background to blend over: some pixels see-through, some not.
    for (let i = 0; i < a.data.length; i++) a.data[i] = b.data[i] = r() < 0.3 ? 0 : Math.floor(r() * 256);
    if (r() < 0.5) {
      a.clipLeft = b.clipLeft = Math.floor(r() * 6) - 1;
      a.clipTop = b.clipTop = Math.floor(r() * 6) - 1;
      a.clipRight = b.clipRight = r() < 0.3 ? Infinity : Math.floor(r() * (w + 4));
      a.clipBottom = b.clipBottom = r() < 0.3 ? Infinity : Math.floor(r() * (h + 4));
    }
    for (let n = 0; n < 6; n++) {
      const x = Math.floor(r() * (w + 16)) - 8;
      const y = Math.floor(r() * (h + 16)) - 8;
      const bw = Math.floor(r() * 20);
      const bh = Math.floor(r() * 20);
      const alpha = r() < 0.5 ? 255 : Math.floor(r() * 300) - 20;
      const clip: [number, number] | undefined = r() < 0.3 ? [Math.floor(r() * 8), Math.floor(r() * 16)] : undefined;
      const rgb = Math.floor(r() * 0xffffff);
      const s = sprite(r);
      switch (Math.floor(r() * 6)) {
        case 0:
          a.sprite(s, x, y, alpha, clip);
          b.sprite(s, x, y, alpha, clip);
          break;
        case 1:
          a.spriteScaled(s, x, y, bw, bh, alpha, clip);
          b.spriteScaled(s, x, y, bw, bh, alpha, clip);
          break;
        case 2:
          a.spriteTiled(s, x, y, bw, bh, alpha, clip);
          b.spriteTiled(s, x, y, bw, bh, alpha, clip);
          break;
        case 3:
          a.mask(s, x, y, rgb, alpha);
          b.mask(s, x, y, rgb, alpha);
          break;
        case 4: {
          const p = icon(r);
          a.pixels(p, x, y, alpha);
          b.pixels(p, x, y, alpha);
          break;
        }
        default:
          a.fillRect(x, y, bw, bh, rgb, alpha);
          b.fillRect(x, y, bw, bh, rgb, alpha);
      }
      a.plot(x + 8, y + 8, rgb, alpha);
      b.plot(x + 8, y + 8, rgb, alpha);
    }
    assert.deepEqual(a.data, b.data, `round ${round}`);
  }
});
