/**
 * RuneLite's Prayer plugin, its flick helper on the prayer orb (PrayerFlickOverlay, ABOVE_WIDGETS): a
 * 1 pixel line sweeping across the orb once a game tick, tallest mid-tick, so a flick can be timed. Shown
 * while any prayer is on (or always, with "Never hide prayer flick helper") when its place is the orb or
 * both (the default is none). Its colour is the flick colour (cyan).
 *
 * Drawn on the HUD (hubx/hud.ts) at the recorded prayer orb: the second orb frame from the top. The
 * plugin times the sweep from each game tick; the replay's ticks stand in. Adapted from RuneLite
 * (BSD-2-Clause, see THIRD_PARTY_NOTICES.md).
 */
import type { Argb } from '../parse';
import type { HubxPlugin } from './types';
import { bool, colourOr, oneOf } from './util';

export interface PrayerFlickSettings {
  colour: Argb;
  always: boolean;
}

const PLACES = ['NONE', 'PRAYER_ORB', 'PRAYER_BAR', 'BOTH'] as const;

/** Whether the helper is on the orb (group "prayer"; recordings before Reel recorded it: no). */
export function prayerFlickDrawn(m: ReadonlyMap<string, string>): boolean {
  const at = oneOf(m.get('prayer.prayerFlickLocation'), PLACES, 'NONE');
  return m.has('prayer') && (at === 'PRAYER_ORB' || at === 'BOTH');
}

export function prayerFlickSettings(m: ReadonlyMap<string, string>): PrayerFlickSettings {
  return { colour: colourOr(m.get('prayer.prayerFlickColor'), 0xff00ffff), always: bool(m.get('prayer.prayerFlickAlwaysOn'), false) };
}

/**
 * The line at tick progress `f` (0 to 1) on the orb's widget (canvas pixels: its x, y and height): its
 * column, top and height, or null when it draws nothing.
 */
export function flickLine(orb: { x: number; y: number; h: number }, f: number): { x: number; y: number; h: number } | null {
  if (orb.x <= 0) return null;
  // The orb's bounds hold its number too: the plugin takes the height for the width.
  const size = Math.trunc(orb.h);
  const t = f * Math.PI;
  const dx = Math.trunc((-Math.cos(t) * size) / 2) + Math.trunc(size / 2);
  const h = Math.trunc(Math.sin(t) * size);
  if (h <= 0) return null;
  return { x: orb.x + 24 + dx, y: orb.y - 1 + (Math.trunc(size / 2) - Math.trunc(h / 2)), h };
}

export const prayerFlick: HubxPlugin<PrayerFlickSettings, undefined> = {
  id: 'prayerFlick',
  label: 'Prayer flick helper',
  hubName: null,
  enableKey: 'prayerplugin',
  drawn: prayerFlickDrawn,
  settings: prayerFlickSettings,
};
