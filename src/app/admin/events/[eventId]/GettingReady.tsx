'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { FlowView } from '@/lib/guidedFlow';
import type { Event } from '@/lib/types';
import EventChecklist, { type ChecklistIssue } from './EventChecklist';

/**
 * "Getting ready, 5 of 8": the event's checklist before the start, folded into one pill on the
 * board's Edit mode. It used to open the Overview page as a full card, and Overview was a page of
 * its own only for it. The pill says what is next; opening it shows the same checklist (EventChecklist),
 * with every step's one action, the tile problems and the Start button.
 */
export default function GettingReady({
  view,
  event,
  tileCount,
  issues,
  discordReady,
}: {
  view: FlowView;
  event: Event;
  tileCount: number;
  issues: ChecklistIssue[];
  discordReady: boolean;
}) {
  const router = useRouter();
  const cur = view.complete ? null : view.current;
  // Start now was pressed: the same words as the checklist below, not "Ready to start".
  const starting = !!event.startLinesHeldFrom;
  const ready = starting || (cur?.key === 'start' && !cur.blocked);
  const problem = issues.some((i) => i.tone === 'problem') || !!cur?.blocked;
  // Open from the start when something is wrong or it is ready to go: those are the moments it matters.
  const [open, setOpen] = useState(problem || ready);
  const pct = view.total > 0 ? Math.round((view.doneCount / view.total) * 100) : 100;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="getting-ready"
        className={`inline-flex min-h-11 items-center gap-2.5 rounded-lg border px-3 text-sm transition-colors ${
          ready ? 'border-accent-green/40 text-accent-green-light' : problem ? 'border-amber-400/40 text-amber-200' : 'border-card-border text-foreground hover:border-gold/40'
        }`}
      >
        <span className="font-semibold">{starting ? 'Starting' : ready ? 'Ready to start' : 'Getting ready'}</span>
        {!ready && (
          <>
            <span aria-hidden className="h-1.5 w-14 overflow-hidden rounded-full bg-black/40">
              <span className={`block h-full rounded-full ${problem ? 'bg-amber-400' : 'bg-gold'}`} style={{ width: `${pct}%` }} />
            </span>
            <span className="tabular-nums text-text-muted">
              {view.doneCount} of {view.total}
            </span>
          </>
        )}
        {cur && !ready && <span className="hidden text-text-muted md:inline">Next: {cur.title}</span>}
        <span aria-hidden className={`text-text-muted transition-transform ${open ? 'rotate-180' : ''}`}>⌄</span>
      </button>
      {open && (
        <div id="getting-ready" className="basis-full">
          <EventChecklist
            view={view}
            event={event}
            stage="build"
            tileCount={tileCount}
            issues={issues}
            discordReady={discordReady}
            onEventChange={() => router.refresh()}
          />
        </div>
      )}
    </>
  );
}
