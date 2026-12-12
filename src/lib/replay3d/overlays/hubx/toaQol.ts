/** Tombs of Amascut: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const toaQol: HubxPlugin<Record<string, never>, undefined> = {
  id: 'toaQol',
  label: 'Tombs of Amascut',
  hubName: 'tombs-of-amascut',
  enableKey: 'tombsofamascutplugin',
  settings: () => ({}),
};
