/** Chat Fade: not drawn yet (settings only). */
import type { HubxPlugin } from './types';

export const chatFade: HubxPlugin<Record<string, never>, undefined> = {
  id: 'chatFade',
  label: 'Chat Fade',
  hubName: 'chat-fade',
  enableKey: 'chatfadeplugin',
  settings: () => ({}),
};
