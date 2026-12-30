'use client';

import SettingsCard from './settings/SettingsCard';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Input from '@/components/Input';
import { clanFetch } from '@/lib/clanFetch';
import { useDialog } from '@/components/Confirm';
import { atLeast } from '@/lib/clanRoles';
import CopyLinkButton from '@/components/CopyLinkButton';
import type { OpenStaffInvite } from '@/lib/eventStaffInvites';

// Admin-only panel (Overview tab) for granting board-scoped jobs on THIS event: authoring its
// tiles, changing its settings, or running its money (sign-up fees + payouts). Adding a plain member auto-provisions the
// minimal login access they need to reach that one tab; removing their last grant reverses it.
// Backed by /api/events/[eventId]/editors.

type BoardRole = 'editor' | 'treasurer' | 'settings';

interface EditorRow {
  userId: number;
  /** Which job this grant is for. */
  boardRole: BoardRole;
  displayName: string;
  discordUsername: string | null;
  role: string;
  editorScope: string;
  createdAt: string;
}
interface Candidate {
  id: number;
  displayName: string;
  discordUsername: string | null;
  role: string;
  editorScope: string;
}

function editsAllBoards(role: string, editorScope: string): boolean {
  return atLeast(role, 'admin') || (role === 'editor' && editorScope === 'all');
}

const JOB = {
  editor: { label: 'Board editor', blurb: 'builds and edits this board\u2019s tiles' },
  settings: { label: 'Settings editor', blurb: 'changes this event\u2019s look, dates, sign-ups, teams, rules and chat' },
  treasurer: { label: 'Board treasurer', blurb: 'collects this board\u2019s fees and runs its payouts' },
} as const;

export default function EventEditorsPanel({ eventId }: { eventId: number }) {
  const [editors, setEditors] = useState<EditorRow[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [invites, setInvites] = useState<OpenStaffInvite[]>([]);
  const [linkBusy, setLinkBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const { confirm } = useDialog();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState('');
  // Which job the next grant is for. Defaults to authoring, which is what this panel was.
  const [job, setJob] = useState<BoardRole>('editor');

  const load = useCallback(async () => {
    try {
      const res = await clanFetch(`/api/events/${eventId}/editors`);
      if (res.ok) {
        const d = await res.json();
        setEditors(d.editors ?? []);
        setCandidates(d.candidates ?? []);
        setInvites(d.invites ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Per JOB: someone who edits this board can still be given its money, so only the same job hides
  // them from the picker.
  const grantedIds = useMemo(
    () => new Set(editors.filter((e) => e.boardRole === job).map((e) => e.userId)),
    [editors, job],
  );
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return candidates
      .filter(
        (c) =>
          !grantedIds.has(c.id) &&
          (c.displayName.toLowerCase().includes(q) || (c.discordUsername ?? '').toLowerCase().includes(q)),
      )
      .slice(0, 8);
  }, [query, candidates, grantedIds]);

  async function add(userId: number) {
    setBusyId(userId);
    setError('');
    try {
      const res = await clanFetch(`/api/events/${eventId}/editors`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, role: job }),
      });
      if (res.ok) {
        setQuery('');
        await load();
      } else {
        const d = await res.json().catch(() => ({}));
        setError(d.error || 'Could not add them.');
      }
    } finally {
      setBusyId(null);
    }
  }

  async function changeLinks(init: { method: 'POST' | 'DELETE'; id?: number }) {
    setLinkBusy(true);
    setError('');
    try {
      const res = await clanFetch(`/api/events/${eventId}/editors/invites${init.id != null ? `?id=${init.id}` : ''}`, {
        method: init.method,
        headers: { 'Content-Type': 'application/json' },
        body: init.method === 'POST' ? JSON.stringify({ role: job }) : undefined,
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) setInvites(d.invites ?? []);
      else setError(d.error || 'Could not change that link.');
    } finally {
      setLinkBusy(false);
    }
  }

  async function remove(userId: number, role: BoardRole, name: string) {
    const ok = await confirm({
      title: `Remove ${name} as ${JOB[role].label.toLowerCase()}?`,
      body: 'They lose that job on this board right away. You can add them back any time.',
      confirmLabel: 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(userId);
    setError('');
    try {
      const res = await clanFetch(`/api/events/${eventId}/editors?userId=${userId}&role=${role}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        await load();
      } else {
        const d = await res.json().catch(() => ({}));
        setError(d.error || 'Could not remove them.');
      }
    } finally {
      setBusyId(null);
    }
  }

  return (
    <SettingsCard title="Board staff" description={<>Hand one job on <span className="text-foreground/80">only this board</span> to someone who
        shouldn&apos;t have it everywhere: its tiles, its settings, or its money. One person can hold more
        than one. They reach only what the job needs. A settings editor can&apos;t change fees, prizes, co-hosts,
        staff or the type of event, and can&apos;t end or delete it.</>}>

      {loading ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <>
          {editors.length > 0 ? (
            <ul className="mb-4 divide-y divide-card-border/50">
              {editors.map((e) => (
                <li key={`${e.userId}-${e.boardRole}`} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <span className="text-sm font-medium text-foreground truncate">{e.displayName}</span>
                    {e.discordUsername && (
                      <span className="text-xs text-text-muted ml-1.5 truncate">@{e.discordUsername}</span>
                    )}
                  </div>
                  <span
                    className={`text-[10px] font-medium px-2 py-0.5 rounded-full shrink-0 ${
                      e.boardRole === 'treasurer'
                        ? 'bg-gold/15 text-gold'
                        : 'bg-accent-green/15 text-accent-green-light'
                    }`}
                  >
                    {e.boardRole === 'editor' && editsAllBoards(e.role, e.editorScope)
                      ? 'edits all boards'
                      : JOB[e.boardRole].label.toLowerCase()}
                  </span>
                  <button
                    onClick={() => remove(e.userId, e.boardRole, e.displayName)}
                    disabled={busyId === e.userId}
                    className="text-xs font-medium px-2.5 py-1 rounded-lg border border-red-500/30 text-red-400 bg-red-500/10 hover:bg-red-500/20 transition-colors disabled:opacity-50 shrink-0"
                  >
                    {busyId === e.userId ? '…' : 'Remove'}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-muted mb-4">Nobody has a job on this board yet.</p>
          )}

          <div className="mb-2 flex flex-wrap gap-1.5">
            {(['editor', 'settings', 'treasurer'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setJob(k)}
                className={`text-xs font-semibold rounded-lg px-3 py-1.5 border transition-colors ${
                  job === k
                    ? 'bg-gold text-brown-dark border-gold'
                    : 'border-card-border text-text-muted hover:text-foreground'
                }`}
              >
                {JOB[k].label}
              </button>
            ))}
          </div>
          <label className="block text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">
            Add someone who {JOB[job].blurb}
          </label>
          <Input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people by name or Discord…"
            className="text-sm"
          />
          {matches.length > 0 && (
            <ul className="mt-2 border border-card-border rounded-lg overflow-hidden divide-y divide-card-border/50">
              {matches.map((c) => {
                // Only the authoring job can be redundant this way; a clan treasurer is a role, and
                // granting one a board is harmless (and how you record who ran which event's money).
                const redundant = job === 'editor' && editsAllBoards(c.role, c.editorScope);
                return (
                  <li key={c.id} className="flex items-center gap-2 px-3 py-2 bg-brown-dark/30">
                    <div className="min-w-0 flex-1">
                      <span className="text-sm text-foreground truncate">{c.displayName}</span>
                      {c.discordUsername && (
                        <span className="text-xs text-text-muted ml-1.5 truncate">@{c.discordUsername}</span>
                      )}
                      {redundant && (
                        <span className="block text-[11px] text-text-muted">Already edits every board.</span>
                      )}
                    </div>
                    <button
                      onClick={() => add(c.id)}
                      disabled={busyId === c.id || redundant}
                      title={redundant ? 'This person already edits all boards' : undefined}
                      className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-gold/30 text-gold bg-gold/10 hover:bg-gold/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                    >
                      {busyId === c.id ? '…' : 'Add'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {query.trim() && matches.length === 0 && (
            <p className="mt-2 text-xs text-text-muted">Nobody in your clan by that name. For someone from outside it, make a link below.</p>
          )}

          <div className="mt-5 border-t border-card-border/50 pt-4">
            <p className="text-sm font-medium">Someone from outside your clan</p>
            <p className="mt-0.5 text-xs text-text-muted">
              Make a link and send it to them. Whoever opens it first gets the job, so send it to one person. It works once, for a week.
            </p>
            {invites.length > 0 && (
              <ul className="mt-3 divide-y divide-card-border/50">
                {invites.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="min-w-0 flex-1 text-sm">
                      {JOB[i.role].label}
                      <span className="block text-xs text-text-muted" suppressHydrationWarning>
                        Not used yet, good until {new Date(i.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
                      </span>
                    </span>
                    {i.path ? <CopyLinkButton path={i.path} noClan /> : <span className="text-xs text-text-muted">Made by another admin</span>}
                    <button
                      type="button"
                      onClick={() => void changeLinks({ method: 'DELETE', id: i.id })}
                      disabled={linkBusy}
                      className="min-h-9 rounded-lg border border-card-border px-3 text-xs text-text-muted hover:text-foreground disabled:opacity-50"
                    >
                      Turn off
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              onClick={() => void changeLinks({ method: 'POST' })}
              disabled={linkBusy}
              className="mt-3 min-h-9 rounded-lg border border-gold/30 bg-gold/10 px-3 text-xs font-semibold text-gold hover:bg-gold/20 disabled:opacity-50"
            >
              Make a {JOB[job].label.toLowerCase()} link
            </button>
          </div>
          {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
        </>
      )}
    </SettingsCard>
  );
}
