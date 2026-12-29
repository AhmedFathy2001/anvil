'use client';

import { useState } from 'react';

import ClanLink from '@/components/ClanLink';
import { CheckboxBox } from '@/components/Checkbox';
import DialogFrame from '@/components/DialogFrame';
import Select from '@/components/Select';
import Textarea from '@/components/Textarea';
import type { PersonHit } from '@/lib/platformView';
import { BTN, BTN_GOLD, BTN_RED } from '../../_components/ui';
import PersonPicker, { personName } from '../PersonPicker';
import { usePersonActions } from '../usePersonActions';

export function BanButton({ playerId, name, banned }: { playerId: number; name: string; banned: boolean }) {
  const { busy, ban } = usePersonActions();
  return (
    <button type="button" disabled={busy} onClick={() => void ban({ playerId, name }, !banned)} className={banned ? BTN : BTN_RED}>
      {banned ? 'Lift ban' : 'Ban from Anvil'}
    </button>
  );
}

/** Rename, move or detach one character (api/staff/characters). `claimed` = somebody holds it. */
export function CharacterActions({ id, rsn, ownerName, ownerId, claimed }: { id: number; rsn: string; ownerName: string; ownerId: number; claimed: boolean }) {
  const { busy, run, ask } = usePersonActions();
  const [moving, setMoving] = useState(false);
  const url = `/api/staff/characters/${id}`;

  async function rename() {
    const toRsn = await ask({
      title: `Rename ${rsn}?`,
      body: 'For a name that changed in game. Its clans, events and scores stay with it, and a copy a roster sync made under the new name is folded in.',
      label: 'New name, as it is in game',
      initial: rsn,
      required: true,
      confirmLabel: 'Rename',
    });
    if (toRsn && toRsn.trim() !== rsn) await run(url, 'POST', { action: 'rename', toRsn: toRsn.trim() }, `${rsn} is now ${toRsn.trim()}.`);
  }

  async function detach() {
    const note = await ask({
      title: `Take ${rsn} off ${ownerName}?`,
      body: 'It stays on Anvil and in its clans, held by nobody, until someone proves it is theirs.',
      label: 'Reason, kept in the operator log',
      required: true,
      multiline: true,
      confirmLabel: 'Detach',
      tone: 'danger',
    });
    if (note) await run(url, 'POST', { action: 'detach', note }, `${rsn} is detached.`);
  }

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <button type="button" disabled={busy} onClick={() => void rename()} className={BTN}>
        Rename
      </button>
      <button type="button" disabled={busy} onClick={() => setMoving(true)} className={BTN}>
        Move to someone else
      </button>
      {claimed && (
        <button type="button" disabled={busy} onClick={() => void detach()} className={BTN}>
          Detach
        </button>
      )}
      {moving && <MoveDialog rsn={rsn} ownerId={ownerId} busy={busy} onClose={() => setMoving(false)} onMove={async (to, note) => (await run(url, 'POST', { action: 'reassign', toPlayerId: to.playerId, note }, `${rsn} now belongs to ${personName(to)}.`)) && setMoving(false)} />}
    </div>
  );
}

function MoveDialog({ rsn, ownerId, busy, onClose, onMove }: { rsn: string; ownerId: number; busy: boolean; onClose: () => void; onMove: (to: PersonHit, note: string) => void }) {
  const [to, setTo] = useState<PersonHit | null>(null);
  const [note, setNote] = useState('');
  return (
    <DialogFrame dirty={note.trim() !== ''} onClose={onClose} ariaLabel={`Move ${rsn} to someone else`} overlayClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" panelClassName="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-card-border bg-card-bg p-5">
      {(close) => (
        <>
          <h2 className="mb-3 text-lg font-bold">Move {rsn} to someone else</h2>
          <PersonPicker key={to?.playerId ?? 'none'} title="New owner" help="The character and its history go to the person you pick." selected={to} onSelect={setTo} excludeId={ownerId} />
          <label className="mt-4 block text-sm text-text-muted">
            Reason, kept in the operator log
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} className="mt-1 w-full" />
          </label>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button type="button" onClick={close} className={BTN}>
              Cancel
            </button>
            <button type="button" disabled={busy || !to || !note.trim()} onClick={() => to && onMove(to, note)} className={BTN_GOLD}>
              {to ? `Move to ${personName(to)}` : 'Pick someone'}
            </button>
          </div>
        </>
      )}
    </DialogFrame>
  );
}

const ROLES = ['admin', 'treasurer', 'moderator', 'member'] as const;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Their role in one clan, changed with a reason its owner is told (lib/staffClanPeople). */
export function ClanRole({ clanId, clanName, userId, role, name }: { clanId: number; clanName: string; userId: number; role: string; name: string }) {
  const { busy, run, ask } = usePersonActions();
  if (role === 'owner') {
    return (
      <p className="mt-2 text-sm text-text-muted">
        Owner.{' '}
        <ClanLink href={`/staff/clans/${clanId}`} className="text-gold hover:underline">
          Change the owner on the clan’s page
        </ClanLink>
      </p>
    );
  }
  async function set(next: (typeof ROLES)[number]) {
    const reason = await ask({
      title: next === 'member' ? `Take away ${name}’s role in ${clanName}?` : `Make ${name} ${next === 'admin' ? 'an admin' : `a ${next}`} of ${clanName}?`,
      body: `${next === 'member' ? 'They stay in the clan with no staff access at all, including building boards.' : next === 'admin' ? 'They can change anything in this clan except its owner.' : `They get what a ${next} can do in this clan.`} The clan’s owner, if it has one, is told with your reason.`,
      label: 'Reason, seen by the clan',
      required: true,
      multiline: true,
      confirmLabel: next === 'member' ? 'Take it away' : `Make ${next}`,
      tone: next === 'member' ? 'danger' : 'gold',
    });
    if (reason) await run(`/api/staff/clans/${clanId}/role`, 'PUT', { userId, role: next, reason }, (d) => `Role changed in ${clanName}.${d.ownerTold ? ' The owner has been told.' : ''}`);
  }
  return (
    <>
      <div role="group" aria-label={`Role in ${clanName}`} className="mt-2 flex flex-wrap gap-2">
        {ROLES.map((r) => (
          <button key={r} type="button" aria-pressed={role === r} disabled={busy || role === r} onClick={() => void set(r)} className={`${BTN} ${role === r ? '!border-gold !text-gold-light !opacity-100' : ''}`}>
            {cap(r)}
          </button>
        ))}
      </div>
      {role === 'editor' && <p className="mt-2 text-xs text-text-muted">Now: builds only the boards they were given. Picking a role replaces that.</p>}
    </>
  );
}

export function CheckNameButton({ playerId }: { playerId: number }) {
  const { busy, run } = usePersonActions();
  return (
    <button type="button" disabled={busy} onClick={() => void run(`/api/staff/people/${playerId}/discord-name`, 'POST', {}, (d) => (d.renamed ? `Discord says ${String(d.name)}. Updated.` : `Still ${String(d.name)} on Discord.`))} className={BTN}>
      {busy ? 'Checking…' : 'Check now'}
    </button>
  );
}

export function SignOutButton({ playerId, name }: { playerId: number; name: string }) {
  const { busy, run, ask } = usePersonActions();
  async function go() {
    const reason = await ask({
      title: `Sign ${name} out everywhere?`,
      body: 'They have to sign in to the website again on every device. Their plugin stays connected.',
      label: 'Reason, kept in the operator log',
      required: true,
      multiline: true,
      confirmLabel: 'Sign out',
      tone: 'danger',
    });
    if (reason) await run(`/api/staff/people/${playerId}/sign-out`, 'POST', { reason }, `${name} is signed out everywhere.`);
  }
  return (
    <button type="button" disabled={busy} onClick={() => void go()} className={BTN}>
      Sign out everywhere
    </button>
  );
}

/** What they may do on Anvil itself. Root only; nobody changes their own role. */
export function PlatformAccess({ playerId, name, role, guideEditor, self }: { playerId: number; name: string; role: string; guideEditor: boolean; self: boolean }) {
  const { busy, run, confirm } = usePersonActions();
  async function setRole(next: string) {
    const ok = await confirm({
      title: `Change ${name}’s Anvil role from ${role} to ${next}?`,
      body: `${next === 'root' ? 'Root can do everything, money and roles included.' : next === 'staff' ? 'Staff can change any clan and person.' : next === 'support' ? 'Support can look at everything and change nothing.' : 'They lose all access to these staff pages.'} They are signed out and sign in again.`,
      confirmLabel: next === 'none' ? 'Take it away' : `Make ${next}`,
      tone: 'danger',
    });
    if (ok) await run(`/api/staff/people/${playerId}`, 'PATCH', { platformRole: next }, `${name}’s Anvil role is now ${next}.`);
  }
  return (
    <div className="flex flex-col gap-3">
      {self ? (
        <p className="text-sm text-text-muted">Anvil {role}. Another root changes yours.</p>
      ) : (
        <div className="text-sm text-text-muted">
          Role on Anvil
          <Select value={role} disabled={busy} onChange={(v) => v !== role && void setRole(v)} options={['none', 'support', 'staff', 'root'].map((r) => ({ value: r, label: cap(r) }))} ariaLabel="Role on Anvil" className="mt-1 w-40" />
        </div>
      )}
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <CheckboxBox checked={guideEditor} disabled={busy} onChange={(e) => void run(`/api/staff/people/${playerId}`, 'PATCH', { platformGuideEditor: e.target.checked }, e.target.checked ? `${name} can edit the guide library.` : `${name} can no longer edit the guide library.`)} />
        Can edit Anvil’s guide library
      </label>
    </div>
  );
}

/** Close a report from here. The fixes a report can ask for are on this page and in the reports inbox. */
export function CloseReport({ id }: { id: number }) {
  const { busy, run, ask } = usePersonActions();
  async function close(status: 'resolved' | 'dismissed') {
    const resolution = await ask({
      title: status === 'resolved' ? 'Mark this report resolved?' : 'Dismiss this report?',
      body: status === 'resolved' ? 'For when what it asked for is done.' : 'For when nothing needs doing.',
      label: 'What was decided, seen by whoever reported it',
      required: true,
      multiline: true,
      confirmLabel: status === 'resolved' ? 'Mark resolved' : 'Dismiss',
    });
    if (resolution) await run('/api/staff/character-reports', 'PATCH', { id, status, resolution }, 'Report closed.');
  }
  return (
    <span className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} onClick={() => void close('resolved')} className={BTN}>
        Mark resolved
      </button>
      <button type="button" disabled={busy} onClick={() => void close('dismissed')} className={BTN}>
        Dismiss
      </button>
    </span>
  );
}
