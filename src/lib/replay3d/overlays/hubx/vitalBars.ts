/**
 * Custom Vital Bars: hitpoints, prayer, run energy and special attack as bars the player places anywhere
 * (each its own overlay, `CustomVitalBars<Vital>Overlay`, at its moved place, else the canvas's top
 * left), drawn under the interfaces. Each bar: a black frame, a dark background, the fill in the vital's
 * colour (pulsing below or above a threshold), a ring round it that fills with the vital's regeneration,
 * and its value as text in RuneScape Small. All four are off until the player switches them on.
 *
 * Drawn on the HUD layer (hud/draw.ts), in the recorded canvas's pixels, from the orbs on the tape.
 */
import { FONT, SKILL_ICONS, SPRITE, RUN_ICON } from '../../hud/plan';
import type { HudState } from '../../hud/state';
import { Surface } from '../../hud/surface';
import type { Argb, RuneLiteLook } from '../parse';
import type { HubxPlugin } from './types';
import { bool, colourOr, int, num, oneOf, reader, rgba } from './util';

/** The plugin's config group (spaces and all). */
export const GROUP = 'Custom Vital Bars';

export const VITALS = ['hitpoints', 'prayer', 'energy', 'special'] as const;
export type Vital = (typeof VITALS)[number];

const DIRECTIONS = ['LEFT', 'RIGHT', 'TOP', 'BOTTOM', 'MIDDLE_VERTICAL', 'MIDDLE_HORIZONTAL'] as const;
export type Fullness = (typeof DIRECTIONS)[number];
const PLACES = ['TOP', 'BOTTOM', 'LEFT', 'RIGHT', 'CENTRE'] as const;
export type Placement = (typeof PLACES)[number];
const FORMATS = ['SHOW_CURRENT_AND_MAXIMUM', 'SHOW_CURRENT', 'SHOW_PERCENTAGE', 'HIDE'] as const;
export type TextFormat = (typeof FORMATS)[number];
const GLOWS = ['ABOVE_PERCENTAGE', 'ABOVE_FLAT_VALUE', 'BELOW_PERCENTAGE', 'BELOW_FLAT_VALUE', 'NONE'] as const;
export type GlowMode = (typeof GLOWS)[number];
const PROGRESS = ['SHOW_NATURAL_AND_CONSUMABLE_PROGRESS', 'SHOW_NATURAL_PROGRESS_ONLY', 'SHOW_CONSUMABLE_PROGRESS_ONLY', 'HIDE'] as const;
export type ProgressSelection = (typeof PROGRESS)[number];

export interface BarSettings {
  show: boolean;
  w: number;
  h: number;
  dir: Fullness;
  format: TextFormat;
  textAt: Placement;
  textDx: number;
  textDy: number;
  glow: GlowMode;
  glowValue: number;
  /** The ring's thickness (0: none). */
  outline: number;
  progress: ProgressSelection;
  /** The ring stays empty while the vital is full (RELATED_STAT_AT_MAX). */
  progressStopsAtMax: boolean;
  iconScale: number;
  iconAt: Placement;
  iconDx: number;
  iconDy: number;
  /** Ticks after combat the bar hides (0: always shown). */
  hideAfter: number;
  hideWhenSidebarClosed: boolean;
  text: Argb;
  textOutline: boolean;
  frame: Argb;
  background: Argb;
  main: Argb;
  /** Hitpoints: poisoned, envenomed. Prayer: any prayer on. */
  poisoned: Argb;
  envenomed: Argb;
  active: Argb;
}

export interface VitalBarsSettings {
  bars: Readonly<Record<Vital, BarSettings>>;
  /** Hidden while a large interface (the bank, a shop, the world map...) is open. */
  hideForInterfaces: boolean;
}

/** Each vital's own text-offset and text-format key names (the plugin's spellings). */
const KEYS: Record<Vital, { dx: string; format: string; frames: string }> = {
  hitpoints: { dx: 'hitpointstextOffsetX', format: 'hitpointsTextFormat', frames: 'hitpointsFramesColour' },
  prayer: { dx: 'prayerTextOffsetX', format: 'prayerTextFormat', frames: 'prayerFramesColour' },
  energy: { dx: 'energyTextOffsetX', format: 'energyTexFormat', frames: 'energyFramesColour' },
  special: { dx: 'specialTextOffsetX', format: 'specialTextFormat', frames: 'specialFramesColour' },
};
const SHOW_KEY: Record<Vital, string> = { hitpoints: 'showHitpoints', prayer: 'showPrayer', energy: 'showEnergy', special: 'showSpecial' };
const HIDE_KEY: Record<Vital, string> = { hitpoints: 'Hitpoints', prayer: 'Prayer', energy: 'Energy', special: 'Special' };

/** ComponentConstants.STANDARD_WIDTH. */
const STANDARD_WIDTH = 129;

/** A java.awt.Dimension as ConfigManager stores it ("129x15"). */
function dimension(v: string | undefined, d: [number, number]): [number, number] {
  const m = /^(\d{1,4})x(\d{1,4})$/.exec(v ?? '');
  return m ? [Math.min(+m[1], 2000), Math.min(+m[2], 2000)] : d;
}

function barSettings(m: ReadonlyMap<string, string>, v: Vital): BarSettings {
  const g = reader(m, GROUP);
  const k = (s: string) => g(`${v}${s}`);
  const [w, h] = dimension(k('Size'), [STANDARD_WIDTH, 15]);
  const mains: Record<Vital, Argb> = { hitpoints: rgba(225, 35, 0, 175), prayer: rgba(50, 200, 200, 175), energy: rgba(199, 174, 0, 175), special: rgba(3, 153, 0, 175) };
  const above = v === 'special';
  return {
    show: bool(g(SHOW_KEY[v]), false),
    w,
    h,
    dir: oneOf(k('FullnessDirection'), DIRECTIONS, 'RIGHT'),
    format: oneOf(g(KEYS[v].format), FORMATS, v === 'hitpoints' || v === 'prayer' ? 'SHOW_CURRENT_AND_MAXIMUM' : 'SHOW_CURRENT'),
    textAt: oneOf(k('TextPosition'), PLACES, 'TOP'),
    textDx: int(g(KEYS[v].dx), 0, -9999, 9999),
    textDy: int(k('TextOffsetY'), 0, -9999, 9999),
    glow: oneOf(k('GlowThresholdMode'), GLOWS, above ? 'ABOVE_PERCENTAGE' : 'BELOW_PERCENTAGE'),
    glowValue: int(k('GlowThresholdValue'), 10, -1e9, 1e9),
    outline: int(k('OutlineThickness'), 3, 0, 5),
    progress: oneOf(k('OutlineProgressSelection'), PROGRESS, above ? 'SHOW_NATURAL_PROGRESS_ONLY' : 'SHOW_NATURAL_AND_CONSUMABLE_PROGRESS'),
    progressStopsAtMax: k('OutlineProgressThreshold') !== 'NO_THRESHOLD',
    iconScale: num(k('IconScale'), 0, 0, 10),
    iconAt: oneOf(k('IconPosition'), PLACES, 'LEFT'),
    iconDx: int(k('IconOffsetX'), 0, -9999, 9999),
    iconDy: int(k('IconOffsetY'), 0, -9999, 9999),
    hideAfter: int(g(`hide${HIDE_KEY[v]}AfterCombatDelay`), 0, 0, 1e6),
    hideWhenSidebarClosed: bool(g(`hide${HIDE_KEY[v]}WhenSidebarPanelClosed`), false),
    text: colourOr(k('TextColour'), 0xffffffff),
    textOutline: bool(k('TextOutline'), false),
    frame: colourOr(g(KEYS[v].frames), rgba(0, 0, 0, 255)),
    background: colourOr(k('BackgroundColour'), rgba(0, 0, 0, 150)),
    main: colourOr(k('MainColour'), mains[v]),
    poisoned: colourOr(k('PoisonedColour'), rgba(0, 145, 0, 175)),
    envenomed: colourOr(k('EnvenomedColour'), rgba(0, 65, 0, 175)),
    active: colourOr(k('ActiveColour'), rgba(57, 255, 186, 175)),
  };
}

export function vitalBarsSettings(m: ReadonlyMap<string, string>): VitalBarsSettings {
  return {
    bars: { hitpoints: barSettings(m, 'hitpoints'), prayer: barSettings(m, 'prayer'), energy: barSettings(m, 'energy'), special: barSettings(m, 'special') },
    hideForInterfaces: bool(m.get(`${GROUP}.hideWhenLargeInterfacePanelsOpen`), true),
  };
}

/** The interfaces the plugin hides its bars for (hideWhenLargeInterfacePanelsOpen): bank, bank PIN, deposit box, shops, trade, the exchange, storage, scrolls, logs, the world map and the like. */
export const LARGE_INTERFACES: ReadonlySet<number> = new Set([12, 15, 213, 192, 381, 630, 741, 187, 25, 271, 550, 724, 725, 625, 203, 73, 336, 301, 421, 467, 238, 85, 4, 621, 549, 595]);

/** CustomVitalBarsComponent.getBarSize: `size` scaled by current over base, full from base on. */
export function barSize(base: number, current: number, size: number): number {
  const r = current / base;
  if (r >= 1) return size;
  return Math.round(r * size) || 0;
}

/** A fill as Graphics.fillRect takes it (x, y, w, h), in the bar's own pixels (its top-left at 0, 0). */
export type Rect = [number, number, number, number];

/** The bar's fill rectangles for `cur` of `max` (one, or two for the middle directions). */
export function fillRects(dir: Fullness, w: number, h: number, cur: number, max: number): Rect[] {
  const B = 1;
  let eX = 0;
  let eY = 0;
  let fw = barSize(max, cur, w);
  let fh = h;
  if (dir === 'TOP') {
    fh = barSize(max, cur, h);
    fw = w;
    eY += h - fh;
  } else if (dir === 'BOTTOM') {
    fh = barSize(max, cur, h);
    fw = w;
  } else if (dir === 'LEFT') eX += w - fw;
  else if (dir === 'MIDDLE_VERTICAL') {
    fh = barSize(max, cur, Math.trunc(h / 2)) + B;
    fw = w;
    eY += Math.trunc(h / 2) - fh + B;
  } else if (dir === 'MIDDLE_HORIZONTAL') {
    fw = barSize(max, cur, Math.trunc(w / 2)) + B;
    eX += Math.trunc(w / 2) - fw + B;
  }
  const out: Rect[] = [[eX + B, eY + B, fw - B, fh - B - (dir === 'MIDDLE_VERTICAL' ? B : 0)]];
  if (dir === 'MIDDLE_VERTICAL') out.push([B, Math.trunc(h / 2), fw - B, fh - B]);
  if (dir === 'MIDDLE_HORIZONTAL') out.push([Math.trunc(w / 2) + B, B, fw - B - B, fh - B]);
  return out;
}

/**
 * The ring's filled part at `progress` (0 to 1), clipped by the caller to the ring: between the box o
 * pixels out from the bar (w + 2o + 1 wide) and the bar's own box (w + 1 wide).
 */
export function ringFill(dir: Fullness, w: number, h: number, o: number, progress: number): Rect[] {
  const B = 1;
  const pct = Math.floor(progress * 100);
  const W = w + 2 * o + B;
  const H = h + 2 * o + B;
  if (dir === 'TOP') {
    const f = barSize(100, pct, H);
    return [[-o, -o + (H - f), W, H - (H - f)]];
  }
  if (dir === 'BOTTOM') return [[-o, -o, W, barSize(100, pct, H)]];
  if (dir === 'LEFT') {
    const f = barSize(100, pct, W);
    return [[-o + (W - f), -o, W, H]];
  }
  if (dir === 'RIGHT') return [[-o, -o, barSize(100, pct, W), H]];
  if (dir === 'MIDDLE_VERTICAL') {
    const full = Math.trunc(h / 2) + B + o;
    const f = barSize(100, pct, full);
    return [
      [-o, -B - o + (full - f), W, f + (f > 0 ? 1 : 0)],
      [-o, Math.trunc(h / 2) + B, W, f],
    ];
  }
  const full = Math.trunc(w / 2) + B + o;
  const f = barSize(100, pct, full);
  return [
    [Math.trunc(w / 2) - f, -o, f, H],
    [Math.trunc(w / 2), -o, f, H],
  ];
}

/** The bar's label: its value, value and most, or percentage (rounded down). */
export function barText(format: TextFormat, cur: number, max: number): string | null {
  if (format === 'HIDE') return null;
  if (format === 'SHOW_CURRENT_AND_MAXIMUM') return `${cur} / ${max}`;
  if (format === 'SHOW_PERCENTAGE') return `${max > 0 ? Math.floor((cur * 100) / max) : 0}%`;
  return String(cur);
}

/** The label's baseline start against the bar's top-left (renderText), for text `tw` wide in a font `th` high. */
export function textAt(at: Placement, w: number, h: number, o: number, tw: number, th: number): [number, number] {
  const ring = Math.floor(o * 1.75);
  const mid = Math.trunc(h / 2) + Math.trunc(th / 2);
  if (at === 'CENTRE') return [Math.trunc(w / 2) - Math.trunc(tw / 2), mid];
  if (at === 'BOTTOM') return [Math.trunc(w / 2) - Math.trunc(tw / 2), h + th + ring];
  if (at === 'LEFT') return [-Math.floor(tw * 1.125) - ring, mid];
  if (at === 'RIGHT') return [w + 4 + ring, mid];
  return [Math.trunc(w / 2) - Math.trunc(tw / 2), -ring];
}

/** Whether the bar pulses at cur of max. */
export function glowing(mode: GlowMode, value: number, cur: number, max: number): boolean {
  const pct = (cur * 100) / max;
  if (mode === 'ABOVE_PERCENTAGE') return pct > value;
  if (mode === 'ABOVE_FLAT_VALUE') return cur > value;
  if (mode === 'BELOW_PERCENTAGE') return pct < value;
  if (mode === 'BELOW_FLAT_VALUE') return cur < value;
  return false;
}

/** The pulse's alpha: 3 a drawn frame between 50 and 255 and back (frames taken as 20 ms). */
export function pulseAlpha(frame: number): number {
  const span = 255 - 50;
  const p = (((Math.floor(frame) * 3) % (2 * span)) + 2 * span) % (2 * span);
  return p <= span ? 255 - p : 50 + (p - span);
}

/** The vital's value and most from the orbs (the plugin's: energy and special as whole percents). */
export function vitalValue(v: Vital, o: NonNullable<HudState['orbs']>): [number, number] {
  if (v === 'hitpoints') return [o.hp, o.maxHp];
  if (v === 'prayer') return [o.prayer, o.maxPrayer];
  if (v === 'energy') return [o.run, 100];
  return [o.spec, 100];
}

/** The fill's colour: hitpoints by poison (varp 102), prayer while any prayer is on. */
export function vitalColour(v: Vital, b: BarSettings, o: NonNullable<HudState['orbs']>, prayers: number): Argb {
  if (v === 'hitpoints') {
    const p = o.poison ?? 0;
    return p >= 1_000_000 ? b.envenomed : p > 0 ? b.poisoned : b.main;
  }
  if (v === 'prayer') return prayers !== 0 ? b.active : b.main;
  return b.main;
}

/**
 * How far round the ring is (0 to 1): hitpoints and special from their regeneration (Regeneration
 * Meter's timeline), empty at full while the bar stops there; prayer and run energy are not known.
 */
export function ringProgress(v: Vital, b: BarSettings, cur: number, max: number, regen: { hp: number | null; spec: number | null } | undefined, sub: number): number {
  if (b.progress === 'HIDE' || b.progress === 'SHOW_CONSUMABLE_PROGRESS_ONLY') return 0;
  if (v === 'hitpoints') {
    if (cur === max && b.progressStopsAtMax) return 0;
    const r = regen?.hp == null ? 0 : Math.min(1, regen.hp + sub / 100);
    return cur > max ? 1 - r : r;
  }
  if (v === 'special') return cur >= 100 || regen?.spec == null ? 0 : Math.min(1, regen.spec + sub / 50);
  return 0;
}

/** What the drawing needs from the HUD (hud/runelite ExtrasAssets has these). */
export interface BarAssets {
  font(id: number): { draw(s: Surface, text: string, x: number, y: number, rgb: number, shadow?: number, alpha?: number): void; width(text: string): number } | null;
  sprite(id: number): import('../../hud/sprites').SpriteFrame | undefined;
}

/** RuneScape Small's FontMetrics height (hud/runelite SMALL_FONT_HEIGHT). */
const SMALL_HEIGHT = 12;
const OVERLAY_NAMES: Record<Vital, string> = {
  hitpoints: 'CustomVitalBarsHitpointsOverlay',
  prayer: 'CustomVitalBarsPrayerOverlay',
  energy: 'CustomVitalBarsEnergyOverlay',
  special: 'CustomVitalBarsSpecialOverlay',
};
/** Each bar's icon (cache sprites for the plugin's own pictures), read when drawn: the HUD's modules may still be loading when this one is. */
const iconOf = (v: Vital) => ({ hitpoints: SPRITE.ORB_ICON_HITPOINTS, prayer: SKILL_ICONS[5], energy: RUN_ICON, special: SPRITE.ORB_ICON_SPECIAL })[v];

/** One bar onto `sf` with its top-left at (x, y). */
function drawBar(sf: Surface, a: BarAssets, v: Vital, b: BarSettings, cur: number, max: number, colour: Argb, progress: number, frame: number, x: number, y: number): void {
  const { w, h, outline: o } = b;
  const rgb = (c: Argb) => c & 0xffffff;
  const al = (c: Argb) => c >>> 24;
  const rect = (r: Rect, c: Argb, clip?: (px: number, py: number) => boolean) => {
    for (let yy = r[1]; yy < r[1] + r[3]; yy++) for (let xx = r[0]; xx < r[0] + r[2]; xx++) if (!clip || clip(xx, yy)) sf.plot(x + xx, y + yy, rgb(c), al(c));
  };
  const drawRect = (rx: number, ry: number, rw: number, rh: number, c: Argb) => {
    rect([rx, ry, rw + 1, 1], c);
    rect([rx, ry + rh, rw + 1, 1], c);
    rect([rx, ry + 1, 1, rh - 1], c);
    rect([rx + rw, ry + 1, 1, rh - 1], c);
  };
  if (o > 0) {
    drawRect(-o - 1, -o - 1, w + 2 * o + 2, h + 2 * o + 2, b.frame);
    if (b.progress !== 'HIDE' && progress > 0) {
      // The ring: inside the box o out, outside the bar's own box (w + 1 by h + 1).
      const inRing = (px: number, py: number) => px >= -o && py >= -o && px < w + o + 1 && py < h + o + 1 && !(px >= 0 && py >= 0 && px < w + 1 && py < h + 1);
      for (const r of ringFill(b.dir, w, h, o, progress)) rect(r, colour, inRing);
    }
  }
  drawRect(0, 0, w, h, b.frame);
  rect([0, 0, w, h], b.background);
  const fill = glowing(b.glow, b.glowValue, cur, max) ? ((pulseAlpha(frame) << 24) | (colour & 0xffffff)) >>> 0 : colour;
  for (const r of fillRects(b.dir, w, h, cur, max)) rect(r, fill);
  const text = barText(b.format, cur, max);
  const f = text ? a.font(FONT.P11) : null;
  if (text && f) {
    const [tx, ty] = textAt(b.textAt, w, h, o, f.width(text), SMALL_HEIGHT);
    const px = x + tx + b.textDx;
    const py = y + ty + b.textDy;
    if (b.textOutline) {
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) f.draw(sf, text, px + dx, py + dy, 0x000000, -1, al(b.text));
      f.draw(sf, text, px, py, rgb(b.text), -1, al(b.text));
    } else f.draw(sf, text, px, py, rgb(b.text), 0x000000, al(b.text));
  }
  if (b.iconScale > 0) {
    const icon = a.sprite(iconOf(v));
    if (icon) {
      const iw = icon.width * b.iconScale;
      const ih = icon.height * b.iconScale;
      const ring = Math.floor(o * 1.75);
      let ix = Math.trunc(Math.trunc(w / 2) - iw / 2);
      let iy = -(h + ring);
      if (b.iconAt === 'CENTRE') iy = 0;
      else if (b.iconAt === 'BOTTOM') iy = h + ring;
      else if (b.iconAt === 'LEFT') [ix, iy] = [-Math.floor(iw * 1.125) - ring, 0];
      else if (b.iconAt === 'RIGHT') [ix, iy] = [w + 4 + ring, 0];
      sf.spriteScaled({ ...icon, offsetX: 0, offsetY: 0 }, x + ix + b.iconDx, y + iy + b.iconDy, Math.trunc(iw), Math.trunc(ih));
    }
  }
}

/** OverlayRenderer's snap corners round the game view (panels.ts snapCorners, without the import cycle panels brings). */
function snapCorners(vp: { x: number; y: number; w: number; h: number }, canvasW: number, resized: boolean): Record<string, [number, number]> {
  const tl: [number, number] = [vp.x + 5, vp.y + 20];
  const tc: [number, number] = [vp.x + Math.trunc(vp.w / 2), vp.y + 5];
  const tr: [number, number] = [vp.x + vp.w - 5, tc[1]];
  const bl: [number, number] = [tl[0], vp.y + vp.h - 5];
  const br: [number, number] = [tr[0], bl[1]];
  return { TOP_LEFT: tl, TOP_CENTER: tc, TOP_RIGHT: tr, BOTTOM_LEFT: bl, BOTTOM_RIGHT: br, ABOVE_CHATBOX_RIGHT: [...br], CANVAS_TOP_RIGHT: resized ? [canvasW, 0] : [...tr] };
}

/** The fixed-size client's game view (canvas pixels): the snap corners sit round it. */
const FIXED_CANVAS = [765, 503] as const;
const FIXED_VIEW = { x: 4, y: 4, w: 512, h: 334 };
/** OverlayRenderer.PADDING between overlays snapped to one corner. */
const PADDING = 2;

/**
 * Where each bar's overlay is drawn (canvas pixels), kept on the canvas: its moved place; else, snapped to
 * a corner (preferredPosition), there, the plugin's bars stacking in their order; else the canvas's top
 * left (a dynamic overlay's own bounds). Other overlays in the same corner are not counted.
 */
export function barPlaces(bars: readonly { v: Vital; b: BarSettings }[], look: RuneLiteLook | undefined, canvas: readonly [number, number]): [number, number][] {
  const resized = canvas[0] !== FIXED_CANVAS[0] || canvas[1] !== FIXED_CANVAS[1];
  const vp = resized ? { x: 0, y: 0, w: canvas[0], h: canvas[1] } : FIXED_VIEW;
  const corners = snapCorners(vp, canvas[0], resized);
  const clamp = (x: number, y: number, w: number, h: number): [number, number] => [Math.max(0, Math.min(x, canvas[0] - w)), Math.max(0, Math.min(y, canvas[1] - h))];
  return bars.map(({ v, b }) => {
    const place = look?.places.get(OVERLAY_NAMES[v]);
    if (place?.location) {
      // Measured from the canvas's right or bottom side or centre when the player moved it there (originX/Y).
      const o = place as { originX?: string; originY?: string };
      const [lx, ly] = place.location;
      const x = o.originX === 'RIGHT' ? canvas[0] + lx : o.originX === 'CENTER' ? Math.trunc(canvas[0] / 2) + lx : lx;
      const y = o.originY === 'BOTTOM' ? canvas[1] + ly : o.originY === 'CENTER' ? Math.trunc(canvas[1] / 2) + ly : ly;
      return clamp(x, y, b.w, b.h);
    }
    const p = place?.position;
    if (!p) return clamp(0, 0, b.w, b.h);
    const c = corners[p];
    const [tx, ty] = p === 'TOP_CENTER' ? [-Math.trunc(b.w / 2), 0] : p === 'BOTTOM_LEFT' ? [0, -b.h] : p === 'BOTTOM_RIGHT' || p === 'ABOVE_CHATBOX_RIGHT' ? [-b.w, -b.h] : p === 'TOP_RIGHT' || p === 'CANVAS_TOP_RIGHT' ? [-b.w, 0] : [0, 0];
    const at = clamp(c[0] + tx, c[1] + ty, b.w, b.h);
    if (p === 'BOTTOM_LEFT') c[0] = Math.max(c[0], at[0] + b.w + PADDING);
    else if (p === 'BOTTOM_RIGHT') c[0] = Math.min(c[0], at[0] - PADDING);
    else if (p === 'ABOVE_CHATBOX_RIGHT') c[1] = Math.min(c[1], at[1] - PADDING);
    else c[1] = Math.max(c[1], at[1] + b.h + PADDING);
    return at;
  });
}

/** What a HUD frame tells the bars. */
export interface VitalsNow {
  st: HudState;
  /** The HUD's interfaces this frame (open groups). */
  groups: ReadonlySet<number>;
  canvas: readonly [number, number];
  look?: RuneLiteLook;
  /** Ticks since a hitsplat on the player (hud/runelite HudExtras.sinceHit). */
  sinceHit: number;
  regen?: { hp: number | null; spec: number | null };
  /** Replay time in ticks. */
  t: number;
}

/** The bars shown now, each with its place, value and colour. */
export function shownBars(s: VitalBarsSettings, n: VitalsNow): { v: Vital; b: BarSettings; at: [number, number]; cur: number; max: number; colour: Argb; progress: number }[] {
  const o = n.st.orbs;
  if (!o) return [];
  if (s.hideForInterfaces && [...n.groups].some((g) => LARGE_INTERFACES.has(g))) return [];
  const sub = n.t - Math.floor(n.t);
  const out: { v: Vital; b: BarSettings; at: [number, number]; cur: number; max: number; colour: Argb; progress: number }[] = [];
  for (const v of VITALS) {
    const b = s.bars[v];
    if (!b.show || b.w <= 0 || b.h <= 0) continue;
    // Hidden a while after combat (a hit taken standing in for the plugin's attacking an NPC).
    if (b.hideAfter > 0 && n.sinceHit >= b.hideAfter) continue;
    if (b.hideWhenSidebarClosed && n.st.openTab < 0) continue;
    const [cur, max] = vitalValue(v, o);
    if (max <= 0) continue;
    out.push({ v, b, at: [0, 0], cur, max, colour: vitalColour(v, b, o, n.st.pray), progress: ringProgress(v, b, cur, max, n.regen, sub) });
  }
  barPlaces(out, n.look, n.canvas).forEach((p, i) => (out[i].at = p));
  return out;
}

/** The bars as one HUD region (canvas pixels), or null when none shows. */
export function vitalBarsRegion(a: BarAssets, s: VitalBarsSettings, n: VitalsNow): { x: number; y: number; surface: Surface } | null {
  const bars = shownBars(s, n);
  if (!bars.length) return null;
  // Room round each bar for its ring, label and icon.
  const pad = 80;
  const x0 = Math.max(0, Math.min(...bars.map((r) => r.at[0])) - pad);
  const y0 = Math.max(0, Math.min(...bars.map((r) => r.at[1])) - pad);
  const x1 = Math.min(n.canvas[0], Math.max(...bars.map((r) => r.at[0] + r.b.w)) + pad);
  const y1 = Math.min(n.canvas[1], Math.max(...bars.map((r) => r.at[1] + r.b.h)) + pad);
  if (x1 <= x0 || y1 <= y0) return null;
  const sf = new Surface(x1 - x0, y1 - y0);
  const frame = (n.t * 600) / 20;
  for (const r of bars) drawBar(sf, a, r.v, r.b, r.cur, r.max, r.colour, r.progress, frame, r.at[0] - x0, r.at[1] - y0);
  return { x: x0, y: y0, surface: sf };
}

export const vitalBars: HubxPlugin<VitalBarsSettings, undefined> = {
  id: 'vitalBars',
  label: 'Custom Vital Bars',
  hubName: 'custom-vital-bars',
  enableKey: 'customvitalbarsplugin',
  settings: vitalBarsSettings,
};
