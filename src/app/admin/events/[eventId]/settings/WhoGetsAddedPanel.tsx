'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import { useDialog } from '@/components/Confirm';

import Checkbox from '@/components/Checkbox';
import { clanFetch } from '@/lib/clanFetch';
import SettingsCard from './SettingsCard';

/**
 * How players reach this board, in one place: the public sign-up form (events.signups_enabled) and
 * "keep adding members as they get the plugin" (events.auto_enroll, lib/enroll autoEnrollTick). Both
 * lived only on their own tabs (Sign-ups; the Teams page's Add-them-all card, shown on some steps).
 */
export default function WhoGetsAddedPanel({
  eventId,
  initialSignups,
  initialStraightIn = false,
  waitingIds = [],
  placement,
  started,
}: {
  eventId: number;
  initialSignups: boolean;
  /** "Straight in" (events.signups_auto_approve): no staff OK. */
  initialStraightIn?: boolean;
  /** Sign-ups waiting for an OK now, offered a let-in when the OK is switched off. */
  waitingIds?: number[];
  /** Where kept-adding puts people: a team each on a board of individuals, else the draft pool. */
  placement: 'individual' | 'draft_pool';
  started: boolean;
}) {
  const router = useRouter();
  const { confirm } = useDialog();
  const [signups, setSignups] = useState(initialSignups);
  const [straightIn, setStraightIn] = useState(initialStraightIn);
  const [keep, setKeep] = useState<boolean | null>(null);
  const [late, setLate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void clanFetch(`/api/admin/events/${eventId}/auto-enroll`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        setKeep(!!d?.keep);
        setLate(!!d?.late);
      })
      .catch(() => setKeep(false));
  }, [eventId]);

  async function call(url: string, method: string, body: unknown): Promise<boolean> {
    setBusy(true);
    setMsg(null);
    const res = await clanFetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    setFailed(!res?.ok);
    if (!res?.ok) setMsg(data.error || 'Couldn’t save.');
    else {
      setMsg('Saved.');
      router.refresh();
    }
    return !!res?.ok;
  }

  return (
    <SettingsCard
      id="who-gets-added"
      title="Getting in"
      description="How players reach this board. Everyone added counts as signed up, so fees, prizes and placements work the same."
    >
      <div className="space-y-4">
        <Checkbox
          checked={signups}
          disabled={busy}
          onChange={async (on) => {
            if (await call(`/api/events/${eventId}`, 'PATCH', { signupsEnabled: on })) setSignups(on);
          }}
          label="Players sign up with a form"
          description="Off: no sign-up form. You add players yourself, or let Anvil keep adding them (below)."
        />
        <div id="straight-in" className="scroll-mt-28 pl-7">
          <Checkbox
            checked={signups && !straightIn}
            disabled={busy || !signups}
            onChange={async (ok) => {
              if (!(await call(`/api/events/${eventId}`, 'PATCH', { signupsAutoApprove: !ok }))) return;
              setStraightIn(!ok);
              if (ok || waitingIds.length === 0) return;
              const n = waitingIds.length;
              const yes = await confirm({
                title: `Let in the ${n === 1 ? 'one person' : `${n} people`} waiting too?`,
                body: 'New sign-ups are in straight away from now on. These signed up before, and are still waiting for an OK.',
                confirmLabel: n === 1 ? 'Let them in' : `Let all ${n} in`,
                cancelLabel: 'Leave them waiting',
              });
              if (!yes) return;
              setBusy(true);
              for (const sid of waitingIds) {
                await clanFetch(`/api/admin/events/${eventId}/signups/${sid}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'approve' }),
                }).catch(() => null);
              }
              setBusy(false);
              setMsg(n === 1 ? 'Let in.' : `All ${n} let in.`);
              router.refresh();
            }}
            label="Staff OK each sign-up"
            description={
              !signups
                ? 'Only with a sign-up form: people staff add are in already.'
                : straightIn
                  ? 'Off: anyone who signs up is in straight away and placed on a team as the board places them.'
                  : 'Each sign-up waits on Players & teams until staff let them in. Invite links skip this.'
            }
          />
        </div>
        <Checkbox
          checked={!!keep}
          disabled={busy || keep === null || (started && !late && !keep)}
          onChange={async (on) => {
            if (await call(`/api/admin/events/${eventId}/auto-enroll`, 'POST', on ? { placement, keep: true } : { keep: false })) setKeep(on);
          }}
          label="Keep adding clan members as they get the plugin"
          description={`Turning it on adds everyone eligible now. Until the event starts, anyone in the clan who installs the plugin or links their character (including people who join the clan later) is added too, ${placement === 'individual' ? 'each on their own team' : 'into the draft pool'}. Members only, never guests, and within the characters-per-person limit.`}
        />
        <Checkbox
          checked={late}
          disabled={busy || keep === null}
          onChange={async (on) => {
            if (await call(`/api/admin/events/${eventId}/auto-enroll`, 'POST', { late: on })) setLate(on);
          }}
          label="Also after the event starts"
          description="Keep adding them while the event runs, until it ends. A late joiner starts from their stats at the moment they are added. Off: adding stops at the start."
        />
        {msg && <p className={`text-[12px] ${!failed ? 'text-accent-green-light' : 'text-red-400'}`}>{msg}</p>}
      </div>
    </SettingsCard>
  );
}
