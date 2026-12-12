/** Unpotted Reminder: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const unpottedReminder: HubxPlugin<Record<string, never>, undefined> = {
  id: 'unpottedReminder',
  label: 'Unpotted Reminder',
  hubName: 'unpotted-reminder',
  enableKey: 'unpottedreminderplugin',
  settings: () => ({}),
};
