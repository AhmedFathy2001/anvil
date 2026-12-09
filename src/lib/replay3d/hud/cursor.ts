/**
 * The mouse cursor a replay draws: the one the player picked in RuneLite's Custom Cursor plugin when
 * recorded (its art, or the icon of the weapon they wield), else the RS3 gold arrow, the game-styled
 * default. The cursor's point is its top-left pixel, as RuneLite sets it.
 */
import type { CursorStyle } from '../overlays/parse';
import { CURSOR_ART } from './cursorArt';
import type { PixelSprite } from './itemIcon';
import { Surface } from './surface';

const made = new Map<string, Surface>();

function decodeBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function artSurface(name: string): Surface | null {
  const hit = made.get(name);
  if (hit) return hit;
  const art = CURSOR_ART[name];
  if (!art) return null;
  const [w, h, b64] = art;
  const px = decodeBase64(b64);
  if (px.length !== w * h * 4) return null;
  const sf = new Surface(w, h);
  sf.data.set(px);
  made.set(name, sf);
  return sf;
}

/**
 * The cursor for a recorded style (null/unknown/custom image: the gold arrow); `weapon` is the wielded
 * item's icon. `size` (0-1): the cursor against the interface, under 1 when the game was stretched (the
 * system draws the cursor at its own size, not stretched with the game).
 */
export function cursorSurface(style: CursorStyle | null | undefined, weapon?: PixelSprite, size = 1): Surface {
  let sf: Surface;
  if (style === 'EQUIPPED_WEAPON' && weapon) {
    sf = new Surface(weapon.width, weapon.height);
    sf.pixels(weapon, 0, 0);
  } else sf = (style && style !== 'EQUIPPED_WEAPON' && style !== 'CUSTOM_IMAGE' ? artSurface(style) : null) ?? artSurface('RS3_GOLD')!;
  return size < 0.99 ? shrunk(sf, size) : sf;
}

const shrunkOf = new WeakMap<Surface, Map<number, Surface>>();

/** A surface made smaller by `f` (0-1), each pixel the average of what it covers; kept per size. Its top-left (the cursor's point) stays put. */
export function shrunk(sf: Surface, f: number): Surface {
  const w = Math.max(1, Math.round(sf.width * f));
  const h = Math.max(1, Math.round(sf.height * f));
  let sizes = shrunkOf.get(sf);
  if (!sizes) shrunkOf.set(sf, (sizes = new Map()));
  const hit = sizes.get(w * 4096 + h);
  if (hit) return hit;
  const out = new Surface(w, h);
  const d = sf.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [x0, x1] = [Math.floor((x * sf.width) / w), Math.max(Math.floor((x * sf.width) / w) + 1, Math.floor(((x + 1) * sf.width) / w))];
      const [y0, y1] = [Math.floor((y * sf.height) / h), Math.max(Math.floor((y * sf.height) / h) + 1, Math.floor(((y + 1) * sf.height) / h))];
      // Alpha-weighted, so the clear pixels around the art don't darken its edge.
      let [r, g, b, a, n] = [0, 0, 0, 0, 0];
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * sf.width + xx) * 4;
          const al = d[i + 3];
          r += d[i] * al;
          g += d[i + 1] * al;
          b += d[i + 2] * al;
          a += al;
          n++;
        }
      const o = (y * w + x) * 4;
      if (a) [out.data[o], out.data[o + 1], out.data[o + 2], out.data[o + 3]] = [r / a, g / a, b / a, a / n];
    }
  sizes.set(w * 4096 + h, out);
  return out;
}
