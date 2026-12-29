'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { useDialog } from '@/components/Confirm';
import DialogFrame from '@/components/DialogFrame';
import Textarea from '@/components/Textarea';
import { BTN, BTN_GOLD, send } from '../../_components/ui';

export interface OwnerCandidate {
  userId: number;
  name: string;
  role: string;
  /** "Last seen yesterday" */
  seen: string;
}

/**
 * Hand a clan to someone who already helps run it, now: no request and no 3-day hold
 * (lib/ownershipTransfers staffTransferNow), or appoint one where there is no owner at all. Only an
 * admin can take it from an owner, so anyone else is made an admin first, on the People tab.
 */
export default function ChangeOwner({
  clanId,
  clanName,
  owner,
  candidates,
  preselect = null,
  label = 'Change owner',
  className = BTN,
}: {
  clanId: number;
  clanName: string;
  owner: string | null;
  candidates: OwnerCandidate[];
  preselect?: number | null;
  label?: string;
  className?: string;
}) {
  const router = useRouter();
  const { notify } = useDialog();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const eligible = owner ? candidates.filter((c) => c.role === 'admin') : candidates;
  const target = eligible.find((c) => c.userId === to) ?? null;

  async function go() {
    if (!target) return;
    setBusy(true);
    setError(null);
    const res = owner
      ? await send('/api/staff/ownership-transfers', 'POST', { action: 'transfer-now', clanId, toUserId: target.userId, reason })
      : await send(`/api/staff/clans/${clanId}/owner`, 'POST', { userId: target.userId });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setOpen(false);
    notify(`${target.name} now owns ${clanName}.`);
    router.refresh();
  }

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setTo(preselect ?? (eligible.length === 1 ? eligible[0].userId : null));
          setReason('');
          setError(null);
          setOpen(true);
        }}
      >
        {label}
      </button>
      {open && (
        <DialogFrame
          dirty={reason.trim() !== ''}
          onClose={() => setOpen(false)}
          ariaLabel={`Change the owner of ${clanName}`}
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          panelClassName="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-card-border bg-card-bg p-5"
        >
          {(close) => (
            <>
              <h2 className="text-lg font-bold">{owner ? `Change the owner of ${clanName}` : `Give ${clanName} an owner`}</h2>
              <p className="mt-1 text-sm text-text-muted">
                {owner
                  ? `${owner} becomes an ordinary admin. Both people are told, with your reason. This skips the 3-day wait and replaces any handover already asked for.`
                  : 'Nobody owns this clan, so it cannot hand itself over. Pick someone who already has a role in it.'}
              </p>
              {eligible.length === 0 ? (
                <p className="mt-4 rounded-lg border border-card-border p-3 text-sm">
                  {owner ? 'It has no admins to hand it to. Make someone an admin on the People tab first.' : 'Nobody has a role here yet. Give someone one on the People tab first.'}
                </p>
              ) : (
                <div role="group" aria-label="New owner" className="mt-4 flex max-h-64 flex-col gap-2 overflow-y-auto">
                  {eligible.map((c) => (
                    <button
                      key={c.userId}
                      type="button"
                      aria-pressed={to === c.userId}
                      onClick={() => setTo(c.userId)}
                      className={`flex min-h-11 flex-wrap items-center justify-between gap-x-3 rounded-lg border px-3 py-2 text-left text-sm ${to === c.userId ? 'border-gold bg-gold/10' : 'border-card-border hover:border-gold/40'}`}
                    >
                      <span className="font-semibold">{c.name}</span>
                      <span className="text-text-muted">
                        {c.role}, {c.seen}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {owner && eligible.length > 0 && (
                <label className="mt-4 block text-sm text-text-muted">
                  Reason, seen by both people
                  <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} className="mt-1 w-full" />
                </label>
              )}
              {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <button type="button" onClick={close} className={BTN}>
                  Cancel
                </button>
                <button type="button" disabled={busy || !target || (!!owner && !reason.trim())} onClick={() => void go()} className={BTN_GOLD}>
                  {busy ? 'Saving…' : target ? `Make ${target.name} the owner` : 'Pick someone'}
                </button>
              </div>
            </>
          )}
        </DialogFrame>
      )}
    </>
  );
}
