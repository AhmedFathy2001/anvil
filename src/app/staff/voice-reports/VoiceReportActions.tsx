'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useDialog } from '@/components/Confirm';

const BUTTON = 'rounded border border-card-border px-2.5 py-1 text-xs hover:border-gold/50 hover:text-gold disabled:opacity-50';

/** Staff's buttons on one open voice report (api/staff/voice-reports/:id). */
export default function VoiceReportActions({ id, track, owner, unblock = false }: { id: number; track: boolean; owner: boolean; unblock?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { confirm } = useDialog();
  const act = async (action: string) => {
    if (action === 'delete' && !(await confirm({ title: 'Delete this audio track?', body: 'It is removed for good, for its owner too. The replay stays.', confirmLabel: 'Delete', tone: 'danger' }))) return;
    setBusy(true);
    setErr(null);
    const res = await fetch(/* clan-prefix: platform -- the staff surface is on the apex */ `/api/staff/voice-reports/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) setErr(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That did not work. Try again.');
    else router.refresh();
  };
  if (unblock)
    return (
      <div className="mt-2 flex items-center gap-2">
        <button type="button" disabled={busy} className={BUTTON} onClick={() => act('unblock')}>
          Turn their live voice back on
        </button>
        {err && <span className="text-xs text-accent-red">{err}</span>}
      </div>
    );
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {track && (
        <>
          <button type="button" disabled={busy} className={BUTTON} onClick={() => act('mute')}>
            Mute track
          </button>
          <button type="button" disabled={busy} className={BUTTON} onClick={() => act('delete')}>
            Delete track
          </button>
        </>
      )}
      {owner && (
        <button type="button" disabled={busy} className={BUTTON} onClick={() => act('block')}>
          Turn their live voice off
        </button>
      )}
      <button type="button" disabled={busy} className={BUTTON} onClick={() => act('dismiss')}>
        Dismiss
      </button>
      {err && <span className="text-xs text-accent-red">{err}</span>}
    </div>
  );
}
