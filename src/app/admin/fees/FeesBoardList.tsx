'use client';

import ClanLink from '@/components/ClanLink';
import type { EventStage } from '@/lib/eventStage';
import type { FeeBoard } from '@/lib/feeBoards';
import { formatGp } from '@/lib/adminEventsFormat';
import { feeBoardSummary, useFeeBoardActions } from './useFeeBoardActions';

// The board's real stage. Fees are taken at sign-up, so most boards here haven't started yet — the
// chip used to say "Running" for anything not ended, a month before the board opened.
const STAGE_CHIP: Record<EventStage, { label: string; className: string }> = {
  build: { label: 'Upcoming', className: 'bg-gold/10 text-gold' },
  run: { label: 'Running', className: 'bg-accent-green/15 text-accent-green-light' },
  wrap: { label: 'Ended', className: 'bg-card-border/70 text-text-muted' },
};

export type { FeeBoard };

/**
 * The boards that still owe something, each with its two actions.
 *
 * Close-out is the one that matters here: it's the action a host wants two months after a bingo
 * ended, and until now it existed only on that board's own Sign-ups tab — a tab you can't find if
 * you can't remember which board it was.
 */
export default function FeesBoardList({ boards, viewerRole }: { boards: FeeBoard[]; viewerRole: string }) {
  const { remind, closeOut, busyId, remindingId, notice, error, canRemind, canCloseOut } = useFeeBoardActions(viewerRole);

  if (boards.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-card-border p-10 text-center">
        <p className="text-lg font-semibold mb-1">Nothing outstanding</p>
        <p className="text-sm text-text-muted">Every fee on every board is settled or written off.</p>
      </div>
    );
  }

  return (
    <>
      {notice && (
        <div className="mb-3 text-xs text-accent-green-light border border-accent-green/30 bg-accent-green/10 rounded p-2">
          {notice}
        </div>
      )}
      {error && (
        <div className="mb-3 text-xs text-red-400 border border-red-500/30 bg-red-500/10 rounded p-2">{error}</div>
      )}
      <div className="grid gap-2.5">
        {boards.map((b) => (
          <div
            key={b.eventId}
            className="rounded-xl border border-card-border bg-card-bg p-4 flex flex-wrap items-center gap-x-4 gap-y-2"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <ClanLink href={`/admin/events/${b.eventId}/signups`} className="font-semibold hover:text-gold truncate">
                  {b.name}
                </ClanLink>
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${STAGE_CHIP[b.stage].className}`}
                >
                  {STAGE_CHIP[b.stage].label}
                </span>
              </div>
              <div className="text-xs text-text-muted mt-0.5">{feeBoardSummary(b, formatGp)}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <ClanLink
                href={`/admin/events/${b.eventId}/signups`}
                className="text-xs font-medium px-3 py-1.5 rounded-lg border border-card-border text-text-muted hover:text-foreground hover:border-gold/40 transition-colors"
              >
                Open Sign-ups
              </ClanLink>
              {canRemind && b.unpaid > 0 && (
                <button
                  onClick={() => remind(b)}
                  disabled={remindingId === b.eventId}
                  title="DM everyone who hasn't paid yet"
                  className="text-xs font-medium px-3 py-1.5 rounded-lg border border-card-border text-text-muted hover:text-foreground hover:border-gold/40 transition-colors disabled:opacity-50"
                >
                  {remindingId === b.eventId ? 'Checking…' : 'Remind unpaid'}
                </button>
              )}
              {canCloseOut(b) && (
                <button
                  onClick={() => closeOut(b)}
                  disabled={busyId === b.eventId}
                  title="Settle what was collected and write off what never came in"
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-gold/30 text-gold bg-gold/10 hover:bg-gold/20 transition-colors disabled:opacity-50"
                >
                  {busyId === b.eventId ? 'Closing…' : 'Close out'}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
