'use client';

import { useState } from 'react';
import DateTimePicker from '@/components/DateTimePicker';

/** "Challenge someone": a head-to-head copy of this board with an invite link (lib/goalVersus). */
export default function ChallengeButton({ eventId }: { eventId: number }) {
  const [open, setOpen] = useState(false);
  const [deadline, setDeadline] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = new Date().toISOString().slice(0, 10);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/goals/versus', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ eventId, deadline: deadline || null }),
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

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="rounded-xl border border-card-border px-4 py-2 text-sm font-semibold hover:border-gold/40">
        Challenge someone
      </button>
    );
  }
  return (
    <div className="w-full rounded-xl border border-card-border bg-card-bg p-4">
      <p className="text-sm text-text-muted">
        Race somebody to these goals. You get a link to send them; the race starts for both of you when they join.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="text-[13px] font-medium">Finish by</span>
          <div className="mt-1 w-52">
            <DateTimePicker dateOnly value={deadline} onChange={setDeadline} min={today} placeholder="No end date" ariaLabel="Finish by" />
          </div>
        </label>
        <button type="button" onClick={go} disabled={busy} className="rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-60">
          {busy ? 'Making it…' : 'Make the challenge'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-sm text-text-muted hover:text-gold">
          Cancel
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-accent-red">{error}</p>}
    </div>
  );
}
