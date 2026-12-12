/** Prayer Markers: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const prayerMarkers: HubxPlugin<Record<string, never>, undefined> = {
  id: 'prayerMarkers',
  label: 'Prayer Markers',
  hubName: 'prayer-markers',
  enableKey: 'prayermarkersplugin',
  settings: () => ({}),
};
