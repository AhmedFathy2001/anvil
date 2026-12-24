'use client';

import { useState } from 'react';
import Checkbox from '@/components/Checkbox';
import { clanFetch } from '@/lib/clanFetch';
import SettingsCard from './SettingsCard';

/**
 * Check for shared accounts (rules.sharingChecks). It is about who plays, so it sits with who can join;
 * it was a tick box at the foot of the Discord rules card. Saves as it is flipped, through the same
 * endpoint as before.
 */
export default function SharedAccountsPanel({ eventId, initial }: { eventId: number; initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function flip(next: boolean) {
    setOn(next);
    setBusy(true);
    setMsg(null);
    const res = await clanFetch(`/api/admin/events/${eventId}/rulebook`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sharingChecks: next }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) {
      setMsg({ ok: true, text: 'Saved.' });
      return;
    }
    const data = res ? await res.json().catch(() => ({})) : {};
    setOn(!next);
    setMsg({ ok: false, text: data.error ?? 'That did not save.' });
  }

  return (
    <SettingsCard
      id="shared-accounts"
      title="Shared accounts"
      description="Flags to staff, never a block. Players are told on the rules and sign-up pages."
    >
      <Checkbox
        checked={on}
        onChange={flip}
        disabled={busy}
        label="Check for shared accounts"
        description="Staff see when accounts of different players connect from the same network, when one account connects from two countries within a few hours, and when an account added after the start connects from another country than its owner's other accounts or its team. One person's own accounts on one network are not flagged. Addresses are never stored: only a code that means something on this event, deleted 30 days after it ends."
      />
      {msg && <p className={`mt-3 text-[12.5px] ${msg.ok ? 'text-accent-green-light' : 'text-red-400'}`}>{msg.text}</p>}
    </SettingsCard>
  );
}
