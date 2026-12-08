'use client';

import { useState } from 'react';
import Select from '@/components/Select';

/** Join a head-to-head goals board with one of your verified characters (lib/goalVersus). */
export default function JoinVersus({ token, characters }: { token: string; characters: { id: number; rsn: string }[] }) {
  const [accountId, setAccountId] = useState(characters[0] ? String(characters[0].id) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/goals/join', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, accountId: Number(accountId) }),
      });
      const data: { eventId?: number; error?: string } = await res.json().catch(() => ({}));
      if (!res.ok || !data.eventId) {
        setError(data.error ?? 'That didn’t work. Try again.');
        return;
      }
      window.location.assign(`/goals/${data.eventId}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="block">
        <span className="text-sm font-medium">Play as</span>
        <div className="mt-1 w-56">
          <Select value={accountId} onChange={setAccountId} options={characters.map((c) => ({ value: String(c.id), label: c.rsn }))} ariaLabel="Play as" />
        </div>
      </label>
      <button type="button" onClick={join} disabled={busy || !accountId} className="rounded-xl bg-gold px-5 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-60">
        {busy ? 'Joining…' : 'Accept and start'}
      </button>
      {error && <p className="w-full text-sm text-accent-red">{error}</p>}
    </div>
  );
}
