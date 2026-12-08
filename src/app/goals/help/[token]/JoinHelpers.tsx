'use client';

import { useState } from 'react';

export default function JoinHelpers({ token }: { token: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function join() {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/goals/help', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }).catch(() => null);
    const data: { error?: string; eventId?: number } = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok || !data.eventId) {
      setBusy(false);
      return setError(data.error ?? 'That didn’t work. Try again.');
    }
    window.location.assign(`/goals/${data.eventId}`); // eslint-disable-line @next/next/no-location-assign-relative-destination -- a full load picks up the new rights
  }
  return (
    <div>
      <button type="button" onClick={join} disabled={busy} className="rounded-xl bg-gold px-5 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-60">
        {busy ? 'Joining…' : 'Help run this board'}
      </button>
      {error && <p className="mt-3 text-sm text-accent-red">{error}</p>}
    </div>
  );
}
