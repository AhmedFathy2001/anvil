'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import Input from '@/components/Input';
import { useDialog } from '@/components/Confirm';
import { clanFetch } from '@/lib/clanFetch';
import { formatGp, parseGpInput } from '@/lib/adminEventsFormat';
import { currencyWords, type PrizeCurrency } from '@/lib/competitionGame';

/**
 * gp that moved outside Anvil: seeding the pot, spending it on something else, fixing a confirmed
 * mistake. Its own ledger line with the treasurer's name on it. In the Coffer page's side panel.
 */
export default function CorrectPotForm({ pot, onDone }: { pot: PrizeCurrency; onDone: () => void }) {
  const router = useRouter();
  const { confirm } = useDialog();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const hcw = pot === 'hcw';
  const unit = currencyWords(pot);

  async function adjust(direction: 1 | -1, force = false) {
    const parsed = parseGpInput(amount);
    if (!parsed) {
      setMsg('Enter an amount, like 50m.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const res = await clanFetch('/api/admin/coffer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: parsed * direction, note: note || null, force, currency: pot }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setAmount('');
        setNote('');
        router.refresh();
        onDone();
        return;
      }
      // Taking it below zero is a decision, not a mistake, usually: the server refuses by default
      // (a typo, or gp already promised), but gp really can leave in game before anyone writes it
      // down. So the refusal comes back as a choice, naming the balance it would leave.
      if (data.needsConfirm) {
        const ok = await confirm({
          title: hcw ? 'Take the Hardcore Worlds coffer below zero?' : 'Take the coffer below zero?',
          body: `${data.error} Recording it anyway leaves the coffer at ${formatGp(data.wouldLeave)} ${unit}, a debt the clan owes, shown to everyone who opens this page.`,
          confirmLabel: 'Record it anyway',
          tone: 'danger',
        });
        if (ok) await adjust(direction, true);
        return;
      }
      setMsg(data.error || 'That did not go through.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div id="coffer-correct" className="space-y-4">
      <p className="text-sm text-text-muted">
        For gp that moved outside Anvil: seeding the pot, spending it on something else, fixing a confirmed mistake. It gets
        its own line in the ledger with your name on it.
      </p>
      <div>
        <span className="mb-1 block text-xs text-text-muted">Amount{hcw ? ' in HCW gp' : ''}</span>
        <Input type="text" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="50m" aria-label="Adjustment amount" />
      </div>
      <div>
        <span className="mb-1 block text-xs text-text-muted">What happened</span>
        <Input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Seeded from the old bank" aria-label="Adjustment note" />
      </div>
      {msg && <p className="text-sm text-amber-300">{msg}</p>}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => adjust(1)}
          className="rounded-lg border border-gold bg-gold px-4 py-2 text-sm font-bold text-background transition-colors hover:bg-gold/90 disabled:opacity-50"
        >
          Add to the pot
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => adjust(-1)}
          className="rounded-lg border border-card-border px-4 py-2 text-sm text-text-muted transition-colors hover:text-foreground disabled:opacity-50"
        >
          Take out
        </button>
      </div>
    </div>
  );
}
