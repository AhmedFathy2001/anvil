'use client';

import { useState } from 'react';

import { useDialog } from '@/components/Confirm';
import { clanFetch } from '@/lib/clanFetch';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/**
 * For an admin, treasurer or moderator who can't pay: ask the owner to let them (lib/planPayRequests).
 * Once asked it says so, and can be asked again a week later.
 */
export default function AskToPay({ askedAt, canAsk, compact = false }: { askedAt: string | null; canAsk: boolean; compact?: boolean }) {
  const { notify } = useDialog();
  const [asked, setAsked] = useState<string | null>(askedAt);
  const [ready, setReady] = useState(canAsk);
  const [busy, setBusy] = useState(false);

  async function ask() {
    setBusy(true);
    try {
      const res = await clanFetch('/api/admin/plan-pay-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = (await res.json().catch(() => ({}))) as { error?: string; askedAt?: string };
      if (!res.ok) notify(data.error ?? 'Could not send that.', 'error');
      else {
        setAsked(data.askedAt ?? new Date().toISOString());
        setReady(false);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={compact ? 'mt-4 border-t border-card-border pt-4' : 'rounded-lg border border-card-border bg-background/40 p-4'}>
      <p className="text-[14px] font-semibold">Want to pay for the plan?</p>
      <p className="mt-1 text-[12.5px] leading-relaxed text-text-muted">
        The owner decides who pays. Ask them and they&rsquo;ll get a notice and a Discord message. If they agree, you subscribe
        here with a membership on your own Gumroad account.
      </p>
      {asked && !ready ? (
        <p className="mt-3 text-[13px] text-gold">Asked {day(asked)}, waiting for the owner</p>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={ask}
          className="mt-3 h-9 rounded-md bg-gold px-4 text-[13px] font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
        >
          {asked ? 'Ask the owner again' : 'Ask the owner to let me pay'}
        </button>
      )}
    </div>
  );
}
