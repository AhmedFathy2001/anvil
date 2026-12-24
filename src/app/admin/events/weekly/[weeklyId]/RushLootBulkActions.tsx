'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { clanFetch } from '@/lib/clanFetch';

/**
 * Take out every loot drop of one player, or put them all back (POST /api/admin/weekly/[id]/hunt,
 * action 'loot-all'). Taking out asks once more before it goes.
 */
export default function RushLootBulkActions({ competitionId, participantId, rsn, counting, removed }: { competitionId: number; participantId: number; rsn: string; counting: number; removed: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState('');
  async function run(decision: 'remove' | 'restore') {
    setBusy(true);
    setError('');
    try {
      const res = await clanFetch(`/api/admin/weekly/${competitionId}/hunt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'loot-all', participantId, decision }),
      });
      if (res.ok) {
        setSure(false);
        router.refresh();
      } else setError(((await res.json().catch(() => ({}))) as { error?: string }).error || 'Could not save.');
    } catch {
      setError('Could not save.');
    } finally {
      setBusy(false);
    }
  }
  const btn = 'min-h-9 rounded-lg border px-3 text-xs font-semibold disabled:opacity-50';
  return (
    <span className="flex flex-wrap items-center gap-2">
      {counting > 0 &&
        (sure ? (
          <>
            <button type="button" disabled={busy} onClick={() => run('remove')} className={`${btn} border-red-400/60 bg-red-400/10 text-red-300 hover:bg-red-400/20`}>
              {busy ? 'Taking out…' : `Yes, take out all ${counting} of ${rsn}’s`}
            </button>
            <button type="button" disabled={busy} onClick={() => setSure(false)} className={`${btn} border-card-border hover:bg-white/5`}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => setSure(true)} className={`${btn} border-red-400/40 text-red-300 hover:bg-red-400/10`}>
            Take out all
          </button>
        ))}
      {removed > 0 && !sure && (
        <button type="button" disabled={busy} onClick={() => run('restore')} className={`${btn} border-card-border hover:bg-white/5`}>
          Put all back
        </button>
      )}
      {error && <span className="text-xs text-red-300">{error}</span>}
    </span>
  );
}
