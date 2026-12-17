'use client';

import { useState } from 'react';

import { clanFetch } from '@/lib/clanFetch';
import { useDialog } from '@/components/Confirm';
import type { LeftInGame } from '@/lib/guestRulesDb';

/**
 * "Left in game" (lib/guestRulesDb): people the in-game clan list dropped, while the clan asks about
 * each leaver (Guests tab, "When someone leaves the clan in game"). The game can't tell a kick from a
 * leave, so staff say which: Keep as guest, or Remove. Shows nothing when nobody is waiting.
 */
export default function LeftInGameClient({ initial }: { initial: LeftInGame[] }) {
  const { notify } = useDialog();
  const [rows, setRows] = useState(initial);
  const [busy, setBusy] = useState<number | null>(null);

  async function decide(row: LeftInGame, decision: 'keep' | 'remove') {
    setBusy(row.seatId);
    try {
      const res = await clanFetch('/api/admin/left-in-game', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seatId: row.seatId, decision }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error ?? 'Could not do that');
      setRows((rs) => rs.filter((r) => r.seatId !== row.seatId));
      notify(decision === 'keep' ? `${row.rsn} is a guest now.` : `${row.rsn} is off the clan.`);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (rows.length === 0) return null;

  return (
    <section className="mb-8" data-testid="left-in-game">
      <div className="mb-1.5 flex items-center gap-2.5">
        <span className="molten h-5 w-1 shrink-0 rounded-sm" />
        <h2 className="text-[16.5px] font-semibold">Left in game</h2>
        <span className="rounded-full bg-gold px-2 py-0.5 text-[11px] font-bold text-brown-dark">{rows.length}</span>
      </div>
      <p className="mb-3.5 ml-4 max-w-[64ch] text-[13.5px] text-text-muted">
        Gone from your in-game clan list, and they play on Anvil. Kicked? Remove. Left on good terms? Keep them as a guest. Rejoining in game makes them a member again either way.
      </p>
      <ul className="overflow-hidden rounded-xl border border-card-border bg-card-bg">
        {rows.map((r) => (
          <li key={r.seatId} className="flex flex-wrap items-center justify-between gap-3 border-t border-card-border/70 px-4 py-2.5 text-sm first:border-t-0">
            <span className="min-w-0">
              <span className="block truncate font-medium">{r.rsn}</span>
              <span className="block text-[12.5px] text-text-muted">
                {r.rank ? `Was ${r.rank}. ` : ''}Left {new Date(r.leftAt.replace(' ', 'T') + (r.leftAt.includes('T') ? '' : 'Z')).toLocaleDateString()}
              </span>
            </span>
            <span className="flex shrink-0 gap-2">
              <button
                type="button"
                disabled={busy != null}
                onClick={() => decide(r, 'keep')}
                className="rounded-lg bg-gold px-3 py-1.5 text-[12.5px] font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
              >
                Keep as guest
              </button>
              <button
                type="button"
                disabled={busy != null}
                onClick={() => decide(r, 'remove')}
                className="rounded-lg border border-card-border px-3 py-1.5 text-[12.5px] font-semibold transition-colors hover:border-accent-red/60 hover:text-accent-red disabled:opacity-50"
              >
                Remove
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
