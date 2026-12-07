'use client';

import { useState } from 'react';

export default function ClaimClient({ token, waiting }: { token: string; waiting: boolean }) {
  const [state, setState] = useState<'idle' | 'busy' | 'waiting'>(waiting ? 'waiting' : 'idle');
  const [error, setError] = useState<string | null>(null);

  async function claim() {
    setState('busy');
    setError(null);
    const res = await fetch(`/api/claim/${encodeURIComponent(token)}`, { method: 'POST' });
    const data = await res.json().catch(() => null);
    if (!res.ok) { setError(data?.error ?? 'That did not work. Try again.'); setState('idle'); return; }
    if (data?.moved && data.next) { window.location.href = data.next; return; }
    setState('waiting');
  }

  return (
    <div className="space-y-2">
      {error && <p className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      {state === 'waiting' ? (
        <>
          <p className="rounded-lg border border-gold/40 bg-gold/10 px-3 py-2 text-sm text-foreground">
            Asked. Anvil will check it is you and hand it over; you will find it under your spaces once it is done.
          </p>
          <button type="button" onClick={claim} className="text-xs text-text-muted hover:text-foreground underline">
            I have connected my channel now, check again
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={claim}
          disabled={state === 'busy'}
          className="w-full rounded-lg bg-gold px-4 py-2 text-sm font-semibold text-brown-dark transition-colors hover:bg-yellow-500 disabled:opacity-50"
        >
          Claim this space
        </button>
      )}
    </div>
  );
}
