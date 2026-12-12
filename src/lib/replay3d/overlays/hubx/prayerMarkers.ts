/**
 * Prayer Markers: boxes the player put round chosen prayers in the prayer book, each its own colour and
 * line width. The plugin keeps its markers as one JSON list in its config (`prayermarkers.markers`) and,
 * while the prayer book shows, outlines each enabled, visible marker's prayer over the interface
 * (ABOVE_WIDGETS): the prayer's widget bounds, which sit 2 pixels out from its 30x30 icon (34x34).
 *
 * Drawn on the HUD layer (hud/draw.ts) from the recorded prayer book (interface 541): the recording has
 * no widget ids, so a prayer is found by its icon (its sprite, lit or greyed), or by its slot when the
 * whole book shows.
 */
import { PRAYERS, SPRITE } from '../../hud/plan';
import type { SideItem } from '../../hud/state';
import { Surface } from '../../hud/surface';
import type { Argb } from '../parse';
import type { HubxPlugin } from './types';

/** The plugin's PrayerInfo names, in the prayer book's order (hud/plan PRAYERS has the same order). */
export const PRAYER_NAMES = [
  'THICK_SKIN',
  'BURST_OF_STRENGTH',
  'CLARITY_OF_THOUGHT',
  'SHARP_EYE',
  'MYSTIC_WILL',
  'ROCK_SKIN',
  'SUPERHUMAN_STRENGTH',
  'IMPROVED_REFLEXES',
  'RAPID_RESTORE',
  'RAPID_HEAL',
  'PROTECT_ITEM',
  'HAWK_EYE',
  'MYSTIC_LORE',
  'STEEL_SKIN',
  'ULTIMATE_STRENGTH',
  'INCREDIBLE_REFLEXES',
  'PROTECT_FROM_MAGIC',
  'PROTECT_FROM_MISSILES',
  'PROTECT_FROM_MELEE',
  'EAGLE_EYE',
  'MYSTIC_MIGHT',
  'RETRIBUTION',
  'REDEMPTION',
  'SMITE',
  'PRESERVE',
  'CHIVALRY',
  'PIETY',
  'RIGOUR',
  'AUGURY',
] as const;
export type PrayerName = (typeof PRAYER_NAMES)[number];

/** Icons a prayer also shows as: Deadeye and Mystic Vigour (lit, greyed) in Eagle Eye's and Mystic Might's places. */
const ALT_ICONS: Partial<Record<PrayerName, readonly number[]>> = { EAGLE_EYE: [1422, 1426], MYSTIC_MIGHT: [1423, 1427] };

/** Each prayer icon's prayer (built on first use: the HUD's modules may still be loading when this one is). */
let byIcon: ReadonlyMap<number, PrayerName> | null = null;
const prayerOfIcon = (sprite: number) =>
  (byIcon ??= new Map(PRAYER_NAMES.flatMap((n, i) => [PRAYERS[i][1], PRAYERS[i][2], ...(ALT_ICONS[n] ?? [])].map((s) => [s, n] as const)))).get(sprite);

/** The filter button's first sprite while the filters are open (red; 1141 white when shut): the plugin draws nothing then. */
const FILTERS_OPEN_SPRITE = 1150;
/** A prayer's widget against its icon: 2 pixels out on each side. */
const WIDGET_PAD = 2;

export interface PrayerMarker {
  prayer: PrayerName;
  colour: Argb;
  /** The outline's stroke width (BasicStroke). */
  width: number;
}

export interface PrayerMarkersSettings {
  /** The enabled, visible markers, in the plugin's list order (later ones over earlier). */
  markers: readonly PrayerMarker[];
  /** Whether the tape has the plugin's config at all (older tapes don't). */
  recorded: boolean;
}

/**
 * The markers from the stored JSON (Gson: prayerInfo by name, overlayColor "#AARRGGBB" with RuneLite's
 * adapter, or {value} without it), dropping invalid ones as the plugin does and hidden or disabled ones.
 */
export function parseMarkers(json: string | undefined): PrayerMarker[] {
  if (!json) return [];
  let list: unknown;
  try {
    list = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: PrayerMarker[] = [];
  for (const m of list.slice(0, 64)) {
    if (!m || typeof m !== 'object') continue;
    const r = m as Record<string, unknown>;
    const prayer = r.prayerInfo;
    if (typeof prayer !== 'string' || !(PRAYER_NAMES as readonly string[]).includes(prayer)) continue;
    const colour = colourOf(r.overlayColor);
    const width = typeof r.borderWidth === 'number' ? r.borderWidth : NaN;
    if (colour == null || typeof r.displayName !== 'string' || !(width > 0.0005)) continue;
    // Gson leaves a field missing from the JSON at the class default (false) when it doesn't run the constructor.
    if (r.enabled !== true || r.visible !== true) continue;
    out.push({ prayer: prayer as PrayerName, colour, width: Math.min(width, 20) });
  }
  return out;
}

function colourOf(v: unknown): Argb | null {
  if (typeof v === 'string') {
    const m = /^#([0-9a-f]{8}|[0-9a-f]{6})$/i.exec(v.trim());
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return (m[1].length === 6 ? 0xff000000 | n : n) >>> 0;
  }
  if (v && typeof v === 'object' && typeof (v as { value?: unknown }).value === 'number') return (v as { value: number }).value >>> 0;
  return null;
}

/** Where each prayer's widget is in the recorded prayer book (canvas pixels), or null while the plugin draws nothing there. */
export function prayerWidgets(items: readonly SideItem[] | undefined): Map<PrayerName, { x: number; y: number; w: number; h: number }> | null {
  if (!items?.length) return null;
  const icons: { x: number; y: number; w: number; h: number; sprite: number }[] = [];
  for (const it of items) {
    if (it.k !== 'sprite') continue;
    if (it.sprite === FILTERS_OPEN_SPRITE) return null;
    if (it.w === it.h && it.w >= 24 && it.w <= 40 && it.sprite !== SPRITE.PRAYER_GLOW) icons.push(it);
  }
  const out = new Map<PrayerName, { x: number; y: number; w: number; h: number }>();
  const box = (i: (typeof icons)[number]) => ({ x: i.x - WIDGET_PAD, y: i.y - WIDGET_PAD, w: i.w + 2 * WIDGET_PAD, h: i.h + 2 * WIDGET_PAD });
  if (icons.length === PRAYER_NAMES.length) {
    // The whole book: each slot is its prayer (an icon this table doesn't know still lands right).
    icons.sort((a, b) => a.y - b.y || a.x - b.x);
    icons.forEach((i, k) => out.set(PRAYER_NAMES[k], box(i)));
  } else
    for (const i of icons) {
      const n = prayerOfIcon(i.sprite);
      if (n && !out.has(n)) out.set(n, box(i));
    }
  return out;
}

/** The outlines to draw: each marker's prayer widget with its colour and stroke (polygon x..x+w, y..y+h). */
export function markerOutlines(s: PrayerMarkersSettings, items: readonly SideItem[] | undefined): { x: number; y: number; w: number; h: number; colour: Argb; width: number }[] {
  if (!s.markers.length) return [];
  const at = prayerWidgets(items);
  if (!at) return [];
  const out: { x: number; y: number; w: number; h: number; colour: Argb; width: number }[] = [];
  for (const m of s.markers) {
    const b = at.get(m.prayer);
    if (b) out.push({ ...b, colour: m.colour, width: m.width });
  }
  return out;
}

/**
 * The markers over the prayer book as a HUD region (recorded canvas pixels), null when none shows. A
 * stroke of width k covers the outline's line and about half of k either side of it, as Java2D draws it.
 */
export function prayerMarkersRegion(s: PrayerMarkersSettings, items: readonly SideItem[] | undefined): { x: number; y: number; surface: Surface } | null {
  const lines = markerOutlines(s, items);
  if (!lines.length) return null;
  const t = (l: (typeof lines)[number]) => Math.max(1, Math.round(l.width));
  const lo = (l: (typeof lines)[number]) => Math.floor((t(l) - 1) / 2);
  const x0 = Math.min(...lines.map((l) => l.x - lo(l)));
  const y0 = Math.min(...lines.map((l) => l.y - lo(l)));
  const x1 = Math.max(...lines.map((l) => l.x + l.w - lo(l) + t(l)));
  const y1 = Math.max(...lines.map((l) => l.y + l.h - lo(l) + t(l)));
  const sf = new Surface(x1 - x0, y1 - y0);
  for (const l of lines) {
    const k = t(l);
    const x = l.x - lo(l) - x0;
    const y = l.y - lo(l) - y0;
    const W = l.w + k;
    const H = l.h + k;
    const rgb = l.colour & 0xffffff;
    const a = l.colour >>> 24;
    sf.fillRect(x, y, W, k, rgb, a);
    sf.fillRect(x, y + H - k, W, k, rgb, a);
    sf.fillRect(x, y + k, k, H - 2 * k, rgb, a);
    sf.fillRect(x + W - k, y + k, k, H - 2 * k, rgb, a);
  }
  return { x: x0, y: y0, surface: sf };
}

export const prayerMarkers: HubxPlugin<PrayerMarkersSettings, undefined> = {
  id: 'prayerMarkers',
  label: 'Prayer Markers',
  hubName: 'prayer-markers',
  enableKey: 'prayermarkersplugin',
  settings: (m) => ({ markers: parseMarkers(m.get('prayermarkers.markers')), recorded: m.has('prayermarkers') || m.has('prayermarkers.markers') }),
};
