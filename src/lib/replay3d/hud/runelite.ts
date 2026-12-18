/**
 * What RuneLite's core plugins drew over the player's item containers and beside the side panel, as
 * the player had them set (overlays/parse.ts reads the settings): Inventory Tags' outlines, fills and
 * underlines, Item Charges' numbers, the rune pouch's runes, and the status bars. Drawn onto the same
 * interface surfaces as the items (draw.ts), at the recorded canvas's pixels, as the plugins draw them
 * onto the game's canvas. The layout maths here is pure; the drawing needs the HUD's assets.
 */
import { regenTimeline } from '../overlays/regen';
import { framePatch, parseOrbs } from './state';
import { FIXED_CHARGES, STORED_CHARGES } from '../overlays/itemCharges';
import { foldCharges, improvedCharge } from '../overlays/chargesImproved';
import { BAR_ANCHOR_BOTTOM, pluginTimeline, type Argb, type BarMode, type ItemCharges, type PluginSettings, type StatusBars } from '../overlays/parse';
import { maskSettings } from '../overlays/catalog';
import { itemStatTimeline, type ItemStatTick } from '../overlays/itemStats';
import { hubxHudTimeline, hubxItemExtras } from '../overlays/hubx/hud';
import type { PixelSprite } from './itemIcon';
import { FONT, RUN_ICON, RUNE_ITEMS, SKILL_ICONS, SPRITE } from './plan';

export { RUNE_ITEMS } from './plan';
import { RUNE_POUCH_ICONS } from './runeIcons';
import type { HudOrbs, HudState } from './state';
import type { Surface } from './surface';

/** What the plugins showed on the interface at one tick. */
export interface HudExtras {
  settings: PluginSettings;
  /** Ticks since a hitsplat last landed on the recording player (Infinity: none yet). */
  sinceHit: number;
  /** Regeneration Meter's arcs (0 to 1), when known. */
  regen?: { hp: number | null; spec: number | null };
  /** Item Stats: the item under the mouse and the levels (while the plugin is on). */
  itemStat?: ItemStatTick;
  /** What the HUD's hub plugins keep this tick, by plugin id (overlays/hubx/hud hubxHudTimeline). */
  hubx?: Readonly<Record<string, unknown>>;
  /** Item Charges Improved's charges by its config key, as the tape carried them up to this tick (`ich`). */
  ich?: ReadonlyMap<string, number>;
}

/** The assets the extras draw with (HudAssets has them). */
export interface ExtrasAssets {
  font(id: number): { draw(s: Surface, text: string, x: number, y: number, rgb: number, shadow?: number, alpha?: number): void; width(text: string): number } | null;
  sprite(id: number): import('./sprites').SpriteFrame | undefined;
  icon(id: number, qty: number): PixelSprite | undefined;
  /** The item's icon as the outline is taken from it: no drop shadow. */
  bareIcon(id: number, qty: number): PixelSprite | undefined;
}

/** Interfaces whose items the plugins treat as the inventory (the inventory, and the inventory beside the bank, shops, the exchange and the like). */
export const INVENTORY_GROUPS: ReadonlySet<number> = new Set([149, 15, 192, 301, 467, 238, 85, 630, 335, 336, 674]);
export const EQUIPMENT_GROUP = 387;
export const BANK_GROUP = 12;
/** Further interfaces Inventory Tags draws on. */
export const TAG_INTERFACES: ReadonlySet<number> = new Set([551, 271, 550, 672]);

/** The rune pouches (and their variants). */
export const POUCH_IDS: ReadonlySet<number> = new Set([12791, 24416, 27281, 27509]);


/** Line height of RuneLite's small font (FontMetrics.getHeight of runescape_small.ttf at 16, measured: ascent 11, descent 1). */
export const SMALL_FONT_HEIGHT = 12;

const WHITE = 0xffffff;
const rgbOf = (c: Argb) => c & 0xffffff;
const alphaOf = (c: Argb) => c >>> 24;

/** An item's charges as Item Charges shows them (text and colour), or null when it shows none. */
export function chargeText(c: ItemCharges, id: number): { text: string; colour: Argb } | null {
  let charges: number;
  const stored = STORED_CHARGES.get(id);
  if (stored) {
    if (!c.shown[stored[1]]) return null;
    charges = c.stored.get(stored[0]) ?? -1;
  } else {
    const fixed = FIXED_CHARGES.get(id);
    if (!fixed || !c.shown[fixed[0]]) return null;
    charges = fixed[1];
  }
  const colour = charges <= c.veryLow ? c.veryLowColour : charges <= c.low ? c.lowColour : ((0xff000000 | WHITE) >>> 0);
  return { text: charges < 0 ? '?' : String(charges), colour };
}

/** The runes in the pouch that show: [rune item, amount], in slot order. */
export function pouchRunes(rp: readonly number[] | null | undefined): [item: number, amount: number][] {
  if (!rp || rp.length !== 12) return [];
  const out: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const type = rp[i];
    const amount = rp[i + 6];
    if (type > 0 && type < RUNE_ITEMS.length && amount > 0) out.push([RUNE_ITEMS[type], amount]);
  }
  return out;
}

/** A pouch amount as the overlay writes it: under 1000 whole, else thousands with a k. */
export const pouchAmount = (n: number) => (n < 1000 ? String(n) : `${Math.floor(n / 1000)}k`);

export type PouchPiece =
  /** A rune listed: its 11x11 icon's top-left, and its amount's baseline start. */
  | { kind: 'list'; item: number; icon: [number, number]; text: string; at: [number, number] }
  /** A rune in the grid: its icon's top-left and its level bar (red under a thousand, green by thousands). */
  | { kind: 'grid'; item: number; icon: [number, number]; bar: { x: number; y: number; h: number; colour: number } };

/** Where the rune pouch overlay puts each rune over a pouch at x, y: a list for up to three, a grid for more. */
export function pouchLayout(x: number, y: number, runes: readonly [number, number][], fh = SMALL_FONT_HEIGHT): PouchPiece[] {
  const n = runes.length;
  if (!n) return [];
  if (n < 4)
    return runes.map(([item, amount], i) => ({ kind: 'list', item, icon: [x - 1, y + fh * i - 1], text: pouchAmount(amount), at: [x + 11, y + 12 + (fh - 1) * i] }));
  return runes.map(([item, amount], k) => {
    const ix = x + 2 + (k % 2 === 1 ? 15 : 0);
    const iy = n > 4 ? y - 1 + Math.floor(k / 2) * 11 : y + 5 + (k >= 2 ? 13 : 0);
    const h = amount < 1000 ? Math.floor(amount / 100) : Math.min(10, Math.floor(amount / 1000));
    return { kind: 'grid', item, icon: [ix, iy], bar: { x: ix + 11, y: iy + 1 + 10 - h, h, colour: amount < 1000 ? 0xff0000 : 0x00ff00 } };
  });
}

/** An item icon shrunk to `size` square (its drawn part, kept in proportion, centred; pixels averaged). */
export function shrinkIcon(p: PixelSprite, size = 11): { width: number; height: number; rgba: Uint8ClampedArray } {
  let [x0, y0, x1, y1] = [p.width, p.height, -1, -1];
  for (let y = 0; y < p.height; y++)
    for (let x = 0; x < p.width; x++)
      if (p.pixels[y * p.width + x]) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  const rgba = new Uint8ClampedArray(size * size * 4);
  if (x1 < 0) return { width: size, height: size, rgba };
  const side = Math.max(x1 - x0 + 1, y1 - y0 + 1);
  const ox = x0 - (side - (x1 - x0 + 1)) / 2;
  const oy = y0 - (side - (y1 - y0 + 1)) / 2;
  const k = side / size;
  for (let ty = 0; ty < size; ty++)
    for (let tx = 0; tx < size; tx++) {
      let [r, g, b, a, n] = [0, 0, 0, 0, 0];
      for (let sy = Math.floor(oy + ty * k); sy < Math.ceil(oy + (ty + 1) * k); sy++)
        for (let sx = Math.floor(ox + tx * k); sx < Math.ceil(ox + (tx + 1) * k); sx++) {
          n++;
          if (sx < 0 || sy < 0 || sx >= p.width || sy >= p.height) continue;
          const c = p.pixels[sy * p.width + sx];
          if (!c) continue;
          r += (c >> 16) & 0xff;
          g += (c >> 8) & 0xff;
          b += c & 0xff;
          a++;
        }
      if (!a) continue;
      const i = (ty * size + tx) * 4;
      [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]] = [r / a, g / a, b / a, (255 * a) / Math.max(1, n)];
    }
  return { width: size, height: size, rgba };
}

/** The pixels just outside an icon's drawn ones (4-neighbourhood), as RuneLite's item outline takes them. */
export function outlinePixels(p: PixelSprite): number[] {
  const out: number[] = [];
  const { width: w, height: h, pixels: px } = p;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (px[i]) continue;
      if ((x > 0 && px[i - 1]) || (x < w - 1 && px[i + 1]) || (y > 0 && px[i - w]) || (y < h - 1 && px[i + w])) out.push(i);
    }
  return out;
}

const shrunk = new WeakMap<PixelSprite, ReturnType<typeof shrinkIcon>>();
const outlines = new WeakMap<PixelSprite, number[]>();
/** An icon's outline pixels, kept per icon. */
function outlineOf(p: PixelSprite): number[] {
  let o = outlines.get(p);
  if (!o) outlines.set(p, (o = outlinePixels(p)));
  return o;
}

const runeIcons = new Map<number, Uint8Array | null>();

/** RuneLite's own 11x11 icon of a rune (by its item id), RGBA, or null when it has none. */
export function runePouchIcon(item: number): Uint8Array | null {
  let px = runeIcons.get(item);
  if (px === undefined) {
    const b64 = RUNE_POUCH_ICONS[RUNE_ITEMS.indexOf(item) - 1];
    px = b64 ? Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) : null;
    runeIcons.set(item, px);
  }
  return px;
}

/** A rune as the rune pouch overlay draws it: its own 11x11 icon unscaled, pixel for pixel (else the item's icon shrunk). */
function drawRune(sf: Surface, a: ExtrasAssets, item: number, x: number, y: number): void {
  const px = runePouchIcon(item);
  if (!px) return drawShrunk(sf, a.icon(item, 1), x, y);
  for (let j = 0; j < 11; j++)
    for (let i = 0; i < 11; i++) {
      const o = (j * 11 + i) * 4;
      if (px[o + 3]) sf.plot(x + i, y + j, (px[o] << 16) | (px[o + 1] << 8) | px[o + 2], px[o + 3]);
    }
}

function drawShrunk(sf: Surface, p: PixelSprite | undefined, x: number, y: number): void {
  if (!p) return;
  let s = shrunk.get(p);
  if (!s) shrunk.set(p, (s = shrinkIcon(p)));
  for (let j = 0; j < s.height; j++)
    for (let i = 0; i < s.width; i++) {
      const o = (j * s.width + i) * 4;
      if (s.rgba[o + 3]) sf.plot(x + i, y + j, (s.rgba[o] << 16) | (s.rgba[o + 1] << 8) | s.rgba[o + 2], s.rgba[o + 3]);
    }
}

/**
 * The extras over one item of interface `group` whose slot's top-left is x, y on `sf` (the surface's
 * clip, the item's, still set), in the plugins' order: tag outline, fill, underline; then charges;
 * then the rune pouch.
 */
export function drawItemExtras(sf: Surface, a: ExtrasAssets, ex: HudExtras, st: HudState, group: number, id: number, qty: number, x: number, y: number): void {
  const { tags, charges, pouch } = ex.settings;
  const inv = INVENTORY_GROUPS.has(group);
  if (tags && (inv || group === EQUIPMENT_GROUP || TAG_INTERFACES.has(group))) {
    const c = tags.colours.get(id);
    if (c != null) {
      const rgb = rgbOf(c);
      if (tags.outline) {
        const p = a.bareIcon(id, qty);
        if (p) {
          let o = outlines.get(p);
          if (!o) outlines.set(p, (o = outlinePixels(p)));
          for (const i of o) sf.plot(x + (i % p.width), y + Math.floor(i / p.width), rgb, alphaOf(c));
        }
      }
      if (tags.fill) {
        const p = a.icon(id, qty);
        if (p) for (let i = 0; i < p.pixels.length; i++) if (p.pixels[i]) sf.plot(x + (i % p.width), y + Math.floor(i / p.width), rgb, tags.fillAlpha);
      }
      if (tags.underline) sf.fillRect(x, y + 32 + 2, 37, 1, rgb, alphaOf(c));
    }
  }
  if (charges && (inv || group === EQUIPMENT_GROUP)) {
    const t = chargeText(charges, id);
    const f = t && a.font(FONT.P11);
    if (t && f) f.draw(sf, t.text, x - 1, y + 15, rgbOf(t.colour), 0x000000, alphaOf(t.colour));
  }
  // Item Charges Improved: its own charges at the item's bottom left (RuneLite's small font, shadowed), in the
  // inventory, worn equipment and bank, as its overlay draws them.
  if (charges?.improved && (inv || group === EQUIPMENT_GROUP || group === BANK_GROUP)) {
    const t = improvedCharge(id, ex.ich);
    const f = t && a.font(FONT.P11);
    if (t && f) f.draw(sf, t.text, x, y + 32, t.colour, 0x000000);
  }
  if (inv) hubxItemExtras(sf, a, ex, id, qty, x, y, outlineOf);
  if (pouch && pouch.mode !== 'MOUSE_HOVER' && POUCH_IDS.has(id) && (inv || group === BANK_GROUP)) {
    const f = a.font(FONT.P11);
    for (const piece of pouchLayout(x, y, pouchRunes(st.rp))) {
      if (piece.kind === 'list') {
        f?.draw(sf, piece.text, piece.at[0], piece.at[1], rgbOf(pouch.colour), 0x000000, alphaOf(pouch.colour));
        drawRune(sf, a, piece.item, piece.icon[0], piece.icon[1]);
      } else {
        drawRune(sf, a, piece.item, piece.icon[0], piece.icon[1]);
        sf.fillRect(piece.bar.x, piece.bar.y, 2, piece.bar.h, piece.bar.colour);
      }
    }
  }
}

/** The client's prayer bits (varp 83) say a prayer is on. */
const praying = (st: HudState) => st.pray !== 0;

/** A bar's value and its most, or null when the recording doesn't say (warmth). */
export function barValue(mode: BarMode, o: HudOrbs | null): [number, number] | null {
  if (!o) return null;
  if (mode === 'HITPOINTS') return [o.hp, o.maxHp];
  if (mode === 'PRAYER') return [o.prayer, o.maxPrayer];
  if (mode === 'RUN_ENERGY') return [o.run, 100];
  if (mode === 'SPECIAL_ATTACK') return [o.spec, 100];
  return null;
}

/** A bar's colour (rgb, alpha) as the plugin picks it. */
export function barColour(mode: BarMode, o: HudOrbs | null, prayerOn: boolean): [number, number] {
  if (mode === 'HITPOINTS') {
    const p = o?.poison ?? 0;
    return p >= 1_000_000 ? [0x004100, 150] : p > 0 ? [0x009100, 150] : [0xe12300, 125];
  }
  if (mode === 'PRAYER') return prayerOn ? [0x39ffba, 225] : [0x32c8c8, 175];
  if (mode === 'RUN_ENERGY') return [0xc7ae00, 220];
  return [0x039900, 195];
}

/** The bar's icon (cache sprites standing in for the plugin's own pictures where it has them). */
export function barIcon(mode: BarMode): number {
  if (mode === 'HITPOINTS') return SPRITE.ORB_ICON_HITPOINTS;
  if (mode === 'PRAYER') return SKILL_ICONS[5];
  if (mode === 'RUN_ENERGY') return RUN_ICON;
  return SPRITE.ORB_ICON_SPECIAL;
}

/** How tall the filled part of a bar `h` high is at cur of max. */
export function barFill(cur: number, max: number, h: number): number {
  const r = max > 0 ? cur / max : 0;
  return r >= 1 ? h : Math.max(0, Math.round(r * h));
}

export interface BarRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the two bars sit beside their anchor widget (recorded canvas pixels). */
export function barRects(anchor: NonNullable<StatusBars['anchor']>, barWidth: number): { left: BarRect; right: BarRect } {
  if (anchor.widget === BAR_ANCHOR_BOTTOM) {
    const d = barWidth - 20;
    return { left: { x: anchor.x - 51 - 2 * d, y: anchor.y, w: barWidth, h: 272 }, right: { x: anchor.x - 25 - d, y: anchor.y, w: barWidth, h: 272 } };
  }
  return { left: { x: anchor.x - 20, y: anchor.y + 4, w: 20, h: 252 }, right: { x: anchor.x + anchor.w, y: anchor.y + 4, w: 20, h: 252 } };
}

/** Whether the bars show now (hidden a while after combat when the player set it). */
export function barsShown(b: StatusBars, sinceHit: number): boolean {
  return !!b.anchor && (b.hideAfter <= 0 || sinceHit < b.hideAfter);
}

/** Draws one bar at r (onto `sf`, whose origin is (ox, oy) of the recorded canvas). */
function drawBar(sf: Surface, a: ExtrasAssets, b: StatusBars, mode: BarMode, st: HudState, r: BarRect, ox: number, oy: number): void {
  const v = barValue(mode, st.orbs);
  if (!v) return;
  const x = r.x - ox;
  const y = r.y - oy;
  const filled = barFill(v[0], v[1], r.h);
  // The background: its outline drawn, then the whole filled over it (so the edge is darker), as the plugin does.
  sf.fillRect(x, y, r.w, 1, 0x000000, 150);
  sf.fillRect(x, y + r.h - 1, r.w, 1, 0x000000, 150);
  sf.fillRect(x, y + 1, 1, r.h - 2, 0x000000, 150);
  sf.fillRect(x + r.w - 1, y + 1, 1, r.h - 2, 0x000000, 150);
  sf.fillRect(x, y, r.w, r.h, 0x000000, 150);
  const [rgb, alpha] = barColour(mode, st.orbs, praying(st));
  sf.fillRect(x + 1, y + 1 + (r.h - filled), r.w - 2, filled - 2, rgb, alpha);
  if (r.w < 16) return;
  if (b.icons) {
    const icon = a.sprite(barIcon(mode));
    if (icon) sf.sprite({ ...icon, offsetX: 0, offsetY: 0 }, x + Math.trunc(r.w / 2) - Math.trunc(icon.width / 2), y + 4);
  }
  if (b.counter) {
    const f = a.font(FONT.P11);
    const text = String(v[0]);
    if (f) f.draw(sf, text, x + Math.trunc(r.w / 2) - Math.trunc(f.width(text) / 2), y + (b.icons ? 35 : 18), WHITE);
  }
}

/** The status bars on a surface of their own, and where it sits on the recorded canvas; null when none show. */
export function drawStatusBars(a: ExtrasAssets, ex: HudExtras, st: HudState, make: (w: number, h: number) => Surface): { x: number; y: number; surface: Surface } | null {
  const b = ex.settings.bars;
  if (!b?.anchor || !barsShown(b, ex.sinceHit) || !st.orbs) return null;
  const rects = barRects(b.anchor, b.width);
  const shown = ([['left', b.left], ['right', b.right]] as const).filter(([, m]) => m !== 'DISABLED' && m !== 'WARMTH');
  if (!shown.length) return null;
  const x0 = Math.min(...shown.map(([k]) => rects[k].x));
  const y0 = Math.min(...shown.map(([k]) => rects[k].y));
  const x1 = Math.max(...shown.map(([k]) => rects[k].x + rects[k].w));
  const y1 = Math.max(...shown.map(([k]) => rects[k].y + rects[k].h));
  const sf = make(x1 - x0, y1 - y0);
  for (const [k, m] of shown) drawBar(sf, a, b, m, st, rects[k], x0, y0);
  return { x: x0, y: y0, surface: sf };
}

/** Whether a tick's settings draw anything on the interface. */
export const hasExtras = (s: PluginSettings) => !!(s.tags || s.charges || s.pouch || s.bars || s.mouse || s.itemStats || s.regen || Object.keys(s.hubx).length);

/** A tick's extras with the viewer's hidden plugins off (overlays/catalog), the same object when none is. */
const maskedExtras = new WeakMap<PluginSettings, { hidden: ReadonlySet<string>; settings: PluginSettings }>();
export function maskExtras(ex: HudExtras | null, hidden: ReadonlySet<string> | undefined): HudExtras | null {
  if (!ex || !hidden?.size) return ex;
  let m = maskedExtras.get(ex.settings);
  if (!m || m.hidden !== hidden) {
    m = { hidden, settings: maskSettings(ex.settings, hidden) };
    maskedExtras.set(ex.settings, m);
  }
  return { ...ex, settings: m.settings };
}

/**
 * The extras at every tick of a replay, or null when it recorded none of these plugins. A tick's
 * `sinceHit` counts from the last hitsplat on the recording player (the plugin hides the bars a while
 * after combat; a hit taken is the nearest the replay records).
 */
export function hudExtrasTimeline(frames: readonly (readonly unknown[])[]): HudExtras[] | null {
  const tl = pluginTimeline(frames);
  if (!tl || !tl.some((t) => hasExtras(t.settings))) return null;
  let last = -Infinity;
  let regen: ReturnType<typeof regenTimeline> | null = null;
  // Custom Vital Bars' rings (overlays/hubx/vitalBars) follow the same regeneration.
  const wantsRegen = (s: PluginSettings) => !!(s.regen || s.hubx.vitalBars);
  if (tl.some((t) => wantsRegen(t.settings))) {
    // Each tick's orbs and prayers, carried from the tick they change on.
    let o: HudOrbs | null = null;
    let p = 0;
    const orbs: (HudOrbs | null)[] = [];
    const pray: number[] = [];
    for (const f of frames) {
      const patch = framePatch(f) as { orbs?: unknown; pray?: unknown } | undefined;
      if (patch && 'orbs' in patch) o = parseOrbs(patch.orbs) ?? o;
      if (patch && typeof patch.pray === 'number') p = patch.pray >>> 0;
      orbs.push(o);
      pray.push(p);
    }
    regen = regenTimeline(orbs, pray, tl.find((t) => t.settings.regen)?.settings.regen?.always);
  }
  const stats = tl.some((t) => t.settings.itemStats) ? itemStatTimeline(frames) : null;
  const hubx = hubxHudTimeline(frames, (j) => tl[Math.min(j, tl.length - 1)].settings.hubx);
  // Item Charges Improved's charges, folded tick by tick (each tick carries only those that changed).
  let ich: ReadonlyMap<string, number> = new Map();
  const ichAt = tl.some((t) => t.settings.charges?.improved)
    ? frames.map((f) => (ich = foldCharges(ich, (framePatch(f) as { ich?: unknown } | undefined)?.ich)))
    : null;
  return tl.map((t, i) => {
    const hits = frames[i]?.[3];
    if (Array.isArray(hits) && hits.some((h) => Array.isArray(h) && h[0] === 'me')) last = i;
    return { settings: t.settings, sinceHit: i - last, ...(regen && wantsRegen(t.settings) ? { regen: regen[i] } : {}), ...(stats && t.settings.itemStats ? { itemStat: stats[i] } : {}), ...(hubx ? { hubx: hubx[i] } : {}), ...(ichAt?.[i]?.size ? { ich: ichAt[i] } : {}) };
  });
}
