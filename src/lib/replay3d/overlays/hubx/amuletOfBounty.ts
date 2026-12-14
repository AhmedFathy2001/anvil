/**
 * Amulet Of Bounty Alerter (michaelma4, hub "amulet-of-bounty-alerter"): while the player isn't wearing
 * an Amulet of bounty, a red panel in the bottom right ("You are not wearing an Amulet Of Bounty!", 150
 * wide, background red at half alpha) and a green box over the amulet in the inventory. With "Only active
 * near allotment" (on by default) both show only inside one of its allotment areas.
 *
 * Read from the tape: the worn amulet (`eq` slot 2), the player's tile and plane. The panel is drawn with
 * RuneLite's others; the inventory box on the HUD (hubx/hud.ts). Pure apart from the drawing.
 */
import { carried, itemIds, PRIORITY_DEFAULT, reminderPanel } from './reminderTape';
import type { HubxPlugin, TapeFrame } from './types';
import { bool, reader, rgba } from './util';
import { meTiles } from './wildernessLines';

export const AMULET_OF_BOUNTY = 21140;
const AMULET_SLOT = 2;

/** The plugin's ALLOTMENT_AREAS, WorldArea(x, y, width, height, plane 0). */
const ALLOTMENTS: readonly (readonly [number, number, number, number])[] = [
  [3044, 3299, 25, 18],
  [3589, 3517, 30, 22],
  [2800, 3455, 21, 18],
  [2659, 3366, 18, 17],
  [1726, 3543, 20, 23],
  [3790, 2831, 13, 12],
  [1254, 3719, 26, 23],
  [3286, 6087, 12, 25],
  [1577, 3089, 22, 19],
];

export interface AmuletOfBountySettings {
  onlyNearAllotment: boolean;
  highlightInInventory: boolean;
}

export function amuletOfBountySettings(m: ReadonlyMap<string, string>): AmuletOfBountySettings {
  const g = reader(m, 'amuletOfBounty');
  return { onlyNearAllotment: bool(g('onlyActiveNearAllotment'), true), highlightInInventory: bool(g('highlightAmuletOfBountyInInventory'), true) };
}

export const nearAllotment = (x: number, y: number, plane: number) => plane === 0 && ALLOTMENTS.some(([ax, ay, w, h]) => x >= ax && x < ax + w && y >= ay && y < ay + h);

/** Whether the alert shows each tick (the panel, and the inventory box when that's on): not wearing it, and near an allotment or not asked to be. */
export function amuletOfBountyTimeline(frames: readonly TapeFrame[], settingsAt: (i: number) => AmuletOfBountySettings | null): boolean[] {
  const worn = carried<number>(frames, (ui) => itemIds(ui.eq)?.[AMULET_SLOT] ?? (Array.isArray(ui.eq) ? -1 : undefined), -1);
  const at = meTiles(frames);
  return frames.map((f, i) => {
    const s = settingsAt(i);
    const p = at[i];
    if (!s || !p || worn[i] === AMULET_OF_BOUNTY) return false;
    return !s.onlyNearAllotment || nearAllotment(p[0], p[1], typeof f[1] === 'number' ? f[1] : 0);
  });
}

export const amuletOfBounty: HubxPlugin<AmuletOfBountySettings, boolean> = {
  id: 'amuletOfBounty',
  label: 'Amulet Of Bounty Alerter',
  hubName: 'amulet-of-bounty-alerter',
  enableKey: 'amuletofbountyalerterplugin',
  settings: amuletOfBountySettings,
  timeline: amuletOfBountyTimeline,
  panels(x, _s, alert) {
    if (!alert) return [];
    return [reminderPanel(x, 'AmuletOfBountyOverlay', 'BOTTOM_RIGHT', PRIORITY_DEFAULT, 'You are not wearing an Amulet Of Bounty!', 150, rgba(255, 0, 0, 128))];
  },
};
