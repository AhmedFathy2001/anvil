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

/** The cursor for a recorded style (null/unknown/custom image: the gold arrow); `weapon` is the wielded item's icon. */
export function cursorSurface(style: CursorStyle | null | undefined, weapon?: PixelSprite): Surface {
  if (style === 'EQUIPPED_WEAPON' && weapon) {
    const sf = new Surface(weapon.width, weapon.height);
    sf.pixels(weapon, 0, 0);
    return sf;
  }
  return (style && style !== 'EQUIPPED_WEAPON' && style !== 'CUSTOM_IMAGE' ? artSurface(style) : null) ?? artSurface('RS3_GOLD')!;
}
