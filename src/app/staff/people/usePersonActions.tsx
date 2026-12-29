'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { useDialog } from '@/components/Confirm';
import { send } from '../_components/ui';

/** Send a change, say how it went, and re-read the page. Shared by the People list and a person's page. */
export function usePersonActions() {
  const router = useRouter();
  const { ask, confirm, notify } = useDialog();
  const [busy, setBusy] = useState(false);

  async function run(url: string, method: string, body: unknown, done: string | ((data: Record<string, unknown>) => string)): Promise<boolean> {
    setBusy(true);
    const res = await send(url, method, body);
    setBusy(false);
    if (!res.ok) {
      notify(res.error, 'error');
      return false;
    }
    notify(typeof done === 'string' ? done : done(res.data));
    router.refresh();
    return true;
  }

  async function ban(p: { playerId: number; name: string }, banned: boolean) {
    const reason = await ask({
      title: banned ? `Ban ${p.name} from Anvil?` : `Lift the ban on ${p.name}?`,
      body: banned ? 'They are signed out and cannot use any clan. To bar them from one clan only, use that clan’s page.' : 'They can sign in to Anvil again.',
      label: 'Reason, kept in the operator log',
      required: true,
      multiline: true,
      confirmLabel: banned ? 'Ban from Anvil' : 'Lift ban',
      tone: banned ? 'danger' : 'gold',
    });
    if (reason) await run(`/api/staff/people/${p.playerId}`, 'PATCH', { banned, reason }, banned ? `${p.name} is banned from Anvil.` : `${p.name} can sign in again.`);
  }

  return { busy, run, ban, ask, confirm };
}
