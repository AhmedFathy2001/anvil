'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { useDialog } from '@/components/Confirm';
import Input from '@/components/Input';
import { BTN, BTN_GOLD, CARD, send } from '../../_components/ui';

/** The plan on record and the member cap. The cap follows the plan unless one is typed. */
export function PlanForm({ clanId, clanName, plan, cap, plans, renewing }: { clanId: number; clanName: string; plan: string; cap: number | null; plans: { id: string; name: string; cap: number | null }[]; renewing: string | null }) {
  const router = useRouter();
  const { confirm, notify } = useDialog();
  const [next, setNext] = useState(plan);
  const [draft, setDraft] = useState(cap == null ? '' : String(cap));
  const [busy, setBusy] = useState(false);
  const was = cap == null ? '' : String(cap);
  const badCap = draft !== '' && !(Number(draft) > 0);
  const changed = next !== plan || draft !== was;

  function pick(id: string) {
    setNext(id);
    // Back to the plan on record keeps the cap it has; any other plan brings its own.
    const own = id === plan ? cap : (plans.find((p) => p.id === id)?.cap ?? null);
    setDraft(own == null ? '' : String(own));
  }

  async function save() {
    const name = plans.find((p) => p.id === next)?.name ?? next;
    if (next !== plan) {
      const ok = await confirm({
        title: `Put ${clanName} on ${name}?`,
        body: `Changes what the clan can do now. It does not start, change or stop any payment.${renewing ? ` Its Gumroad membership (${renewing}) keeps renewing until it is cancelled there.` : ''}`,
        confirmLabel: `Change to ${name}`,
        tone: 'gold',
      });
      if (!ok) return;
    }
    setBusy(true);
    const res = await send(`/api/staff/clans/${clanId}`, 'PATCH', { ...(next !== plan ? { plan: next } : {}), memberCap: draft === '' ? null : Number(draft) });
    setBusy(false);
    if (!res.ok) return notify(res.error, 'error');
    notify('Plan saved.');
    router.refresh();
  }

  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">Plan</h2>
      <p className="mt-0.5 text-sm text-text-muted">What the clan is on record as paying for. The member cap follows the plan unless you type one.</p>
      <div role="group" aria-label="Plan" className="mt-3 flex flex-wrap gap-2">
        {plans.map((p) => (
          <button key={p.id} type="button" aria-pressed={next === p.id} onClick={() => pick(p.id)} className={`${BTN} ${next === p.id ? '!border-gold !text-gold-light' : ''}`}>
            {p.name}
          </button>
        ))}
      </div>
      <label className="mt-4 block text-sm text-text-muted">
        Member cap, empty for none
        <Input value={draft} onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="No cap" className="mt-1 block w-36" />
      </label>
      <button type="button" disabled={busy || !changed || badCap} onClick={() => void save()} className={`${BTN_GOLD} mt-4`}>
        {busy ? 'Saving…' : 'Save plan'}
      </button>
    </section>
  );
}

/** Move the running trial's end, in one press. */
export function ExtendTrial({ clanId }: { clanId: number }) {
  const router = useRouter();
  const { notify } = useDialog();
  const [busy, setBusy] = useState(false);
  async function extend(days: number) {
    setBusy(true);
    const res = await send('/api/staff/money/trials/extend', 'POST', { clanId, days });
    setBusy(false);
    if (!res.ok) return notify(res.error, 'error');
    notify(`Trial extended to ${String(res.data.endsAt).slice(0, 10)}.`);
    router.refresh();
  }
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {[14, 30].map((d) => (
        <button key={d} type="button" disabled={busy} onClick={() => void extend(d)} className={BTN}>
          Extend {d} days
        </button>
      ))}
    </div>
  );
}
