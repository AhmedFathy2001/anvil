'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useDialog } from '@/components/Confirm';
import { clanFetch, clanUrl } from '@/lib/clanFetch';

/**
 * Stopping a competition: end a running one early (its results post and its prizes settle), or call
 * off one that hasn't started. Shared by the competition's home and its Settings, so whoever runs it
 * finds the same two answers in both.
 */
export function useEndCompetition(comp: { id: number; title: string }) {
  const router = useRouter();
  const { confirm, notify } = useDialog();
  const [busy, setBusy] = useState(false);

  // Pulling the end date to now hands it to the normal finish: the next lifecycle tick closes it,
  // posts the results and settles any prizes.
  async function endNow() {
    const ok = await confirm({
      title: 'End this competition now?',
      body: 'Gains stop counting now. The results post to Discord and any prizes are settled within 15 minutes.',
      confirmLabel: 'End now',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await clanFetch(`/api/admin/weekly/${comp.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endDate: new Date().toISOString() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return notify(data.error || 'Could not end it.', 'error');
      notify('Ended. The results post within 15 minutes.');
      router.refresh();
    } catch {
      notify('Could not reach Anvil. Check your connection and try again.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function callOff() {
    const ok = await confirm({
      title: `Call off “${comp.title}”?`,
      body: 'It hasn’t started, so there are no results to keep: it is removed, and any prize gp held for it goes back to the coffer. Entry fees already paid are yours to hand back.',
      confirmLabel: 'Call it off',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await clanFetch(`/api/admin/weekly/${comp.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        notify(data.error || 'Could not call it off.', 'error');
        setBusy(false);
        return;
      }
      router.push(clanUrl('/admin/schedule'));
      router.refresh();
    } catch {
      notify('Could not reach Anvil. Check your connection and try again.', 'error');
      setBusy(false);
    }
  }

  return { endNow, callOff, busy };
}
