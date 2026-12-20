'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Draws its child at the child's own width, then scales it down to fit the box (never up past
 * `max`). For boards that lay themselves out at a fixed width, like the race map, shown in a slot
 * narrower than that: the whole board stays in view, smaller, instead of cut off at the edge.
 */
export default function FitWidth({ children, max = 1 }: { children: ReactNode; max?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(max);
  const [height, setHeight] = useState<number | null>(null);

  useLayoutEffect(() => {
    const b = box.current;
    const i = inner.current;
    if (!b || !i) return;
    const measure = () => {
      const s = Math.min(max, b.clientWidth / Math.max(1, i.offsetWidth));
      setScale(s);
      setHeight(i.offsetHeight * s);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(b);
    ro.observe(i);
    return () => ro.disconnect();
  }, [max]);

  return (
    <div ref={box} className="w-full overflow-hidden" style={height != null ? { height } : undefined}>
      <div ref={inner} className="w-max origin-top-left" style={{ transform: `scale(${scale})` }}>
        {children}
      </div>
    </div>
  );
}
