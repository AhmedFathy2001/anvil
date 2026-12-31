// The number on an event tab, as the open page counts it. The tab bar is drawn by the server and only
// catches up once the whole page has reloaded behind a change; a page that already knows says so here.
'use client';

import { useEffect, useSyncExternalStore } from 'react';

let badges: Readonly<Record<string, string | number>> = {};
const NONE = badges;
const listeners = new Set<() => void>();

function set(next: typeof badges) {
  badges = next;
  for (const l of listeners) l();
}

/** Show `badge` on the tab for `href` while this page is open. Null leaves the server's number. */
export function useTabBadge(href: string, badge: string | number | null) {
  useEffect(() => {
    if (badge == null) return;
    set({ ...badges, [href]: badge });
    return () => {
      const { [href]: _gone, ...rest } = badges;
      set(rest);
    };
  }, [href, badge]);
}

export function useTabBadges() {
  return useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => badges, () => NONE);
}
