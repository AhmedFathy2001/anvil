'use client';

import { useCallback, useEffect, useState } from 'react';

import { clanFetch } from '@/lib/clanFetch';
import { useDialog } from '@/components/Confirm';

interface Guest {
  seatId: number;
  rsn: string;
  eventId: number | null;
  eventName: string | null;
}

/**
 * "Guests who only came for events" (lib/guestRulesDb eventOnlyGuests): people who joined as guests
 * to play an event, before outsiders got a seat for that event alone, and were never anything else
 * here. Ending a guest spot makes them a player of their latest event, so they stay under Event
 * players with Make guest. Shows nothing when there are none.
 */
export default function EventOnlyGuests() {
  const { confirm, notify } = useDialog();
  const [guests, setGuests] = useState<Guest[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    clanFetch('/api/admin/event-guests')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setGuests(d?.guests ?? []))
      .catch(() => setGuests([]));
  }, []);
  useEffect(load, [load]);

  async function end(body: { seatId: number } | { all: true }, done: string) {
    setBusy(true);
    try {
      const res = await clanFetch('/api/admin/event-guests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) throw new Error(d?.error ?? 'Could not do that');
      notify(done);
      load();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function endAll() {
    if (!guests) return;
    const ok = await confirm({
      title: `End ${guests.length} guest spot${guests.length === 1 ? '' : 's'}?`,
      body: 'They stay on their events’ results and under Event players, where Make guest brings one back.',
      confirmLabel: 'End all',
      tone: 'gold',
    });
    if (ok) await end({ all: true }, 'Done.');
  }

  if (!guests || guests.length === 0) return null;

  return (
    <section id="access-tidy" className="scroll-mt-24">
      <div className="mb-1.5 flex items-center gap-2.5">
        <span className="molten h-5 w-1 shrink-0 rounded-sm" />
        <h2 className="text-[16.5px] font-semibold">Guests who only came for events</h2>
      </div>
      <div className="mb-3.5 ml-4 flex max-w-[70ch] flex-wrap items-center justify-between gap-3">
        <p className="text-[13.5px] text-text-muted">
          They joined as guests to play an event and were never anything else here. Ending a guest spot keeps their results.
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={endAll}
          className="rounded-lg border border-gold/50 px-3 py-1.5 text-[13px] font-semibold text-gold transition-colors hover:bg-gold/10 disabled:opacity-50"
        >
          End all {guests.length}
        </button>
      </div>
      <ul className="overflow-hidden rounded-xl border border-card-border bg-card-bg">
        {guests.map((g) => (
          <li key={g.seatId} className="flex flex-wrap items-center justify-between gap-3 border-t border-card-border/70 px-4 py-2.5 text-sm first:border-t-0">
            <span className="min-w-0">
              <span className="block truncate font-medium">{g.rsn}</span>
              <span className="block text-[12.5px] text-text-muted">{g.eventName ? `Last played ${g.eventName}` : 'No sign-ups found'}</span>
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => end({ seatId: g.seatId }, `${g.rsn} is not a guest any more.`)}
              className="rounded-lg border border-card-border px-2.5 py-1 text-[12.5px] font-semibold transition-colors hover:border-gold/50 hover:text-gold disabled:opacity-50"
            >
              End guest spot
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
