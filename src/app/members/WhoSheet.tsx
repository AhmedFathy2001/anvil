'use client';

import DialogFrame from '@/components/DialogFrame';
import Radio from '@/components/Radio';
import type { RosterFilter } from '@/lib/memberRoster';

/** The phone's filters: a sheet with one row each, and how many players are behind it. */
export default function WhoSheet({
  options,
  value,
  onPick,
  onClose,
}: {
  options: { key: RosterFilter; label: string; count: number }[];
  value: RosterFilter;
  onPick: (f: RosterFilter) => void;
  onClose: () => void;
}) {
  const n = options.find((o) => o.key === value)?.count ?? 0;
  return (
    <DialogFrame
      dirty={false}
      onClose={onClose}
      ariaLabel="Who to show"
      overlayClassName="fixed inset-0 z-50 flex items-end bg-black/70 sm:hidden"
      panelClassName="max-h-[85dvh] w-full overflow-y-auto rounded-t-2xl border-t border-card-border bg-card-bg-hover px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4"
    >
      {(close) => (
        <>
          <h2 className="display mb-2 text-xl font-semibold">Who to show</h2>
          {options.map((o) => (
            <label key={o.key} className="flex min-h-12 cursor-pointer items-center gap-3 border-b border-card-border text-[15px]">
              <Radio name="who-to-show" checked={o.key === value} onChange={() => onPick(o.key)} className="mt-0 size-5 self-center" />
              {o.label}
              <span className="ml-auto tabular-nums text-text-muted">{o.count.toLocaleString('en-US')}</span>
            </label>
          ))}
          <button type="button" onClick={close} className="mt-4 h-11 w-full rounded-lg bg-gold font-semibold text-brown-dark hover:bg-gold-light">
            Show {n.toLocaleString('en-US')} {n === 1 ? 'player' : 'players'}
          </button>
        </>
      )}
    </DialogFrame>
  );
}
