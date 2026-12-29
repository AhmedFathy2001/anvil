'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { useDialog } from '@/components/Confirm';
import { BTN, BTN_RED, CARD, send } from '../../_components/ui';

/** The proof that this is the in-game clan it says it is: verify by hand, or withdraw it. */
export function InGameName({ clanId, name, verified, canWrite }: { clanId: number; name: string | null; verified: boolean; canWrite: boolean }) {
  const router = useRouter();
  const { ask, notify } = useDialog();
  const [busy, setBusy] = useState(false);

  async function post(body: unknown, done: string) {
    setBusy(true);
    const res = await send(`/api/staff/clans/${clanId}/verify`, 'POST', body);
    setBusy(false);
    if (!res.ok) return notify(res.error, 'error');
    notify(done);
    router.refresh();
  }

  async function verify() {
    const inGameName = await ask({
      title: 'Verify this clan by hand',
      body: 'This says somebody has proved it belongs to that in-game clan. Type the clan’s name exactly as it is in game, capitals and spaces included: roster sync compares against it, and only one verified clan can hold a name.',
      label: 'In-game clan name',
      initial: name ?? '',
      required: true,
      confirmLabel: 'Verify',
      tone: 'gold',
    });
    if (inGameName) await post({ inGameName }, 'Verified.');
  }

  async function withdraw() {
    const reason = await ask({
      title: 'Withdraw the verified badge?',
      body: 'Roster sync stops, it leaves cross-clan leaderboards, and every member its roster synced becomes a guest so the real clan can seat them.',
      label: 'Reason, seen by the clan',
      multiline: true,
      required: true,
      confirmLabel: 'Withdraw badge',
      tone: 'danger',
    });
    if (reason) await post({ verified: false, reason }, 'Badge withdrawn.');
  }

  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">In-game name</h2>
      <p className="mt-2 font-medium">{name ?? 'None given'}</p>
      <p className={`text-sm ${verified ? 'text-emerald-400' : 'text-amber-400'}`}>{verified ? 'Verified' : 'Not verified, so it cannot sync a roster'}</p>
      {canWrite && (
        <button type="button" disabled={busy} onClick={() => void (verified ? withdraw() : verify())} className={`${verified ? BTN_RED : BTN} mt-3`}>
          {verified ? 'Withdraw badge' : 'Verify by hand'}
        </button>
      )}
    </section>
  );
}

// What each one does TODAY (lib/clanListing, lib/pluginClans, lib/pluginBoards). Neither closes the clan's
// own pages on the site, so neither says so.
const STATUS: Record<string, { now: string; to: string; body: string }> = {
  active: { now: 'Open as normal.', to: 'Make active', body: 'It is back on public lists and in the plugin.' },
  suspended: { now: 'Suspended: off public lists, and off in the plugin with its boards. Its pages on the site still open.', to: 'Suspend', body: 'It leaves public lists, and it and its boards are switched off in the plugin. Its pages on the site still open, and nothing is deleted.' },
  archived: { now: 'Archived: off public lists and the plugin’s clan list. Its pages on the site still open.', to: 'Archive', body: 'It leaves public lists and the plugin’s clan list. Its pages on the site still open, and nothing is deleted.' },
};

/** Active, suspended or archived. */
export function ClanStatus({ clanId, clanName, status }: { clanId: number; clanName: string; status: string }) {
  const router = useRouter();
  const { ask, notify } = useDialog();
  const [busy, setBusy] = useState(false);

  async function change(to: string) {
    const reason = await ask({
      title: to === 'active' ? `Make ${clanName} active again?` : `${STATUS[to].to} ${clanName}?`,
      body: STATUS[to].body,
      label: 'Reason, seen by the clan',
      multiline: true,
      required: true,
      confirmLabel: STATUS[to].to,
      tone: to === 'active' ? 'gold' : 'danger',
    });
    if (!reason) return;
    setBusy(true);
    const res = await send(`/api/staff/clans/${clanId}`, 'PATCH', { status: to, reason });
    setBusy(false);
    if (!res.ok) return notify(res.error, 'error');
    notify(`${clanName} is now ${to}.`);
    router.refresh();
  }

  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">Status</h2>
      <p className={`mt-2 text-sm ${status === 'active' ? '' : 'text-amber-400'}`}>{STATUS[status]?.now ?? status}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {Object.keys(STATUS)
          .filter((s) => s !== status)
          .map((s) => (
            <button key={s} type="button" disabled={busy} onClick={() => void change(s)} className={s === 'active' ? BTN : BTN_RED}>
              {STATUS[s].to}
            </button>
          ))}
      </div>
    </section>
  );
}
