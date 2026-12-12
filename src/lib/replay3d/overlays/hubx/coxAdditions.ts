/** CoX Additions: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const coxAdditions: HubxPlugin<Record<string, never>, undefined> = {
  id: 'coxAdditions',
  label: 'CoX Additions',
  hubName: 'cox-additions',
  enableKey: 'coxadditionsplugin',
  settings: () => ({}),
};
