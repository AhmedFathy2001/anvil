/**
 * Sprites from the cache's sprite index (8), decoded to RGBA. One group holds one or more frames
 * (a font is one group of 256 glyph frames). The format is the client's: palette-indexed pixels,
 * row- or column-major, with an optional alpha plane (flag 2), which rs/sprite/SpriteLoader doesn't
 * read, hence this small decoder. Palette index 0 is transparent unless an alpha plane with any
 * non-zero value says otherwise. Pure: bytes in, pixels out.
 */

export interface SpriteFrame {
  /** The group's canvas size (every frame shares it). */
  canvasWidth: number;
  canvasHeight: number;
  /** Where the trimmed pixels sit on that canvas. */
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  /** width * height * 4, RGBA. */
  rgba: Uint8ClampedArray;
}

/** Decodes a decompressed sprite group (Container.decode(...).data of index 8). */
export function decodeSprites(data: Int8Array | Uint8Array): SpriteFrame[] {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const u16 = (o: number) => (b[o] << 8) | b[o + 1];
  const count = u16(b.length - 2);
  let o = b.length - 7 - count * 8;
  const canvasWidth = u16(o);
  const canvasHeight = u16(o + 2);
  const paletteSize = b[o + 4] + 1;
  o += 5;
  const offX: number[] = [];
  const offY: number[] = [];
  const ws: number[] = [];
  const hs: number[] = [];
  for (let i = 0; i < count; i++) offX.push(u16(o + i * 2));
  o += count * 2;
  for (let i = 0; i < count; i++) offY.push(u16(o + i * 2));
  o += count * 2;
  for (let i = 0; i < count; i++) ws.push(u16(o + i * 2));
  o += count * 2;
  for (let i = 0; i < count; i++) hs.push(u16(o + i * 2));
  const palette = new Int32Array(paletteSize);
  let p = b.length - 7 - count * 8 - (paletteSize - 1) * 3;
  for (let i = 1; i < paletteSize; i++, p += 3) palette[i] = (b[p] << 16) | (b[p + 1] << 8) | b[p + 2] || 1;

  const frames: SpriteFrame[] = [];
  let r = 0;
  for (let i = 0; i < count; i++) {
    const w = ws[i];
    const h = hs[i];
    const n = w * h;
    const flags = b[r++];
    const columnMajor = (flags & 1) !== 0;
    const at = (k: number) => (columnMajor ? (k % h) * w + ((k / h) | 0) : k);
    const idx = new Uint8Array(n);
    for (let k = 0; k < n; k++) idx[at(k)] = b[r++];
    const alpha = new Uint8Array(n);
    let planeUsed = false;
    if (flags & 2)
      for (let k = 0; k < n; k++) {
        const a = (alpha[at(k)] = b[r++]);
        if (a) planeUsed = true;
      }
    // Some sprites carry an all-zero alpha plane (the selected-tab stones): the client draws those by
    // palette index alone, as if there were no plane.
    if (!planeUsed) for (let k = 0; k < n; k++) alpha[k] = idx[k] ? 255 : 0;
    const rgba = new Uint8ClampedArray(n * 4);
    for (let k = 0; k < n; k++) {
      const c = palette[idx[k]];
      rgba[k * 4] = (c >> 16) & 0xff;
      rgba[k * 4 + 1] = (c >> 8) & 0xff;
      rgba[k * 4 + 2] = c & 0xff;
      rgba[k * 4 + 3] = alpha[k];
    }
    frames.push({ canvasWidth, canvasHeight, offsetX: offX[i], offsetY: offY[i], width: w, height: h, rgba });
  }
  return frames;
}
