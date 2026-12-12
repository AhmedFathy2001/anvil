'use client';

import { useEffect, useState } from 'react';

import type { ObsView, StepState } from '@/lib/reelObs';

const MARK: Record<StepState, { sign: string; cls: string }> = {
  done: { sign: '✓', cls: 'text-green-400 border-green-400/40' },
  now: { sign: '!', cls: 'text-gold border-gold/60' },
  todo: { sign: '', cls: 'text-text-muted border-card-border' },
  unknown: { sign: '?', cls: 'text-text-muted border-card-border' },
};

/** The steps, read again every 3 s while the page is open. */
export default function ObsSetupClient({ initial }: { initial: ObsView }) {
  const [view, setView] = useState(initial);
  useEffect(() => {
    let live = true;
    const read = async () => {
      if (document.hidden) return;
      const res = await fetch('/api/reel/status', { cache: 'no-store' }).catch(() => null);
      if (live && res?.ok) setView((await res.json()) as ObsView);
    };
    const t = setInterval(read, 3_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  return (
    <div className="space-y-4">
      <p className={`text-sm font-medium ${view.state === 'ready' ? 'text-green-400' : 'text-text'}`} aria-live="polite">
        {view.line}
      </p>
      <ol className="space-y-3">
        {view.steps.map((s, i) => {
          const m = MARK[s.state];
          return (
            <li key={s.id} className="flex gap-3">
              <span className={`mt-0.5 w-6 h-6 shrink-0 rounded-full border flex items-center justify-center text-xs font-bold ${m.cls}`} aria-label={s.state}>
                {m.sign || i + 1}
              </span>
              <div>
                <p className={`text-sm ${s.state === 'done' ? 'text-text-muted line-through' : 'text-text'}`}>{s.title}</p>
                {s.fix && <p className="text-[12.5px] text-text-muted mt-0.5">{s.fix}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      <p className="text-[12.5px] text-text-muted">
        Last, press Save a test clip in Reel&rsquo;s panel. It saves your whole buffer{view.bufferSec ? ` (${view.bufferSec} s)` : ''} and shows where OBS put it.
      </p>
    </div>
  );
}
