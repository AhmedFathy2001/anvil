'use client';

import { useEffect, useState } from 'react';

import { countdownParts } from '@/lib/clanHomeRules';

/**
 * "6 days 14 hours 22 min" to a start, in the display face. The server draws it at its own clock and
 * the browser moves it on each minute; past the start it says so instead of counting.
 */
export default function HomeCountdown({ at, serverNow }: { at: number; serverNow: number }) {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, []);
  const parts = countdownParts(at - now);
  if (!parts) return <span className="text-[13px] text-text-muted">Starting now</span>;
  return (
    <span className="flex items-baseline gap-3.5" suppressHydrationWarning>
      {parts.map((p) => (
        <span key={p.l}>
          <span className="display text-[34px] font-bold leading-none tabular-nums">{p.v}</span>
          <span className="text-xs text-text-muted"> {p.l}</span>
        </span>
      ))}
    </span>
  );
}
