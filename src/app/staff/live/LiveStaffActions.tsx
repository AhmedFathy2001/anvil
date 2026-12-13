'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import Textarea from '@/components/Textarea';
import { useDialog } from '@/components/Confirm';
import { Segmented } from '@/components/live/LiveModPanel';
import { STAFF_REASON_MAX, STAFF_REASON_MIN, SUSPEND_LABELS, SUSPEND_PERIODS, type SuspendPeriod } from '@/lib/liveModRules';

const BUTTON = 'inline-flex h-7 items-center rounded-md border border-card-border px-2.5 text-xs text-foreground/85 hover:border-gold/50 hover:text-gold disabled:opacity-50';
const DANGER = 'inline-flex h-7 items-center rounded-md border border-accent-red/40 px-2.5 text-xs text-accent-red hover:bg-accent-red/10 disabled:opacity-50';

type Body = Record<string, unknown>;

function useStaffAct() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const act = async (body: Body) => {
    setBusy(true);
    setErr(null);
    const res = await fetch(/* clan-prefix: platform -- the staff surface is on the apex */ '/api/staff/live', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setErr(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That did not work. Try again.');
      return false;
    }
    router.refresh();
    return true;
  };
  return { busy, err, act };
}

/** Asks a reason (required) before an act a streamer feels. */
function useReason() {
  const { ask } = useDialog();
  return (title: string, body: string, confirmLabel: string) => ask({ title, body, label: 'Reason, for the operator log', required: true, multiline: true, confirmLabel, tone: 'danger' });
}

/** A running stream's row: end it, hide it from Live now (or list it again), suspend its streamer. */
export function LiveStreamActions({ streamId, userId, name, hidden, suspended, canAct }: { streamId: number; userId: number; name: string; hidden: boolean; suspended: boolean; canAct: boolean }) {
  const { busy, err, act } = useStaffAct();
  const reason = useReason();
  const [suspend, setSuspend] = useState(false);
  if (!canAct) return <span className="text-xs text-text-dim">Staff only</span>;
  return (
    <div className="inline-flex flex-col items-end gap-1.5">
      <div className="flex flex-wrap justify-end gap-1.5">
        <button
          type="button"
          className={BUTTON}
          disabled={busy}
          onClick={async () => {
            if (hidden) return void act({ action: 'unhide', streamId });
            const r = await reason(`Hide ${name}’s stream from Live now?`, 'It keeps running and anyone with the link still watches. It just isn’t listed.', 'Hide');
            if (r) void act({ action: 'hide', streamId, reason: r });
          }}
        >
          {hidden ? 'List again' : 'Hide'}
        </button>
        <button
          type="button"
          className={DANGER}
          disabled={busy}
          onClick={async () => {
            const r = await reason(`End ${name}’s stream?`, 'It stops for every viewer now, and their Anvil Reel is told to stop sending. They can go live again unless you suspend them.', 'End stream');
            if (r) void act({ action: 'end', streamId, reason: r });
          }}
          data-testid="staff-live-end"
        >
          End
        </button>
        {!suspended && (
          <button type="button" className={DANGER} disabled={busy} onClick={() => setSuspend((v) => !v)} aria-expanded={suspend}>
            Suspend
          </button>
        )}
      </div>
      {suspend && <SuspendForm name={name} busy={busy} onCancel={() => setSuspend(false)} onSend={async (period, r) => (await act({ action: 'suspend', userId, period, reason: r })) && setSuspend(false)} />}
      {err && <span className="text-xs text-accent-red">{err}</span>}
    </div>
  );
}

/** An open report's card: dismiss (support too), or act on it (staff): end, suspend, resolve. */
export function LiveReportActions({
  reportId,
  streamId,
  streamerId,
  lineUserId,
  name,
  canAct,
}: {
  reportId: number;
  streamId: number | null;
  streamerId: number;
  lineUserId: number | null;
  name: string;
  canAct: boolean;
}) {
  const { busy, err, act } = useStaffAct();
  const reason = useReason();
  const [suspend, setSuspend] = useState<number | null>(null);
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        {canAct && streamId != null && (
          <button
            type="button"
            className={DANGER}
            disabled={busy}
            onClick={async () => {
              const r = await reason(`End ${name}’s stream?`, 'It stops for every viewer now and the report is closed as ended.', 'End stream');
              if (r) void act({ action: 'end', streamId, reason: r, reportId });
            }}
          >
            End stream
          </button>
        )}
        {canAct && (
          <button type="button" className={DANGER} disabled={busy} onClick={() => setSuspend(suspend === streamerId ? null : streamerId)}>
            Suspend streamer
          </button>
        )}
        {canAct && lineUserId != null && lineUserId !== streamerId && (
          <button type="button" className={DANGER} disabled={busy} onClick={() => setSuspend(suspend === lineUserId ? null : lineUserId)}>
            Suspend the chatter from live
          </button>
        )}
        {canAct && (
          <button
            type="button"
            className={BUTTON}
            disabled={busy}
            onClick={async () => {
              const r = await reason('Mark this report handled?', 'Say what you did, for the operator log.', 'Resolve');
              if (r) void act({ action: 'resolve', reportId, reason: r });
            }}
          >
            Resolve
          </button>
        )}
        <button type="button" className={BUTTON} disabled={busy} onClick={() => void act({ action: 'dismiss', reportId })} data-testid="staff-live-dismiss">
          Dismiss
        </button>
        {err && <span className="text-xs text-accent-red">{err}</span>}
      </div>
      {suspend != null && (
        <div className="mt-2 max-w-md">
          <SuspendForm
            name={suspend === streamerId ? name : 'this chatter'}
            busy={busy}
            onCancel={() => setSuspend(null)}
            onSend={async (period, r) => (await act({ action: 'suspend', userId: suspend, period, reason: r, reportId })) && setSuspend(null)}
          />
        </div>
      )}
    </div>
  );
}

export function LiftSuspension({ userId, name }: { userId: number; name: string }) {
  const { busy, err, act } = useStaffAct();
  const { confirm } = useDialog();
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className={BUTTON}
        disabled={busy}
        onClick={async () => {
          if (await confirm({ title: `Let ${name} go live again?`, body: 'The suspension ends now.', confirmLabel: 'Lift' })) void act({ action: 'unsuspend', userId });
        }}
      >
        Lift
      </button>
      {err && <span className="text-xs text-accent-red">{err}</span>}
    </span>
  );
}

function SuspendForm({ name, busy, onCancel, onSend }: { name: string; busy: boolean; onCancel: () => void; onSend: (p: SuspendPeriod, reason: string) => void }) {
  const [period, setPeriod] = useState<SuspendPeriod>('7d');
  const [reason, setReason] = useState('');
  const ok = reason.trim().length >= STAFF_REASON_MIN;
  return (
    <div className="w-full min-w-[18rem] rounded-lg border border-accent-red/30 bg-black/25 p-3 text-left" data-testid="staff-live-suspend">
      <p className="mb-2 text-xs text-foreground/90">Suspend live for {name}</p>
      <Segmented ariaLabel="How long" value={period} options={SUSPEND_PERIODS.map((p) => ({ value: p, label: SUSPEND_LABELS[p] }))} onPick={(v) => setPeriod(v as SuspendPeriod)} disabled={busy} />
      <Textarea value={reason} onChange={(e) => setReason(e.target.value.slice(0, STAFF_REASON_MAX))} rows={2} className="mt-2" placeholder="Reason, for the operator log" aria-label="Reason" />
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" className={BUTTON} onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className={DANGER} onClick={() => onSend(period, reason.trim())} disabled={busy || !ok}>
          Suspend
        </button>
      </div>
    </div>
  );
}
