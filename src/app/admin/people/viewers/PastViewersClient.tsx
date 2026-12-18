'use client';

import { useCallback, useEffect, useState } from 'react';

import Checkbox, { CheckboxBox } from '@/components/Checkbox';
import { useDialog } from '@/components/Confirm';
import Input from '@/components/Input';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import type { PastViewersEvent } from '@/lib/eventPlayers';

interface Data {
  events: PastViewersEvent[];
  guests: { seatId: number; rsn: string }[];
  clanEvents: { id: number; name: string }[];
}

function placeText(rank: number | null, total: number | null): string {
  if (rank == null) return '';
  return total ? `#${rank} of ${total}` : `#${rank}`;
}

/**
 * "Past viewers": everyone who joined one of your streamed events, by event — their team and how it
 * finished. Viewers play one event only and are not on your roster. "Make guest" lets one into your
 * other guest events too; the guest table at the bottom sends any number of guests back to being one
 * event's players at once (tick them, pick the event).
 */
export default function PastViewersClient({ streams = true }: { streams?: boolean }) {
  // A Streaming space calls them viewers; a clan's are players from outside it (lib/guestRules).
  const who = streams ? 'viewer' : 'event player';
  const { confirm, notify } = useDialog();
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [guestEvent, setGuestEvent] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(() => {
    clanFetch('/api/admin/viewers')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setData(d as Data))
      .catch(() => {});
  }, []);
  useEffect(load, [load]);

  async function post(body: Record<string, unknown>, done: string) {
    setBusy(true);
    try {
      const res = await clanFetch('/api/admin/viewers', {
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

  // Ticked guests to one event, in one request (api/admin/viewers seatIds); who could not be moved says why.
  async function moveGuests(seatIds: number[], eventId: number) {
    if (!data || seatIds.length === 0 || !eventId) return;
    const eventName = data.clanEvents.find((e) => e.id === eventId)?.name ?? 'that event';
    const n = seatIds.length;
    const ok = await confirm({
      title: `Make ${n === 1 ? 'this guest' : `these ${n} guests`} ${streams ? 'viewers' : 'event players'} of ${eventName}?`,
      body: 'They stop being guests of the clan and can only play that event.',
      confirmLabel: streams ? 'Make viewers' : 'Make event players',
      tone: 'gold',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await clanFetch('/api/admin/viewers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'make-viewer', seatIds, eventId }),
      });
      const d = (await res.json().catch(() => null)) as { done?: number; failed?: { seatId: number; error: string }[]; error?: string } | null;
      if (!res.ok) throw new Error(d?.error ?? 'Could not do that');
      const failed = d?.failed ?? [];
      const nameOf = (id: number) => data.guests.find((g) => g.seatId === id)?.rsn ?? 'Someone';
      notify(
        failed.length === 0
          ? `Done. ${d?.done ?? n} ${d?.done === 1 ? 'is' : 'are'} ${streams ? 'viewers' : 'players'} of ${eventName} now.`
          : `${d?.done ?? 0} moved. Not moved: ${failed.map((f) => `${nameOf(f.seatId)} (${f.error})`).join('; ')}`,
      );
      setPicked(new Set(failed.map((f) => f.seatId)));
      load();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function makeGuest(seatId: number, rsn: string) {
    const ok = await confirm({
      title: `Make ${rsn} a guest?`,
      body: 'Guests can join any of your events that are open to guests, not just this one.',
      confirmLabel: 'Make guest',
      tone: 'gold',
    });
    if (ok) await post({ action: 'make-guest', seatId }, `${rsn} is now a guest.`);
  }

  if (!data) return null;

  return (
    <div className="space-y-6">
      <p className="max-w-[70ch] text-sm text-text-muted">
        {streams
          ? 'Viewers joined one of your streamed events. They play that event only. They are not on your roster or guest list.'
          : 'People from outside your clan who played one of your events. They play that event only, and are not on your roster or guest list. Make guest keeps one with the clan.'}
      </p>

      {data.events.length === 0 ? (
        <div className="rounded-xl border border-card-border bg-card-bg p-5 text-sm text-text-muted">
          {streams ? 'No viewers yet. Open an event to viewers from its settings (“Who can join?”).' : 'Nobody from outside your clan has played one of your events yet.'}
        </div>
      ) : (
        data.events.map((ev) => (
          <section key={ev.eventId}>
            <h2 className="mb-2 flex items-center gap-2 font-semibold">
              <span className="h-5 w-1 rounded-full bg-gold" aria-hidden />
              {ev.eventName}
              <span className="text-sm font-normal text-text-muted">
                {ev.viewers.length} {who}{ev.viewers.length === 1 ? '' : 's'}
                {ev.over ? ', ended' : ''}
              </span>
            </h2>
            <ul className="overflow-hidden rounded-xl border border-card-border bg-card-bg">
              {ev.viewers.map((v) => (
                <li key={v.seatId} className="flex flex-wrap items-center justify-between gap-3 border-t border-card-border/70 px-4 py-2.5 text-sm first:border-t-0">
                  <span className="min-w-0 truncate font-medium">{v.rsn}</span>
                  <span className="flex shrink-0 items-center gap-3 text-text-muted">
                    {v.teamName && <span>{v.teamName}</span>}
                    {v.teamRank != null && <span>{placeText(v.teamRank, v.teamsTotal)}</span>}
                    {!v.teamName && v.signupStatus && <span>{v.signupStatus === 'withdrawn' ? 'left' : 'signed up'}</span>}
                    {v.nowGuest ? (
                      <span className="rounded-full border border-card-border px-2 py-0.5 text-[11.5px]">guest now</span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => makeGuest(v.seatId, v.rsn)}
                        className="rounded-lg border border-gold/50 px-2.5 py-1 text-[12.5px] font-semibold text-gold transition-colors hover:bg-gold/10 disabled:opacity-50"
                      >
                        Make guest
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      {data.guests.length > 0 && data.clanEvents.length > 0 && (
        <GuestTable
          guests={data.guests}
          events={data.clanEvents}
          streams={streams}
          busy={busy}
          picked={picked}
          setPicked={setPicked}
          eventId={guestEvent}
          setEventId={setGuestEvent}
          search={search}
          setSearch={setSearch}
          onApply={() => moveGuests([...picked], Number(guestEvent))}
        />
      )}
    </div>
  );
}

/** The clan's guests, to tick and send to one event as its players (or viewers, for a space). */
function GuestTable(p: {
  guests: { seatId: number; rsn: string }[];
  events: { id: number; name: string }[];
  streams: boolean;
  busy: boolean;
  picked: Set<number>;
  setPicked: (s: Set<number>) => void;
  eventId: string;
  setEventId: (v: string) => void;
  search: string;
  setSearch: (v: string) => void;
  onApply: () => void;
}) {
  const q = p.search.trim().toLowerCase();
  const shown = q ? p.guests.filter((g) => g.rsn.toLowerCase().includes(q)) : p.guests;
  const allShown = shown.length > 0 && shown.every((g) => p.picked.has(g.seatId));
  const toggle = (id: number, on: boolean) => {
    const next = new Set(p.picked);
    if (on) next.add(id);
    else next.delete(id);
    p.setPicked(next);
  };
  const toggleShown = (on: boolean) => {
    const next = new Set(p.picked);
    for (const g of shown) {
      if (on) next.add(g.seatId);
      else next.delete(g.seatId);
    }
    p.setPicked(next);
  };
  const n = p.picked.size;
  return (
    <section>
      <h2 className="mb-1 flex items-center gap-2 font-semibold">
        <span className="h-5 w-1 rounded-full bg-gold" aria-hidden />
        Guests
        <span className="text-sm font-normal text-text-muted">{p.guests.length}</span>
      </h2>
      <p className="mb-3 text-sm text-text-muted">
        Tick the guests who should only play one event, then pick it. They stop being guests of the clan.
      </p>
      <div className="overflow-hidden rounded-xl border border-card-border bg-card-bg">
        <div className="flex flex-wrap items-center gap-3 border-b border-card-border px-4 py-2.5">
          <Checkbox
            checked={allShown}
            onChange={toggleShown}
            ariaLabel="Tick every guest shown"
            label={n > 0 ? `${n} ticked` : 'Tick all'}
            labelClassName="text-sm text-text-muted"
          />
          <Input
            value={p.search}
            onChange={(e) => p.setSearch(e.target.value)}
            placeholder="Find a guest"
            aria-label="Find a guest"
            className="w-48 py-1.5 text-sm"
          />
          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Select
              className="w-64"
              ariaLabel="Event"
              placeholder="Pick an event"
              value={p.eventId}
              onChange={p.setEventId}
              options={p.events.map((e) => ({ value: String(e.id), label: e.name }))}
            />
            <button
              type="button"
              disabled={p.busy || n === 0 || !p.eventId}
              onClick={p.onApply}
              className="rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
            >
              {n === 0 ? (p.streams ? 'Make viewers' : 'Make event players') : `Make ${n} ${p.streams ? (n === 1 ? 'viewer' : 'viewers') : n === 1 ? 'event player' : 'event players'}`}
            </button>
          </span>
        </div>
        <ul className="max-h-[28rem] overflow-y-auto">
          {shown.map((g) => (
            <li key={g.seatId} className="border-t border-card-border/70 first:border-t-0">
              <label className="flex cursor-pointer items-center gap-3 px-4 py-2 text-sm hover:bg-white/[0.02]">
                <CheckboxBox checked={p.picked.has(g.seatId)} onChange={(e) => toggle(g.seatId, e.target.checked)} aria-label={`Tick ${g.rsn}`} />
                <span className="min-w-0 truncate font-medium">{g.rsn}</span>
              </label>
            </li>
          ))}
          {shown.length === 0 && <li className="px-4 py-3 text-sm text-text-muted">No guest matches that name.</li>}
        </ul>
      </div>
    </section>
  );
}
