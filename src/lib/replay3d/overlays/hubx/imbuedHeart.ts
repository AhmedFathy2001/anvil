/**
 * Imbued Heart Notifier (JuliusAF, hub "imbued-heart-notifier"): the imbued (or saturated) heart in the
 * inventory filled with its highlight colour (yellow, alpha 50) whenever it can be used, and outlined too
 * when asked. Its settings are in the config group "example" (the plugin kept the template's name).
 *
 * The plugin counts from an Invigorate (700 ticks; 500 for the saturated heart) or from the game's "still
 * drained ... in around N minutes" message, and stops at the game's "has regained its magical power". The
 * tape has no menu clicks on items, so an Invigorate is the heart's graphic starting on the player. Like
 * the plugin, it starts out not knowing of any use, so the heart shows ready until one is seen.
 */
import { carried, chatOn, itemIds, removeTags, spotStarts } from './reminderTape';
import type { HubxPlugin, TapeFrame } from './types';
import { bool, colourOr, int, reader, rgba } from './util';
import type { Argb } from '../parse';

export const IMBUED_HEART = 20724;
export const SATURATED_HEART = 27641;
/** SpotanimID.IMBUED_HEART_IMPACT and its two other forms. */
const HEART_GRAPHICS = [1316, 2287, 2288];
const INVIGORATE = 700;
const SATURATED = 500;
const READY = /^Your (saturated|imbued) heart has regained its magical power\.$/;
const BUSY = /The heart is still drained of its power\. Judging by how it feels, it will be ready in around (\d) minutes\./;

export interface ImbuedHeartSettings {
  colour: Argb;
  fill: boolean;
  fillAlpha: number;
  outline: boolean;
}

export function imbuedHeartSettings(m: ReadonlyMap<string, string>): ImbuedHeartSettings {
  const g = reader(m, 'example');
  return { colour: colourOr(g('highlightColor'), rgba(245, 255, 54)), fill: bool(g('fillHeart'), true), fillAlpha: int(g('fillHeartOpacity'), 50, 0, 255), outline: bool(g('outlineHeart'), false) };
}

/** Whether the heart is in use (not highlighted) each tick. */
export function imbuedHeartTimeline(frames: readonly TapeFrame[]): boolean[] {
  const spots = spotStarts(frames);
  const inv = carried<number[]>(frames, (ui) => itemIds(ui.inv), []);
  let since = -1;
  let lasts = 0;
  return frames.map((_, i) => {
    for (const [, , text] of chatOn(frames, i)) {
      if (READY.test(removeTags(text))) since = -1;
      const busy = BUSY.exec(removeTags(text));
      if (busy) {
        lasts = Math.trunc((Number(busy[1]) * 60) / 0.6);
        since = i;
      }
    }
    if (HEART_GRAPHICS.some((g) => spots[i].has(g))) {
      since = i;
      lasts = inv[i].includes(SATURATED_HEART) ? SATURATED : INVIGORATE;
    }
    if (since >= 0 && i > since + lasts) since = -1;
    return since >= 0;
  });
}

/** The pixels drawn over the heart: its outline (when on), then its icon's pixels filled (when on). */
export function heartPaint(s: ImbuedHeartSettings): { outline: Argb | null; fill: Argb | null } {
  return { outline: s.outline ? s.colour : null, fill: s.fill ? ((((s.fillAlpha & 0xff) << 24) | (s.colour & 0xffffff)) >>> 0) : null };
}

export const imbuedHeart: HubxPlugin<ImbuedHeartSettings, boolean> = {
  id: 'imbuedHeart',
  label: 'Imbued Heart Notifier',
  hubName: 'imbued-heart-notifier',
  enableKey: 'imbuedheartnotifierplugin',
  settings: imbuedHeartSettings,
  timeline: (frames) => imbuedHeartTimeline(frames),
};
