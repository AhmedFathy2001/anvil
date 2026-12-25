'use client';

import { useState } from 'react';

import ActionMenu from '@/components/ActionMenu';
import type { BulkAction, BulkResult } from '@/lib/manageRoster';

export const BULK_LABEL: Record<BulkAction, string> = {
  demote: 'Demote to guest',
  promote: 'Promote to member',
  remove: 'Remove from roster',
  ban: 'Ban from this clan',
  'set-role': 'Set role',
  rejoin: 'Re-add to roster',
  unban: 'Unban from this clan',
};
const DANGER: ReadonlySet<BulkAction> = new Set(['remove', 'ban']);

/** What to do with the ticked rows. Sticks under the site header, so it stays in reach down a long page. */
export function BulkBar({
  count,
  hidden,
  matching,
  actions,
  busy,
  onAction,
  onAll,
  onClear,
}: {
  count: number;
  /** Ticked rows the current search and filters leave out. */
  hidden: number;
  /** Everyone the current search and filters match. */
  matching: number;
  actions: BulkAction[];
  busy: boolean;
  onAction: (a: BulkAction) => void;
  onAll: () => void;
  onClear: () => void;
}) {
  const link = 'min-h-9 text-sm font-medium text-gold hover:text-gold-light disabled:opacity-50 max-md:min-h-11';
  return (
    <div role="region" aria-label="Ticked rows" className="sticky top-[4.5rem] z-20 mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-gold/40 bg-[#221c15] px-3 py-2">
      <span className="text-sm">
        <b>{count} ticked</b>
        {hidden > 0 && <span className="text-text-muted">, {hidden} not shown by these filters</span>}
      </span>
      <div className="hidden flex-wrap gap-2 md:flex">
        {actions.map((a) => (
          <button
            key={a}
            type="button"
            disabled={busy}
            onClick={() => onAction(a)}
            className={`min-h-9 rounded-lg border bg-brown-dark px-3 text-[13px] font-medium transition-colors disabled:opacity-50 ${DANGER.has(a) ? 'border-red-500/30 text-red-300 hover:bg-red-500/10' : 'border-card-border hover:border-gold/40'}`}
          >
            {BULK_LABEL[a]}
          </button>
        ))}
      </div>
      {!busy && (
        <span className="md:hidden">
          <ActionMenu
            label={`Change ${count}`}
            align="left"
            triggerClassName="inline-flex min-h-11 items-center rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark"
            items={actions.map((a) => ({ label: BULK_LABEL[a], onClick: () => onAction(a), variant: DANGER.has(a) ? 'danger' : 'default' }))}
          />
        </span>
      )}
      {busy && <span className="text-sm text-text-muted">Working…</span>}
      {count - hidden < matching && (
        <button type="button" disabled={busy} onClick={onAll} className={link}>
          Tick all {matching}
        </button>
      )}
      <button type="button" disabled={busy} onClick={onClear} className={link}>
        Clear
      </button>
    </div>
  );
}

/** What a bulk action did, and every row it did not change with the reason. Stays until dismissed. */
export function BulkOutcome({ text, skipped, onClose }: { text: string; skipped: BulkResult['skipped']; onClose: () => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? skipped : skipped.slice(0, 5);
  return (
    <div role="status" className={`sticky top-[4.5rem] z-20 mb-3 flex items-start gap-3 rounded-xl border bg-[#221c15] px-4 py-2 text-sm ${skipped.length ? 'border-yellow-500/40' : 'border-accent-green/50'}`}>
      <div className="min-w-0 flex-1 py-1.5">
        <p className="font-medium">{text}</p>
        {skipped.length > 0 && (
          <ul className="mt-1 max-h-60 overflow-y-auto overscroll-contain text-text-muted">
            {shown.map((s) => (
              <li key={s.id} className="break-words">
                <span className="text-foreground">{s.rsn}</span>: {s.reason}
              </li>
            ))}
          </ul>
        )}
        {skipped.length > shown.length && (
          <button type="button" onClick={() => setAll(true)} className="min-h-9 text-gold hover:text-gold-light max-md:min-h-11">
            Show all {skipped.length}
          </button>
        )}
      </div>
      <button type="button" onClick={onClose} className="min-h-9 shrink-0 text-text-muted hover:text-foreground max-md:min-h-11">
        Dismiss
      </button>
    </div>
  );
}
