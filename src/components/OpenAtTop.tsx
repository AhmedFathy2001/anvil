'use client';

import { usePathname } from 'next/navigation';
import { useLayoutEffect } from 'react';

/** Long enough for a page's own data to arrive; the first scroll or key ends it sooner. */
const SETTLE_MS = 4000;

/**
 * Keeps a page that fills in after it opens from opening at its bottom.
 *
 * Coming from a long page, the new one starts as a short "Loading" and the browser is left a few pixels
 * down it. Chrome then holds whatever is on screen in place while the content arrives above it (scroll
 * anchoring), which carries the reader to the very end. That is off for a moment after each page change
 * and back on once they scroll, so a feed that grows above somebody reading still holds still.
 */
export default function OpenAtTop() {
  const pathname = usePathname();
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('overflow-anchor', 'none');
    const events = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;
    const release = () => {
      root.style.removeProperty('overflow-anchor');
      clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, release);
    };
    const timer = setTimeout(release, SETTLE_MS);
    for (const e of events) window.addEventListener(e, release, { passive: true });
    return release;
  }, [pathname]);
  return null;
}
