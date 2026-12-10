'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import DateTimePicker from '@/components/DateTimePicker';
import Input from '@/components/Input';
import { clanFetch } from '@/lib/clanFetch';
import { formatGp } from '@/lib/adminEventsFormat';
import SettingsCard from './SettingsCard';
import { useSaveBar } from './SaveBar';

/**
 * The entry fee, as the Pay step of joining (lib/joinFlow), with the payment deadline and the prize
 * pool the host adds. The only place these are edited: the Sign-ups page used to have a second copy.
 * Unpaid entries move to the new fee when it is saved (the event API re-prices them).
 */
export default function EntryFeePanel({
  eventId,
  initialFee,
  initialGuestFee,
  initialAddedPool,
  initialPaymentDeadline,
  creator,
}: {
  eventId: number;
  initialFee: number | null;
  initialGuestFee: number | null;
  initialAddedPool: number | null;
  initialPaymentDeadline: string | null;
  /** A creator space has no members and guests: one fee for everybody. */
  creator: boolean;
}) {
  const router = useRouter();
  const asText = (n: number | null) => (n != null && n > 0 ? String(n) : '');
  const [fee, setFee] = useState(asText(initialFee));
  const [guest, setGuest] = useState(asText(initialGuestFee));
  const [pool, setPool] = useState(asText(initialAddedPool));
  const [payBy, setPayBy] = useState(initialPaymentDeadline ?? '');
  const [saved, setSaved] = useState([asText(initialFee), asText(initialGuestFee), asText(initialAddedPool), initialPaymentDeadline ?? ''].join('|'));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = [fee, guest, pool, payBy].join('|') !== saved;

  const parse = (v: string) => (v.trim() === '' ? null : Number(v));

  async function save(): Promise<boolean> {
    const f = parse(fee);
    const g = parse(guest);
    const a = parse(pool);
    if ([f, g, a].some((n) => n != null && (!Number.isFinite(n) || n < 0))) {
      setNote({ ok: false, text: 'A fee is a whole number of gp, or blank.' });
      return false;
    }
    setBusy(true);
    setNote(null);
    const res = await clanFetch(`/api/events/${eventId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signupFee: f || null, ...(creator ? {} : { guestSignupFee: g }), addedPrizePool: a || null, paymentDeadline: payBy || null }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) {
      setNote({ ok: false, text: data.error || 'Couldn’t save.' });
      return false;
    }
    setSaved([fee, guest, pool, payBy].join('|'));
    setNote({ ok: true, text: 'Saved.' });
    router.refresh();
    return true;
  }

  const inBar = useSaveBar('fee', 'Entry fee and prize pool', dirty, save, () => {
    const [a, b, c, d] = saved.split('|');
    setFee(a);
    setGuest(b);
    setPool(c);
    setPayBy(d);
    setNote(null);
  });

  const f = parse(fee);
  const g = parse(guest);
  const field = 'mt-1 w-full rounded-lg border border-card-border bg-brown-dark px-2 py-1.5 text-sm focus:border-gold/60 focus:outline-none';
  return (
    <SettingsCard
      id="fee"
      title="Entry fee and prize pool"
      description="What players pay to enter, in game, and what you add on top. Blank is free. Staff mark each fee paid on Players & teams."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="text-xs text-text-muted">{creator ? 'Fee (gp)' : 'Members (gp)'}</span>
          <Input type="number" min={0} step={100000} value={fee} onChange={(e) => setFee(e.target.value)} placeholder="Free" className={field} />
          <p className="mt-1 text-xs text-text-muted">{f ? `${formatGp(f)} each` : 'No fee, so there is no Pay step.'}</p>
        </label>
        {!creator && (
          <label className="block">
            <span className="text-xs text-text-muted">Guests (gp)</span>
            <Input type="number" min={0} step={100000} value={guest} onChange={(e) => setGuest(e.target.value)} placeholder="Same as members" className={field} />
            <p className="mt-1 text-xs text-text-muted">{g != null && f ? `Guests pay ${formatGp(g)}` : 'Players from outside the clans running it.'}</p>
          </label>
        )}
        <label className="block">
          <span className="text-xs text-text-muted">You add to the prizes (gp)</span>
          <Input type="number" min={0} step={100000} value={pool} onChange={(e) => setPool(e.target.value)} placeholder="Nothing" className={field} />
          <p className="mt-1 text-xs text-text-muted">On top of the entry fees.</p>
        </label>
        {f ? (
          <div>
            <span className="text-xs text-text-muted">Pay by</span>
            <div className="mt-1">
              <DateTimePicker value={payBy} onChange={setPayBy} placeholder="When sign-ups close" ariaLabel="Pay by" />
            </div>
            <p className="mt-1 text-xs text-text-muted">Until then players can still change their answers and pay, even after sign-ups close.</p>
          </div>
        ) : null}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          hidden={inBar}
          onClick={() => void save()}
          disabled={busy || !dirty}
          className="rounded-lg bg-gold px-4 py-1.5 text-[13px] font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        {note && <span className={`text-[12.5px] ${note.ok ? 'text-accent-green-light' : 'text-accent-red'}`}>{note.text}</span>}
      </div>
    </SettingsCard>
  );
}
