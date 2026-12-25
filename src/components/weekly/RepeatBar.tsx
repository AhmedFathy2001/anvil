'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { clanFetch } from '@/lib/clanFetch';
import type { RepeatState } from '@/lib/weeklyRepeat';
import { QUIET_RUNS } from '@/lib/weeklyRepeatPlan';

/**
 * Staff only, on the competition itself: that it repeats, how often, and the button that stops it.
 * On an older run it acts on the newest one, because that is the run the next is made from.
 */
export default function RepeatBar({ competitionId, state }: { competitionId: number; state: RepeatState }) {
  const router = useRouter();
  const [stopped, setStopped] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // Turning it off forgets the rotation on the server; keep it for a change of mind.
  const [rotation] = useState(state.rotation);
  const older = state.latestId !== competitionId;

  async function set(on: boolean) {
    setSaving(true);
    setError('');
    const res = await clanFetch(`/api/admin/weekly/${state.latestId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repeat: on ? { rotation: state.rotation ?? rotation } : null }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const data = await res?.json().catch(() => null);
      setError(data?.error ?? 'That didn’t save. Try again.');
      return;
    }
    setStopped(!on);
    router.refresh();
  }

  if (!state.on && !state.quiet && !stopped) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-card-border bg-card-bg px-4 py-2.5 text-sm">
      <span className="rounded-full bg-gold/15 px-2.5 py-0.5 text-xs font-medium text-gold">{state.on ? `Repeats ${state.every}` : 'Stopped repeating'}</span>
      <span className="min-w-0 flex-1 basis-56 text-text-muted">
        {state.on
          ? 'A new one starts by itself when it ends.'
          : state.quiet && !stopped
            ? `Nobody scored in the last ${QUIET_RUNS} runs, so no new one was started.`
            : 'No new one will start when it ends.'}
        {older && (
          <>
            {' '}
            <ClanLink href={`/weekly/${state.latestId}`} className="text-gold hover:text-gold-light">
              See the latest run
            </ClanLink>
          </>
        )}
        {error && <span className="block text-red-400">{error}</span>}
      </span>
      <button
        type="button"
        disabled={saving}
        onClick={() => set(!state.on)}
        className="rounded-lg border border-card-border px-3 py-1.5 text-[13px] font-semibold transition-colors hover:border-gold/60 disabled:opacity-50"
      >
        {saving ? 'Saving…' : state.on ? 'Stop repeating' : 'Start repeating again'}
      </button>
    </div>
  );
}
