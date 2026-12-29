'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import { useDialog } from '@/components/Confirm';
import { agoLabel, daysSince } from '@/lib/rosterActivity';
import type { StaffClanPerson } from '@/lib/staffRoster';
import { BTN, BTN_RED, CARD, send } from '../../_components/ui';
import ChangeOwner, { type OwnerCandidate } from './ChangeOwner';

const ROLES = ['admin', 'treasurer', 'moderator', 'member'] as const;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const seen = (at: number | null, now: number) => {
  const d = daysSince(at, now);
  return d == null ? 'Not known' : cap(agoLabel(d));
};

/** The people of one clan, and what staff can do about the one picked. */
export default function ClanPeople({
  clan,
  people,
  now,
  canWrite,
  owner,
  candidates,
}: {
  clan: { id: number; name: string; creator: boolean };
  people: StaffClanPerson[];
  now: number;
  canWrite: boolean;
  owner: string | null;
  candidates: OwnerCandidate[];
}) {
  const router = useRouter();
  const { ask, notify } = useDialog();
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const sel = people.find((p) => p.key === picked) ?? people[0] ?? null;

  function pick(key: string) {
    setPicked(key);
    // On a phone the panel is under the list, out of sight.
    if (window.matchMedia('(max-width: 1023px)').matches) requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'start' }));
  }

  async function run(url: string, method: string, body: unknown, done: string) {
    setBusy(true);
    const res = await send(url, method, body);
    setBusy(false);
    if (!res.ok) return notify(res.error, 'error');
    notify(res.data.ownerTold ? `${done} The owner has been told.` : done);
    router.refresh();
  }

  async function setRole(p: StaffClanPerson, role: (typeof ROLES)[number]) {
    const reason = await ask({
      title: role === 'member' ? `Take away ${p.name}’s role?` : `Make ${p.name} ${role === 'admin' ? 'an admin' : `a ${role}`}?`,
      body: `${role === 'member' ? 'They stay in the clan with no staff access at all, including building boards.' : role === 'admin' ? 'They can change anything in this clan except its owner.' : `They get what a ${role} can do in this clan.`} ${owner ? 'The owner is told, with your reason.' : 'This clan has no owner to tell, but its history shows it.'}`,
      label: 'Reason, seen by the clan',
      required: true,
      multiline: true,
      confirmLabel: role === 'member' ? 'Take it away' : `Make ${role}`,
      tone: role === 'member' ? 'danger' : 'gold',
    });
    if (reason) await run(`/api/staff/clans/${clan.id}/role`, 'PUT', { userId: p.userId, role, reason }, `${p.name} is now ${role === 'admin' ? 'an admin' : role === 'member' ? 'an ordinary member' : `a ${role}`}.`);
  }

  async function ban(p: StaffClanPerson, banned: boolean) {
    const reason = await ask({
      title: banned ? `Ban ${p.name} from ${clan.name}?` : `Lift ${p.name}’s ban from ${clan.name}?`,
      body: banned
        ? 'Every character of theirs leaves the roster and they lose any role here. Only this clan: to bar them from all of Anvil, use their own page.'
        : 'They can join again. Their old seat and role do not come back by themselves.',
      label: 'Reason, seen by the clan',
      required: true,
      multiline: true,
      confirmLabel: banned ? 'Ban from this clan' : 'Lift ban',
      tone: banned ? 'danger' : 'gold',
    });
    if (reason) await run(`/api/staff/clans/${clan.id}/ban`, 'POST', { playerId: p.playerId, banned, reason }, banned ? `${p.name} is banned from ${clan.name}.` : `${p.name}’s ban is lifted.`);
  }

  if (!sel) return <p className="rounded-xl border border-dashed border-card-border px-5 py-10 text-center text-sm text-text-muted">Nobody matches.</p>;

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="overflow-x-auto overflow-y-hidden rounded-xl border border-card-border bg-card-bg">
        <table className="stack-phone w-full text-left text-sm">
          <thead className="border-b border-card-border text-xs text-text-muted">
            <tr>
              <th scope="col" className="px-3 py-2.5 font-medium">Person</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Characters</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Role</th>
              <th scope="col" className="px-3 py-2.5 font-medium">Last played</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-card-border">
            {people.map((p) => {
              const flags = [p.platformBanned && 'Banned from Anvil', p.clanBanned && 'Banned here'].filter(Boolean).join(', ');
              const names = p.characters.map((c) => c.rsn);
              return (
                <tr key={p.key} className={p.key === sel.key ? 'bg-gold/[0.07]' : p.left ? 'opacity-60' : undefined}>
                  <td className="px-3 py-1">
                    <button type="button" aria-pressed={p.key === sel.key} onClick={() => pick(p.key)} className="min-h-10 text-left font-semibold text-gold hover:underline">
                      {p.name}
                    </button>
                    {flags && <span className="block pb-1 text-xs text-red-300">{flags}</span>}
                  </td>
                  <td data-label="Characters" className="px-3 py-2">
                    {names.slice(0, 3).join(', ') || <span className="text-text-muted">None on the roster</span>}
                    {names.length > 3 && <span className="text-text-muted"> and {names.length - 3} more</span>}
                  </td>
                  <td data-label="Role" className="px-3 py-2">{p.left ? 'Left' : p.role !== 'member' ? cap(p.role) : p.characters.some((c) => !c.left && c.kind === 'member') ? 'Member' : 'Guest'}</td>
                  <td data-label="Last played" className="whitespace-nowrap px-3 py-2 text-text-muted">{seen(p.lastPlayed, now)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <aside ref={panel} aria-label={sel.name} className={`${CARD} scroll-mt-20 lg:sticky lg:top-4`}>
        <h2 className="break-words text-xl font-semibold">{sel.name}</h2>
        {sel.clanBanned && <p className="mt-1 text-sm text-red-300">Banned from this clan{sel.banReason ? `: ${sel.banReason}` : '.'}</p>}
        {sel.platformBanned && <p className="mt-1 text-sm text-red-300">Banned from all of Anvil.</p>}
        <ul className="mt-3 divide-y divide-card-border border-y border-card-border text-sm">
          {sel.characters.map((c) => (
            <li key={c.accountId} className={`py-2 ${c.left ? 'opacity-60' : ''}`}>
              <span className="font-medium">{c.rsn}</span>
              <span className="block text-xs text-text-muted">
                {[c.left ? 'Left' : c.kind === 'member' ? 'Member' : 'Guest', c.rank, c.joinedMs ? `joined ${new Date(c.joinedMs).toISOString().slice(0, 10)}` : null, `played ${seen(c.lastPlayed, now).toLowerCase()}`].filter(Boolean).join(', ')}
              </span>
            </li>
          ))}
          <li className="flex justify-between gap-3 py-2 text-xs text-text-muted">
            <span>Last on the plugin</span>
            <span>
              {seen(sel.lastPlugin, now)}
              {sel.pluginVersion ? `, v${sel.pluginVersion}` : ''}
            </span>
          </li>
        </ul>

        {canWrite && sel.role === 'owner' && <p className="mt-4 text-sm text-text-muted">They own this clan. Change the owner before changing their role.</p>}
        {canWrite && sel.role !== 'owner' && !sel.left && (
          <>
            <h3 className="mt-4 text-sm font-semibold">Role in this clan</h3>
            {sel.userId == null ? (
              <p className="mt-1 text-sm text-text-muted">They have never signed in to Anvil, so there is no login to give a role to.</p>
            ) : (
              <div role="group" aria-label="Role in this clan" className="mt-2 grid grid-cols-2 gap-2">
                {ROLES.map((r) => (
                  <button key={r} type="button" aria-pressed={sel.role === r} disabled={busy || sel.role === r} onClick={() => void setRole(sel, r)} className={`${BTN} ${sel.role === r ? '!border-gold !text-gold-light !opacity-100' : ''}`}>
                    {cap(r)}
                  </button>
                ))}
              </div>
            )}
            {sel.role === 'editor' && <p className="mt-2 text-xs text-text-muted">Now: builds only the boards they were given. Picking a role replaces that.</p>}
          </>
        )}
        <div className="mt-4 flex flex-col gap-2">
          {canWrite && sel.role === 'admin' && owner && sel.userId != null && (
            <ChangeOwner clanId={clan.id} clanName={clan.name} owner={owner} candidates={candidates} preselect={sel.userId} label="Make owner" />
          )}
          {sel.playerId != null && (
            <ClanLink href={`/staff/people/${sel.playerId}`} className={BTN}>
              Open their full page
            </ClanLink>
          )}
          {canWrite && !clan.creator && sel.playerId != null && sel.role !== 'owner' && (
            <button type="button" disabled={busy} onClick={() => void ban(sel, !sel.clanBanned)} className={sel.clanBanned ? BTN : BTN_RED}>
              {sel.clanBanned ? 'Lift the ban' : 'Ban from this clan'}
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
