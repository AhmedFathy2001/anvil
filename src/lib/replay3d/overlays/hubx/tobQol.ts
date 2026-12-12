/** ToB QoL: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const tobQol: HubxPlugin<Record<string, never>, undefined> = {
  id: 'tobQol',
  label: 'ToB QoL',
  hubName: 'tobqol',
  enableKey: 'tobqolplugin',
  settings: () => ({}),
};
