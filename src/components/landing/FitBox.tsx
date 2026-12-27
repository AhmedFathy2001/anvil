'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';

/** The size every format card's picture is laid out at (components/landing/FormatGlimpse). */
export const GLIMPSE_W = 342;
export const GLIMPSE_H = 236;

/**
 * A slot of one fixed shape whose content is laid out at GLIMPSE_W and scaled as a whole to the slot,
 * so a picture looks the same on every screen and nothing in it is ever cut off: content taller than
 * the slot is scaled down until it fits, and sits in the middle.
 */
export default function FitBox({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const b = box.current;
    const i = inner.current;
    if (!b || !i) return;
    const fit = () => {
      const s = Math.min(b.clientWidth / GLIMPSE_W, b.clientHeight / Math.max(1, i.offsetHeight));
      i.style.transform = `translate(-50%, -50%) scale(${s})`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(b);
    ro.observe(i);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={box} className="relative w-full overflow-hidden" style={{ aspectRatio: `${GLIMPSE_W} / ${GLIMPSE_H}` }}>
      <div ref={inner} className="absolute left-1/2 top-1/2" style={{ width: GLIMPSE_W, transform: 'translate(-50%, -50%)' }}>
        {children}
      </div>
    </div>
  );
}
