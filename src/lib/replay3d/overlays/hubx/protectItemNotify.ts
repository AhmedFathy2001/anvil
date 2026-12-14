/**
 * Protect Item Notify (cubeee, hub "protect-item-notifier"): its icon (a looting bag crossed out, 150 by
 * 148, scaled by its setting) in the bottom left whenever Protect Item is off, or with "PvP only" only in
 * the Wilderness. An ImageComponent at PRIORITY_MED, over everything (ALWAYS_ON_TOP).
 *
 * From the tape: the active prayers (`pray`, varp 83: Protect Item is bit 10) and the Wilderness (varbit
 * 5963, else the player's tile). Not recorded: the world's type, so PvP and high-risk worlds read as
 * ordinary ones, and Leagues' Ruinous Powers prayer book.
 */
import { carried } from './reminderTape';
import type { HubxPlugin, TapeFrame } from './types';
import { bool, num, reader } from './util';
import { inWilderness } from './wildernessLines';

export interface ProtectItemNotifySettings {
  scale: number;
  pvpOnly: boolean;
}

export function protectItemNotifySettings(m: ReadonlyMap<string, string>): ProtectItemNotifySettings {
  const g = reader(m, 'protectitemnotify');
  return { scale: num(g('scale'), 1, -100, 100), pvpOnly: bool(g('pvponly'), false) };
}

/** Prayer bit of Protect Item in varp 83. */
const PROTECT_ITEM_BIT = 10;
const IMAGE_W = 150;
const IMAGE_H = 148;
const PRIORITY_MED = 0.5;

/** Whether the icon shows each tick (the plugin reads the prayers on each game tick). */
export function protectItemNotifyTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => ProtectItemNotifySettings | null): boolean[] {
  const pray = carried<number | null>(frames, (ui) => (typeof ui.pray === 'number' ? ui.pray : undefined), null);
  const wild = inWilderness(frames);
  return frames.map((_, i) => {
    const s = settingsAt(i);
    const p = pray[i];
    if (!s || p == null || (p >>> PROTECT_ITEM_BIT) & 1) return false;
    return !s.pvpOnly || wild[i];
  });
}

/** The drawn size: the image scaled (unscaled at 1 or at or below 0), each side kept within the canvas. */
export function iconSize(scale: number, canvas: readonly [number, number]): [number, number] {
  if (scale === 1 || scale <= 0) return [IMAGE_W, IMAGE_H];
  return [Math.trunc(Math.min(IMAGE_W * scale, canvas[0])), Math.trunc(Math.min(IMAGE_H * scale, canvas[1]))];
}

let image: HTMLImageElement | null = null;
function icon(): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  if (!image) {
    image = new Image();
    image.src = '/replay-overlays/protect-item.png';
  }
  return image.complete && image.naturalWidth > 0 ? image : null;
}

export const protectItemNotify: HubxPlugin<ProtectItemNotifySettings, boolean> = {
  id: 'protectItemNotify',
  label: 'Protect Item Notify',
  hubName: 'protect-item-notifier',
  enableKey: 'protectitemnotifyplugin',
  settings: protectItemNotifySettings,
  timeline: protectItemNotifyTimeline,
  panels(x, s, show) {
    const im = show ? icon() : null;
    if (!im) return [];
    const [w, h] = iconSize(s.scale, [x.w / x.scale, x.h / x.scale]);
    // The image is scaled to fit inside w x h keeping its shape (the smaller of the two ratios).
    const k = Math.min(w / IMAGE_W, h / IMAGE_H);
    return [{ name: 'ProtectItemNotifyOverlay', position: 'BOTTOM_LEFT', priority: PRIORITY_MED, w, h, draw: (c, px, py) => c.drawImage(im, px, py, IMAGE_W * k, IMAGE_H * k) }];
  },
};
