'use client';

import { useState } from 'react';

export default function TakeJob({ eventId, token }: { eventId: number; token: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function take() {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/events/${eventId}/staff-invite/${token}`, { method: 'POST' }); // clan-prefix: platform -- an outsider has no clan in the address
      const data = (await res.json().catch(() => null)) as { href?: string; error?: string } | null;
      if (!res.ok || !data?.href) throw new Error(data?.error ?? 'That did not work. Try again.');
      // A full load: the clan's menu has to be drawn for somebody who now helps run its event.
      window.location.assign(data.href);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={take}
        disabled={busy}
        className="min-h-11 rounded-lg bg-gold px-5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50"
      >
        {busy ? 'Accepting…' : 'Accept'}
      </button>
      {error && <p role="alert" className="mt-3 text-sm text-red-400">{error}</p>}
    </>
  );
}
