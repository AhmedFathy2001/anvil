/** XP Globes: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const xpGlobes: HubxPlugin<Record<string, never>, undefined> = {
  id: 'xpGlobes',
  label: 'XP Globes',
  hubName: null,
  enableKey: 'xpglobesplugin',
  enabledByDefault: false,
  settings: () => ({}),
};
