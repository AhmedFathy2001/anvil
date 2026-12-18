'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import Input from '@/components/Input';
import { clanFetch } from '@/lib/clanFetch';
import { formatGp, parseGpInput } from '@/lib/adminEventsFormat';
import { splitEvenly } from '@/lib/splitGp';
import { currencyWords, type PrizeCurrency } from '@/lib/competitionGame';

export interface DonorSeat {
  id: number;
  rsn: string;
  kind: string;
}

/**
 * Recording gp handed over in game, on somebody's behalf. Credited to whoever gave it, split between
 * several people when they chipped in together. It lands approved: a treasurer entering it is the
 * approval. In the Coffer page's side panel.
 */
export default function RecordDonationForm({ pot, roster, onDone }: { pot: PrizeCurrency; roster: DonorSeat[]; onDone: () => void }) {
  const router = useRouter();
  const unit = currencyWords(pot);
  // `shares` is keyed by seat id so a name can be added or dropped without disturbing the others.
  const [donorSearch, setDonorSearch] = useState('');
  const [shares, setShares] = useState<Record<number, string>>({});
  const [donationTotal, setDonationTotal] = useState('');
  const [donationNote, setDonationNote] = useState('');
  const [recording, setRecording] = useState(false);
  const [msg, setMsg] = useState('');

  const chosen = roster.filter((r) => r.id in shares);
  const matches = donorSearch.trim()
    ? roster.filter((r) => !(r.id in shares) && r.rsn.toLowerCase().includes(donorSearch.trim().toLowerCase())).slice(0, 8)
    : [];
  const donationSum = chosen.reduce((sum, r) => sum + (parseGpInput(shares[r.id] ?? '') ?? 0), 0);

  function addDonor(seat: DonorSeat) {
    setShares((prev) => ({ ...prev, [seat.id]: '' }));
    setDonorSearch('');
  }

  function dropDonor(id: number) {
    setShares((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  /** Divide the typed total between everyone chosen, to the gp. */
  function splitTotal() {
    const total = parseGpInput(donationTotal);
    if (!total || chosen.length === 0) {
      setMsg('Pick who it came from, then enter the total.');
      return;
    }
    const amounts = splitEvenly(total, chosen.length);
    setShares(Object.fromEntries(chosen.map((r, i) => [r.id, String(amounts[i])])));
    setMsg('');
  }

  async function recordDonation() {
    const donors = chosen
      .map((r) => ({ clanMemberId: r.id, rsn: r.rsn, amount: parseGpInput(shares[r.id] ?? '') ?? 0 }))
      .filter((d) => d.amount > 0);
    if (donors.length === 0) {
      setMsg('Give at least one donor an amount.');
      return;
    }
    setRecording(true);
    setMsg('');
    try {
      const res = await clanFetch('/api/admin/coffer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ donors, note: donationNote || null, currency: pot }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setShares({});
        setDonationTotal('');
        setDonationNote('');
        router.refresh();
        onDone();
      } else {
        setMsg(data.error || 'That did not go through.');
      }
    } finally {
      setRecording(false);
    }
  }

  return (
    <div id="coffer-record-donation" className="space-y-4">
      <p className="text-sm text-text-muted">
        For gp handed over in game rather than reported through the site. Credit whoever gave it so the donor list can
        thank them, or split it between several people if they chipped in together. Entering it is the approval.
      </p>

      <div>
        <span className="mb-1 block text-xs text-text-muted">Who gave it</span>
        <div className="relative">
          <Input
            type="text"
            value={donorSearch}
            onChange={(e) => setDonorSearch(e.target.value)}
            placeholder="Search the roster"
            aria-label="Search the roster for a donor"
          />
          {matches.length > 0 && (
            <div className="absolute z-10 mt-1 w-full overflow-hidden rounded-lg border border-card-border bg-card-bg shadow-lg">
              {matches.map((seat) => (
                <button
                  key={seat.id}
                  type="button"
                  onClick={() => addDonor(seat)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-gold/10"
                >
                  <span className="truncate">{seat.rsn}</span>
                  {seat.kind === 'guest' && <span className="text-[11px] text-text-muted">guest</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {chosen.length > 0 && (
        <div className="space-y-2">
          {chosen.map((seat) => (
            <div key={seat.id} className="flex items-center gap-2 rounded-lg border border-gold/30 bg-gold/5 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-sm text-gold">{seat.rsn}</span>
              <Input
                type="text"
                inputMode="numeric"
                value={shares[seat.id] ?? ''}
                onChange={(e) => setShares((prev) => ({ ...prev, [seat.id]: e.target.value }))}
                placeholder="50m"
                className="w-28"
                aria-label={`Amount from ${seat.rsn}`}
              />
              <button
                type="button"
                onClick={() => dropDonor(seat.id)}
                className="h-9 w-9 rounded-lg text-text-muted transition-colors hover:text-red-400"
                aria-label={`Remove ${seat.rsn}`}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {chosen.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
          <span>Chipped in together?</span>
          <Input
            type="text"
            inputMode="numeric"
            value={donationTotal}
            onChange={(e) => setDonationTotal(e.target.value)}
            placeholder="total, e.g. 100m"
            className="w-36"
            aria-label="Total donation to split"
          />
          <button
            type="button"
            onClick={splitTotal}
            className="rounded-lg border border-card-border px-3 py-2 text-xs font-semibold transition-colors hover:text-foreground"
          >
            Split {chosen.length} ways
          </button>
        </div>
      )}

      <div>
        <span className="mb-1 block text-xs text-text-muted">What it was for (optional)</span>
        <Input
          type="text"
          value={donationNote}
          onChange={(e) => setDonationNote(e.target.value)}
          placeholder="Drop party fund"
          aria-label="Donation note"
        />
      </div>

      {msg && <p className="text-sm text-amber-300">{msg}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={recording || donationSum <= 0}
          onClick={recordDonation}
          className="rounded-lg border border-gold bg-gold px-4 py-2 text-sm font-bold text-background transition-colors hover:bg-gold/90 disabled:opacity-50"
        >
          {recording ? 'Recording…' : 'Record donation'}
        </button>
        {donationSum > 0 && (
          <span className="text-xs text-text-muted">
            {formatGp(donationSum)} {unit} from {chosen.filter((r) => (parseGpInput(shares[r.id] ?? '') ?? 0) > 0).length}{' '}
            {chosen.length === 1 ? 'person' : 'people'}
          </span>
        )}
      </div>
    </div>
  );
}
