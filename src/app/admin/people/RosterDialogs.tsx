'use client';

import { useState } from 'react';

import Checkbox from '@/components/Checkbox';
import DialogFrame from '@/components/DialogFrame';
import Input from '@/components/Input';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import { ROLE_BLURB } from '@/lib/clanRoles';
import type { PendingRole, RosterMember } from '@/lib/manageRoster';

const OVERLAY = 'fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4';
const PANEL = 'max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-xl border border-card-border bg-card-bg p-5 shadow-2xl';
const QUIET = 'min-h-10 rounded-lg border border-card-border px-4 text-sm transition-colors hover:border-gold/40 disabled:opacity-50 max-md:min-h-11';
const GO = 'min-h-10 rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark transition-colors hover:bg-yellow-500 disabled:opacity-50 max-md:min-h-11';
const LABEL = 'mb-1 block text-xs text-text-muted';

/** Add one character by hand: somebody the plugin cannot reach, or a guest. */
export function AddDialog({ isAdmin, onClose, onDone }: { isAdmin: boolean; onClose: () => void; onDone: (rsn: string) => void }) {
  const [rsn, setRsn] = useState('');
  const [discord, setDiscord] = useState('');
  const [rank, setRank] = useState('');
  const [guest, setGuest] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    const res = await clanFetch('/api/admin/clan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rsn,
        // Admins and the owner only: the server ignores it from anyone else.
        discordId: isAdmin ? discord || undefined : undefined,
        rank: rank || undefined,
        isGuest: guest,
      }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setError((await res?.json().catch(() => null))?.error || 'Could not add them. Try again.');
      return;
    }
    onDone(rsn.trim());
  }

  return (
    <DialogFrame dirty={!busy && !!(rsn.trim() || discord.trim() || rank.trim())} onClose={() => !busy && onClose()} overlayClassName={OVERLAY} panelClassName={PANEL} ariaLabel="Add someone">
      {(close) => (
        <form onSubmit={submit} className="space-y-3">
          <h2 className="text-lg font-bold">Add someone</h2>
          <label className="block">
            <span className={LABEL}>Character name</span>
            <Input value={rsn} onChange={(e) => setRsn(e.target.value)} required placeholder="In-game name" />
          </label>
          <label className="block">
            <span className={LABEL}>Rank (optional)</span>
            <Input value={rank} onChange={(e) => setRank(e.target.value)} placeholder="member, general, captain..." />
          </label>
          <label className="block">
            <span className={LABEL}>Discord ID (optional)</span>
            <Input value={isAdmin ? discord : ''} onChange={(e) => setDiscord(e.target.value)} disabled={!isAdmin} placeholder={isAdmin ? 'e.g. 1234567890' : 'Admins only'} />
            {!isAdmin && <span className="mt-1 block text-xs text-text-muted">Only an admin or the owner can set a member&apos;s Discord ID.</span>}
          </label>
          <Checkbox checked={guest} onChange={setGuest} label="Add as guest" className="min-h-11" />
          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} disabled={busy} className={QUIET}>
              Cancel
            </button>
            <button type="submit" disabled={busy || !rsn.trim()} className={GO}>
              {busy ? 'Adding…' : 'Add'}
            </button>
          </div>
        </form>
      )}
    </DialogFrame>
  );
}

/** Rename an entry nobody has linked yet. */
export function RenameDialog({ member, others, onClose, onDone }: { member: RosterMember; others: RosterMember[]; onClose: () => void; onDone: () => void }) {
  const [value, setValue] = useState(member.rsn);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const next = value.trim();
  const same = next === member.rsn.trim();
  // The server joins an entry already under the new name into this one (a rename the clan sync saw as a
  // stranger). Right for a rename, permanent for a typo: say it before, not after.
  const key = (v: string) => v.trim().toLowerCase().replace(/[_\s]+/g, ' ');
  const taken = same ? undefined : others.find((o) => o.id !== member.id && key(o.rsn) === key(next));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!next) return setError('Type the new name.');
    setBusy(true);
    setError('');
    const res = await clanFetch(`/api/admin/clan/${member.id}/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newRsn: next }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) return onDone();
    const data = (await res?.json().catch(() => null)) ?? {};
    // Two entries different people have linked cannot be joined; the server says so.
    if (data.error === 'mergeRequired') {
      setError(data.message || 'That name already exists with its own history. Remove the other member first, then rename.');
    } else setError(data.error || data.message || 'Could not rename them. Try again.');
  }

  return (
    <DialogFrame dirty={!busy && !!next && !same} onClose={() => !busy && onClose()} overlayClassName={OVERLAY} panelClassName={PANEL} ariaLabel={`Rename ${member.rsn}`}>
      {(close) => (
        <form onSubmit={submit}>
          <h2 className="mb-1 text-lg font-bold">Rename {member.rsn}</h2>
          <p className="mb-4 text-sm text-text-muted">
            Changes the name everywhere it&apos;s used: running events, weekly competitions and any linked admin plugin token. Submissions and finished
            events aren&apos;t affected.
          </p>
          <label className="mb-3 block">
            <span className={LABEL}>New name</span>
            <Input
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setError('');
              }}
              maxLength={32}
              placeholder="New in-game name"
            />
          </label>
          {taken && (
            <p role="status" className="mb-3 rounded-lg border border-yellow-500/40 bg-yellow-500/5 px-3 py-2 text-sm text-yellow-200">
              {taken.rsn} is already on this roster. Renaming joins the two entries into one, and that can&apos;t be undone.
            </p>
          )}
          {error && (
            <p role="alert" className="mb-3 text-sm text-red-400">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={close} className={QUIET}>
              Cancel
            </button>
            <button type="submit" disabled={busy || same || !next} className={GO}>
              {busy ? 'Renaming…' : taken ? 'Rename and join' : 'Rename'}
            </button>
          </div>
        </form>
      )}
    </DialogFrame>
  );
}

/**
 * Pick a staff role for one character or for everyone ticked. `onSave` does the request and gives back
 * an error to show here, or null when it is done.
 */
export function RoleDialog({ members, canGrantAdmin, onClose, onSave }: { members: RosterMember[]; canGrantAdmin: boolean; onClose: () => void; onSave: (role: PendingRole | null) => Promise<string | null> }) {
  const one = members.length === 1 ? members[0] : null;
  const [value, setValue] = useState<PendingRole | 'none'>(one ? one.pendingRole ?? 'none' : 'moderator');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const problem = await onSave(value === 'none' ? null : value).catch(() => 'Could not save the role. Try again.');
    if (problem === null) return;
    setBusy(false);
    setError(problem);
  }

  const title = one ? `Set a staff role for ${one.rsn}` : `Set a staff role for ${members.length}`;
  return (
    <DialogFrame dirty={false} onClose={() => !busy && onClose()} overlayClassName={OVERLAY} panelClassName={PANEL} ariaLabel={title}>
      {(close) => (
        <form onSubmit={submit}>
          <h2 className="mb-1 text-lg font-bold">{title}</h2>
          <p className="mb-4 text-sm text-text-muted">
            {!one
              ? 'Anyone already linked and checked gets it as soon as you save. The rest get it once they sign in, link the character and are checked.'
              : one.userId
                ? one.provisional
                  ? `${one.rsn} has linked this character but hasn't been checked yet. The role applies once a moderator approves them on Joining.`
                  : `${one.rsn} is already linked and checked, so the role applies as soon as you save.`
                : `Saves a role for ${one.rsn}. They get it the first time they sign in and link this character.`}
          </p>
          <div className="mb-4">
            <span className={LABEL}>Role</span>
            <Select
              value={value}
              onChange={(v) => setValue(v as PendingRole | 'none')}
              ariaLabel="Role"
              options={[
                { value: 'none', label: one ? 'None (clear)' : 'None (clear saved roles)' },
                { value: 'moderator', label: ROLE_BLURB.moderator },
                { value: 'editor', label: ROLE_BLURB.editor },
                { value: 'treasurer', label: ROLE_BLURB.treasurer },
                ...(canGrantAdmin ? [{ value: 'admin', label: ROLE_BLURB.admin }] : []),
              ]}
            />
          </div>
          {error && (
            <p role="alert" className="mb-3 text-sm text-red-400">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={close} className={QUIET}>
              Cancel
            </button>
            <button type="submit" disabled={busy} className={GO}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      )}
    </DialogFrame>
  );
}
