/** Vengeance Helper: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const vengeanceHelper: HubxPlugin<Record<string, never>, undefined> = {
  id: 'vengeanceHelper',
  label: 'Vengeance Helper',
  hubName: 'vengeance-helper',
  enableKey: 'vengeancehelperplugin',
  settings: () => ({}),
};
