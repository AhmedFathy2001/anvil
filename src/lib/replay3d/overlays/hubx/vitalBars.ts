/** Custom Vital Bars: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const vitalBars: HubxPlugin<Record<string, never>, undefined> = {
  id: 'vitalBars',
  label: 'Custom Vital Bars',
  hubName: 'custom-vital-bars',
  enableKey: 'customvitalbarsplugin',
  settings: () => ({}),
};
