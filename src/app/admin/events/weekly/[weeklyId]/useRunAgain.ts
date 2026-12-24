'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useDialog } from '@/components/Confirm';
import { clanFetch, clanUrl } from '@/lib/clanFetch';

/** "Run it again" on a finished competition, from the events list or its own page: makes the copy and opens its settings. */
export function useRunAgain(comp: { id: number; title: string }) {
  const router = useRouter();
  const { confirm, notify } = useDialog();
  const [copying, setCopying] = useState(false);

  async function runAgain() {
    const ok = await confirm({
      title: `Run “${comp.title}” again?`,
      body: 'A copy is made with the same settings, prizes and teams, starting at the same time of day, at least 12 hours from now. You are taken to it, so you can change the dates or anything else first.',
      confirmLabel: 'Create the copy',
      tone: 'gold',
    });
    if (!ok) return;
    setCopying(true);
    try {
      const res = await clanFetch(`/api/admin/weekly/${comp.id}/again`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return notify(data.error || 'Could not copy that competition.', 'error');
      router.push(clanUrl(`/admin/events/weekly/${data.id}/settings`));
    } catch {
      notify('Could not reach Anvil. Check your connection and try again.', 'error');
    } finally {
      setCopying(false);
    }
  }

  return { runAgain, copying };
}
