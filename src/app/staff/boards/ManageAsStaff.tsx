'use client';

import { useState } from 'react';

import ClanLink from '@/components/ClanLink';
import DialogFrame from '@/components/DialogFrame';
import Input from '@/components/Input';
import Select from '@/components/Select';
import { clanPathOf } from '@/lib/clanScopedPaths';

export interface ManageTarget {
  id: number;
  name: string;
  slug: string;
  kind: string;
  /** This staff member can already open its admin (lib/staffStepIn). */
  open: boolean;
}

const HOURS = [1, 2, 4, 8, 24];
const REASON_MIN = 8;
const OWN_WORDS = 'other';

/**
 * Open a clan's own admin to run something for it. Staff hold no standing rights in a clan, so the
 * first time this takes the temporary admin grant (lib/actAs): it ends by itself, and the clan's log
 * shows who and why. With one clan it is that clan's button; with several it asks which.
 */
export default function ManageAsStaff({ clans, path, label, title, reasons, gold = false }: { clans: ManageTarget[]; path: string; label: string; title: string; reasons: string[]; gold?: boolean }) {
  const only = clans.length === 1 ? clans[0] : null;
  const [asking, setAsking] = useState(false);
  const [clanId, setClanId] = useState(only ? String(only.id) : '');
  const [picked, setPicked] = useState(reasons[0]);
  const [typed, setTyped] = useState('');
  const [hours, setHours] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clan = clans.find((c) => String(c.id) === clanId) ?? null;
  const reason = picked === OWN_WORDS ? typed.trim() : picked;
  const cls = gold
    ? 'inline-flex min-h-10 items-center rounded-lg bg-gold px-3.5 text-sm font-semibold text-brown-dark hover:bg-gold-light'
    : 'inline-flex min-h-8 items-center whitespace-nowrap rounded-md border border-card-border px-2.5 text-[12.5px] text-text-muted hover:border-gold/50 hover:text-gold';

  if (only?.open) {
    return (
      <ClanLink href={clanPathOf(only, path)} className={cls}>
        {label}
      </ClanLink>
    );
  }

  async function go() {
    if (!clan) return;
    setBusy(true);
    setError(null);
    if (!clan.open) {
      const res = await fetch('/api/staff/act-as', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clanId: clan.id, reason, hours }) }).catch(() => null);
      if (!res?.ok) {
        const data = (await res?.json().catch(() => null)) as { error?: string } | null;
        setBusy(false);
        return setError(data?.error ?? 'That didn’t work. Try again.');
      }
    }
    // A full load: the clan's side panel and rights are worked out fresh.
    window.location.assign(clanPathOf(clan, path));
  }

  return (
    <>
      <button type="button" onClick={() => setAsking(true)} className={cls}>
        {label}
      </button>
      {asking && (
        <DialogFrame
          dirty={typed.trim() !== ''}
          onClose={() => setAsking(false)}
          ariaLabel={title}
          overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          panelClassName="w-full max-w-lg rounded-2xl border border-card-border bg-card-bg p-5 text-left"
        >
          {(close) => (
            <>
              <h2 className="text-lg font-bold">{title}</h2>
              {!only && (
                <div className="mt-4 text-sm text-text-muted">
                  Clan or creator space
                  <Select value={clanId} onChange={setClanId} options={clans.map((c) => ({ value: String(c.id), label: c.name }))} placeholder="Pick one" ariaLabel="Clan or creator space" searchable className="mt-1" />
                </div>
              )}
              {clan?.open ? (
                <p className="mt-4 text-sm text-text-muted">You can already open {clan.name}’s admin.</p>
              ) : (
                <>
                  <p className="mt-3 text-sm text-text-muted">You get admin in {clan?.name ?? 'the clan'} for a while, then it ends by itself. The clan can see that you were in, and why.</p>
                  <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_9rem]">
                    <div className="text-sm text-text-muted">
                      Why
                      <Select value={picked} onChange={setPicked} options={[...reasons.map((r) => ({ value: r, label: r })), { value: OWN_WORDS, label: 'Something else' }]} ariaLabel="Why" className="mt-1" />
                    </div>
                    <div className="text-sm text-text-muted">
                      For how long
                      <Select value={String(hours)} onChange={(v) => setHours(Number(v))} options={HOURS.map((h) => ({ value: String(h), label: `${h} ${h === 1 ? 'hour' : 'hours'}` }))} ariaLabel="For how long" className="mt-1" />
                    </div>
                  </div>
                  {picked === OWN_WORDS && (
                    <label className="mt-4 block text-sm text-text-muted">
                      The reason, as the clan will read it (at least {REASON_MIN} letters)
                      <Input value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={300} className="mt-1" />
                    </label>
                  )}
                </>
              )}
              {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" onClick={close} className="inline-flex min-h-10 items-center rounded-lg border border-card-border px-3.5 text-sm hover:border-gold/50">
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy || !clan || (!clan.open && reason.length < REASON_MIN)}
                  onClick={() => void go()}
                  className="inline-flex min-h-10 items-center rounded-lg bg-gold px-3.5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50"
                >
                  {busy ? 'Opening…' : 'Open its admin'}
                </button>
              </div>
            </>
          )}
        </DialogFrame>
      )}
    </>
  );
}
