'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';
import DialogFrame from '@/components/DialogFrame';
import Select from '@/components/Select';
import Textarea from '@/components/Textarea';
import { BTN, BTN_GOLD, send } from '../../_components/ui';

const HOURS = [1, 2, 4, 8, 24];
const REASON_MIN = 8;

/** Borrow admin in this clan for a few hours, and hand it back (lib/actAs). The clan's log shows both. */
export default function StepIn({ clanId, clanName, adminHref, grant }: { clanId: number; clanName: string; adminHref: string; grant: { id: number; until: string } | null }) {
  const router = useRouter();
  const { notify } = useDialog();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [hours, setHours] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function take() {
    setBusy(true);
    setError(null);
    const res = await send('/api/staff/act-as', 'POST', { clanId, reason, hours });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setOpen(false);
    notify(`You are an admin of ${clanName} for ${hours} ${hours === 1 ? 'hour' : 'hours'}.`);
    router.refresh();
  }

  async function handBack() {
    if (!grant) return;
    setBusy(true);
    const res = await send('/api/staff/act-as', 'DELETE', { id: grant.id });
    setBusy(false);
    if (!res.ok) return notify(res.error, 'error');
    notify('Handed back.');
    router.refresh();
  }

  if (grant) {
    return (
      <>
        <ClanLink href={adminHref} className={BTN}>
          Open its admin
        </ClanLink>
        <button type="button" disabled={busy} onClick={() => void handBack()} title={`Ends by itself at ${grant.until.slice(11, 16)} UTC`} className={`${BTN} border-amber-700 text-amber-300`}>
          Hand back admin
        </button>
      </>
    );
  }
  return (
    <>
      <button
        type="button"
        className={BTN}
        onClick={() => {
          setReason('');
          setError(null);
          setOpen(true);
        }}
      >
        Step in as admin
      </button>
      {open && (
        <DialogFrame
          dirty={reason.trim() !== ''}
          onClose={() => setOpen(false)}
          ariaLabel={`Step in as admin of ${clanName}`}
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          panelClassName="w-full max-w-lg rounded-2xl border border-card-border bg-card-bg p-5"
        >
          {(close) => (
            <>
              <h2 className="text-lg font-bold">Step in as admin of {clanName}</h2>
              <p className="mt-1 text-sm text-text-muted">You get admin access here and it ends by itself. The clan sees that you were in, and why.</p>
              <div className="mt-4 text-sm text-text-muted">
                For how long
                <Select value={String(hours)} onChange={(v) => setHours(Number(v))} options={HOURS.map((h) => ({ value: String(h), label: `${h} ${h === 1 ? 'hour' : 'hours'}` }))} ariaLabel="For how long" className="mt-1 w-40" />
              </div>
              <label className="mt-4 block text-sm text-text-muted">
                Reason, seen by the clan (at least {REASON_MIN} letters)
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} className="mt-1 w-full" />
              </label>
              {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
              <div className="mt-4 flex justify-end gap-2">
                <button type="button" onClick={close} className={BTN}>
                  Cancel
                </button>
                <button type="button" disabled={busy || reason.trim().length < REASON_MIN} onClick={() => void take()} className={BTN_GOLD}>
                  {busy ? 'Saving…' : 'Step in'}
                </button>
              </div>
            </>
          )}
        </DialogFrame>
      )}
    </>
  );
}
