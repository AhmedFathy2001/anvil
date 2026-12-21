'use client';

import { useEffect } from 'react';

import { VIEW_MIN_WATCH_MS } from '@/lib/contentViewLabels';

/**
 * Counts one view of a watch page (POST /api/views): once the page has been in view for a few seconds
 * in all, it sends the ticket the server drew the page with. Nothing is drawn. Pages leave it out for
 * the item's owner; the route checks again.
 */
export default function ViewCounter({ ticket }: { ticket: string | null }) {
  useEffect(() => {
    if (!ticket) return;
    let watched = 0;
    let since = document.visibilityState === 'visible' ? performance.now() : null;
    let sent = false;
    const send = () => {
      if (sent) return;
      sent = true;
      void fetch('/api/views', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ t: ticket, ms: Math.round(watched) }),
        keepalive: true,
      }).catch(() => {});
    };
    const tick = () => {
      if (since != null) {
        const t = performance.now();
        watched += t - since;
        since = t;
      }
      if (watched >= VIEW_MIN_WATCH_MS) send();
    };
    const onVis = () => {
      tick();
      since = document.visibilityState === 'visible' ? performance.now() : null;
    };
    document.addEventListener('visibilitychange', onVis);
    const timer = window.setInterval(() => {
      tick();
      if (sent) window.clearInterval(timer);
    }, 1_000);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.clearInterval(timer);
    };
  }, [ticket]);
  return null;
}
