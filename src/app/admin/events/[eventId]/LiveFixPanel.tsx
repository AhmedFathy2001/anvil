'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { BoardProblem } from '@/lib/boardMisconfig';
import { clanFetch } from '@/lib/clanFetch';
import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';

const toolCls =
  'inline-flex min-h-11 items-center rounded-lg border border-card-border px-3 text-sm text-text-muted transition-colors hover:border-gold/40 hover:text-foreground disabled:opacity-50 sm:min-h-9';

/** Recheck: completes anything that already reached its target. It only adds completions, never removes one. */
export function RecheckButton({ eventId }: { eventId: number }) {
  const router = useRouter();
  const { notify } = useDialog();
  const [busy, setBusy] = useState(false);
  const recheck = useCallback(async () => {
    setBusy(true);
    try {
      const res = await clanFetch(`/api/events/${eventId}/recompute-completions`, { method: 'POST' });
      if (!res.ok) throw new Error();
      const { healed } = await res.json();
      notify(
        healed > 0
          ? `${healed} tile${healed === 1 ? '' : 's'} completed that had already met their target.`
          : 'Nothing to add: every tile is up to date.',
      );
      router.refresh();
    } catch {
      notify('The recheck failed. Try again.', 'error');
    } finally {
      setBusy(false);
    }
  }, [eventId, notify, router]);
  return (
    <button type="button" onClick={recheck} disabled={busy} className={toolCls}>
      {busy ? 'Rechecking…' : 'Recheck all tiles'}
    </button>
  );
}

/** Stat tiles measure against a baseline, so a wrong baseline is its own kind of misconfigured. */
export function StartingPointsLink({ eventId }: { eventId: number }) {
  return (
    <ClanLink href={`/events/${eventId}/stats#staff-tools`} className={toolCls}>
      Fix starting points
    </ClanLink>
  );
}

/**
 * The tiles that will never complete as they're set up, opened from Manage's "Needs a look" bar: what
 * is wrong with each and the way to its editor.
 */
export default function LiveFixPanel({ eventId, problems }: { eventId: number; problems: BoardProblem[] }) {
  return (
    <section id="fix-tiles" className="rounded-xl border border-amber-400/30 bg-card-bg p-4">
      <p className="mb-3 text-sm text-text-muted">
        These tiles need a fix before they can complete on their own. Fix the tile, then recheck: anything that
        already met its target completes.
      </p>
      <ul className="max-h-[26rem] divide-y divide-card-border overflow-y-auto border-y border-card-border">
        {problems.map((p) => (
          <li key={`${p.tileId}-${p.problem}`} className="flex items-center gap-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{p.label}</span>
              <span className="block text-xs text-text-muted">
                {p.problem}. {p.fix}
              </span>
            </span>
            <ClanLink href={`/admin/events/${eventId}/tiles?tile=${p.tileId}`} className={`${toolCls} whitespace-nowrap`}>
              Open tile
            </ClanLink>
          </li>
        ))}
      </ul>
      <div className="mt-3">
        <RecheckButton eventId={eventId} />
      </div>
    </section>
  );
}
