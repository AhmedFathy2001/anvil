'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { useDialog } from '@/components/Confirm';

/** Settle a disputed in-game name for one clan, taking it from the clan that has it now, if any. */
export default function GiveName({ clan, holder, inGameName }: { clan: { id: number; name: string }; holder: { id: number; name: string } | null; inGameName: string }) {
  const router = useRouter();
  const { confirm } = useDialog();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function give() {
    const ok = await confirm({
      title: `Give ${inGameName} to ${clan.name}?`,
      body: holder ? `${holder.name} loses the name, and the members its roster sync added become guests there.` : `${clan.name} becomes the verified clan for this name.`,
      confirmLabel: 'Give the name',
      tone: holder ? 'danger' : 'gold',
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/staff/clans/${clan.id}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ verified: true, inGameName, takeFrom: holder?.id }),
    }).catch(() => null);
    const data: { error?: string } = (await res?.json().catch(() => null)) ?? {};
    setBusy(false);
    if (!res?.ok) return setError(data.error ?? 'That did not save. Try again.');
    router.refresh();
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      {error && <span className="text-xs text-accent-red">{error}</span>}
      <button type="button" disabled={busy} onClick={() => void give()} className="min-h-10 rounded-lg border border-card-border px-3 text-sm hover:border-gold/50 hover:text-gold disabled:opacity-50">
        {busy ? 'Saving…' : `Give it to ${clan.name}`}
      </button>
    </span>
  );
}
