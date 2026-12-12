/** Spell Reminder: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const spellReminder: HubxPlugin<Record<string, never>, undefined> = {
  id: 'spellReminder',
  label: 'Spell Reminder',
  hubName: 'thrall-helper',
  enableKey: 'thrallhelperplugin',
  settings: () => ({}),
};
