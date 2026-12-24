'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { clanFetch } from '@/lib/clanFetch';

/** Approve a held loot drop, take one out, or put one back (POST /api/admin/weekly/[id]/hunt, action 'loot'). */
export default function RushLootActions({ competitionId, lootId, waiting, removed }: { competitionId: number; lootId: number; waiting: boolean; removed: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function decide(decision: 'approve' | 'remove' | 'restore') {
    setBusy(true);
    setError('');
    try {
      const res = await clanFetch(`/api/admin/weekly/${competitionId}/hunt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'loot', lootId, decision }),
      });
      if (res.ok) router.refresh();
      else setError(((await res.json().catch(() => ({}))) as { error?: string }).error || 'Could not save.');
    } catch {
      setError('Could not save.');
    } finally {
      setBusy(false);
    }
  }
  const btn = 'min-h-9 rounded-lg border px-3 text-xs font-semibold disabled:opacity-50';
  return (
    <span className="flex items-center gap-2">
      {removed ? (
        <button type="button" disabled={busy} onClick={() => decide('restore')} className={`${btn} border-card-border hover:bg-white/5`}>
          Put back
        </button>
      ) : (
        <>
          {waiting && (
            <button type="button" disabled={busy} onClick={() => decide('approve')} className={`${btn} border-gold/40 text-gold hover:bg-gold/10`}>
              Count it
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => decide('remove')} className={`${btn} border-red-400/40 text-red-300 hover:bg-red-400/10`}>
            Take out
          </button>
        </>
      )}
      {error && <span className="text-xs text-red-300">{error}</span>}
    </span>
  );
}
