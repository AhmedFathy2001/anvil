/** CoX QoL: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const coxQol: HubxPlugin<Record<string, never>, undefined> = {
  id: 'coxQol',
  label: 'CoX QoL',
  hubName: 'cox-qol',
  enableKey: 'coxqolplugin',
  settings: () => ({}),
};
