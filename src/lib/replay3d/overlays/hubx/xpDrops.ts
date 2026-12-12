/** Customizable XP Drops: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const xpDrops: HubxPlugin<Record<string, never>, undefined> = {
  id: 'xpDrops',
  label: 'Customizable XP Drops',
  hubName: 'customizable-xp-drops',
  enableKey: 'customizablexpdropsplugin',
  settings: () => ({}),
};
