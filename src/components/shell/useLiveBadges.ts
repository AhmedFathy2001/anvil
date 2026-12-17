'use client';

import { useEffect, useState } from 'react';
import { clanFetch } from '@/lib/clanFetch';

/**
 * The feed's counts, read when the page changes, when the tab is looked at again, every half minute,
 * and just after any staff request finishes (clearing a queue is one), so a badge follows what was
 * done without a reload. Null until the first answer: the items' own badges show meanwhile.
 */
export function useLiveBadges(feed: string | undefined, here: string): Record<string, number> | null {
  const [live, setLive] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    if (!feed) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = async () => {
      try {
        const res = await clanFetch(feed, { cache: 'no-store' });
        if (!res.ok || stopped) return;
        setLive((await res.json()) as Record<string, number>);
      } catch {
        /* the next read tries again */
      }
    };
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void read(), 500);
    };
    void read();
    const every = setInterval(() => document.visibilityState === 'visible' && void read(), 30_000);
    const onVisible = () => document.visibilityState === 'visible' && soon();
    document.addEventListener('visibilitychange', onVisible);
    // Another request to the staff API just finished: whatever it did may have moved a count.
    let watch: PerformanceObserver | null = null;
    try {
      watch = new PerformanceObserver((list) => {
        if (list.getEntries().some((e) => e.name.includes('/api/staff/') && !e.name.includes(feed))) soon();
      });
      watch.observe({ type: 'resource', buffered: false });
    } catch {
      /* no observer in this browser: the half-minute read still runs */
    }
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      clearInterval(every);
      document.removeEventListener('visibilitychange', onVisible);
      watch?.disconnect();
    };
  }, [feed, here]);
  return live;
}
