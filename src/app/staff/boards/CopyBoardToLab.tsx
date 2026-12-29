'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

/**
 * "Copy to lab" on /staff/boards: the whole board (tiles, combo parts, rules, event type) onto a
 * fresh lab session on your main character, then opens it. The clan's board is only read.
 */
export default function CopyBoardToLab({ eventId, size = 'sm' }: { eventId: number; size?: 'sm' | 'md' }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function copy() {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/staff/lab/from-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setBusy(false);
      setError(data.error ?? `Failed (${res.status})`);
      return;
    }
    router.push(`/staff/lab/${data.eventId}`);
  }

  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={copy}
        disabled={busy}
        className={`${size === 'md' ? 'rounded-lg border border-gold/40 px-3 py-1.5 text-sm text-gold hover:bg-gold/10' : 'min-h-8 px-1 text-xs text-text-muted hover:text-gold'} whitespace-nowrap transition-colors disabled:opacity-50`}
      >
        {busy ? 'Copying…' : 'Copy to lab'}
      </button>
      {error && <span className="text-xs text-red-400">{error}</span>}
    </span>
  );
}
