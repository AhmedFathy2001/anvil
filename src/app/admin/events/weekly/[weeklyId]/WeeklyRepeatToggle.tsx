'use client';

import { useState } from 'react';

import Checkbox from '@/components/Checkbox';
import ClanLink from '@/components/ClanLink';
import { clanFetch } from '@/lib/clanFetch';

/**
 * "Start a new one when it ends" for a competition that already exists. Off stops the series: the next week is
 * only ever made from one that still says repeat (lib/weeklyRepeat). The rotation it was created
 * with is kept as it was.
 */
export default function WeeklyRepeatToggle({
  competitionId,
  initial,
  every,
  followed,
  rotationLabels,
}: {
  competitionId: number;
  initial: { rotation: string[] | null } | null;
  /** "every day", from its length. */
  every: string;
  /** The newest run, when this one was already followed: the switch here would do nothing. */
  followed: number | null;
  rotationLabels: string[];
}) {
  const [on, setOn] = useState(!!initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function toggle(next: boolean) {
    setSaving(true);
    setError('');
    setOn(next);
    const res = await clanFetch(`/api/admin/weekly/${competitionId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repeat: next ? { rotation: initial?.rotation ?? null } : null }),
    });
    setSaving(false);
    if (!res.ok) {
      setOn(!next);
      setError('That didn’t save. Try again.');
    }
  }

  if (followed) {
    return (
      <section id="weekly-repeat" className="mb-6 scroll-mt-24 rounded-xl border border-gold/25 bg-gold/[0.05] p-4 text-sm text-text-muted">
        A new one already started after this. Whether it keeps repeating is set on{' '}
        <ClanLink href={`/admin/events/weekly/${followed}/settings#weekly-repeat`} className="text-gold hover:text-gold-light">
          the latest run
        </ClanLink>
        .
      </section>
    );
  }
  return (
    <section id="weekly-repeat" className="scroll-mt-24 rounded-xl border border-gold/25 bg-gold/[0.05] p-4 mb-6 space-y-2">
      <Checkbox
        checked={on}
        onChange={toggle}
        disabled={saving}
        label="Start a new one when it ends"
        description={
          on
            ? rotationLabels.length > 1
              ? `A new one ${every}, rotating through ${rotationLabels.join(', ')}.`
              : `A new one ${every}, with the same length and prizes.`
            : 'Off: no new one starts after this.'
        }
        className="text-sm"
      />
      {error && <p className="text-sm text-red-400">{error}</p>}
    </section>
  );
}
