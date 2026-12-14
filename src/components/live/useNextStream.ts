'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

import { clanFetch } from '@/lib/clanFetch';
import { LIVE_NEXT_EVENT } from '@/lib/liveSocket';
import { LIVE_NEXT_POLL_MS } from '@/lib/liveViewerRules';

/**
 * A page on /live/<name> whose stream ended (or the offline page) moves to the streamer's next stream by
 * itself: it asks the site (GET /api/live/next, which checks this viewer may watch it) when the push socket
 * says one opened, and every LIVE_NEXT_POLL_MS while the tab shows. Found, the page is rendered again from
 * the server (the same address now finds the new stream); no reload. `name` null (a link-only key): never.
 */
export function useNextStream(name: string | null, afterKey: string | null, active: boolean): void {
  const router = useRouter();
  useEffect(() => {
    if (!name || !active) return;
    let stop = false;
    let asking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      if (stop || asking || document.hidden) return;
      asking = true;
      const qs = new URLSearchParams({ name });
      if (afterKey) qs.set('after', afterKey);
      const r = await clanFetch(`/api/live/next?${qs}`, { cache: 'no-store' }).catch(() => null);
      asking = false;
      if (stop) return;
      if (r?.status === 200) {
        stop = true;
        router.refresh();
      }
    };
    const beat = () => {
      void ask();
      timer = setTimeout(beat, LIVE_NEXT_POLL_MS);
    };
    timer = setTimeout(beat, LIVE_NEXT_POLL_MS);
    const onNext = (e: Event) => {
      const k = (e as CustomEvent<{ streamKey?: string }>).detail?.streamKey;
      if (!afterKey || k === afterKey) void ask();
    };
    const onVis = () => {
      if (!document.hidden) void ask();
    };
    window.addEventListener(LIVE_NEXT_EVENT, onNext);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop = true;
      clearTimeout(timer);
      window.removeEventListener(LIVE_NEXT_EVENT, onNext);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [name, afterKey, active, router]);
}
