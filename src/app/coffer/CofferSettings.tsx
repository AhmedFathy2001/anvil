'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import Checkbox from '@/components/Checkbox';
import ClanLink from '@/components/ClanLink';
import { clanFetch } from '@/lib/clanFetch';
import type { PrizeCurrency } from '@/lib/competitionGame';

/**
 * The coffer's set-once switches, in the Coffer page's side panel. Here rather than under Clan
 * settings: the people who keep the coffer know whether the clan hands HCW gp around, and Clan
 * settings is closed to a treasurer.
 */
export default function CofferSettings({
  pot,
  hcwCoffer,
  feeConfirmations,
}: {
  pot: PrizeCurrency;
  hcwCoffer: boolean;
  /** How many confirmations settling a paid entry fee takes; null when entry fees are off. */
  feeConfirmations: number | null;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  async function setHcwCoffer(on: boolean) {
    setSaving(true);
    setMsg('');
    try {
      const res = await clanFetch('/api/admin/coffer', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hcwCoffer: on }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(data.error || 'That did not go through.');
        return;
      }
      // Switched off while looking at it: back to the main pot, which is the only one left.
      if (!on && pot === 'hcw') router.replace(window.location.pathname, { scroll: false });
      else router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div id="coffer-hcw" className="rounded-xl border border-card-border p-4">
        <Checkbox
          checked={hcwCoffer}
          disabled={saving}
          onChange={setHcwCoffer}
          label={
            <>
              Keep a Hardcore Worlds coffer
              {saving && <span className="ml-2 text-xs font-normal text-text-muted">Saving…</span>}
            </>
          }
          description="A second pot, in HCW gp, that your staff keep by hand. Off, every prize is paid from the main game coffer."
        />
      </div>
      {feeConfirmations != null && (
        <div className="rounded-xl border border-card-border p-4 text-sm">
          <p className="font-medium">Settling a paid entry fee</p>
          <p className="mt-1 text-text-muted">
            {feeConfirmations === 0
              ? 'Takes no second signature: marking a fee paid settles it outright.'
              : `Takes ${feeConfirmations} confirmation${feeConfirmations === 1 ? '' : 's'} from someone other than whoever collected it.`}
          </p>
          <ClanLink href="/admin/rules#fees" className="mt-2 inline-block text-xs font-medium text-gold underline-offset-2 hover:underline">
            Change this in Rules
          </ClanLink>
        </div>
      )}
      {msg && <p className="text-sm text-amber-300">{msg}</p>}
    </div>
  );
}
