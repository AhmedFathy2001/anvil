/**
 * ToB Utilities' metronome (hub "tob-utilities"), only as far as where other overlays land: it is an
 * overlay above the chatbox that always reports its size (25 by 25, or the size the player gave it)
 * whether or not it draws, so every overlay snapped above the chatbox after it sits 27 pixels higher.
 * The metronome itself (Bloat, Nylocas, Sotetseg and Xarpus, off by default) isn't drawn.
 */
import type { HubxPlugin } from './types';

export interface TobMetronomeSettings {
  /** The metronome's size (`runelite.MetronomeOverlay_preferredSize`, else 25 by 25). */
  w: number;
  h: number;
}

export function tobMetronomeSettings(m: ReadonlyMap<string, string>): TobMetronomeSettings {
  const v = /^(\d+)x(\d+)$/.exec(m.get('runelite.MetronomeOverlay_preferredSize') ?? '');
  return v ? { w: Number(v[1]), h: Number(v[2]) } : { w: 25, h: 25 };
}

export const tobMetronome: HubxPlugin<TobMetronomeSettings, undefined> = {
  id: 'tobMetronome',
  label: 'ToB Utilities metronome',
  hubName: 'tob-utilities',
  enableKey: 'tobutilitiesplugin',
  settings: tobMetronomeSettings,
  // Added when the plugin starts, before any reminder: first above the chatbox at the default priority.
  panels: (_x, s) => [{ name: 'MetronomeOverlay', position: 'ABOVE_CHATBOX_RIGHT', priority: 0.25, w: s.w, h: s.h, draw: () => {} }],
};
