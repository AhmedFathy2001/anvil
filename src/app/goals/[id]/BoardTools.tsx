'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Input from '@/components/Input';
import Switch from '@/components/Switch';
import DateTimePicker from '@/components/DateTimePicker';
import { useDialog } from '@/components/Confirm';
import ChallengeButton from './ChallengeButton';
import HelpersPanel from './HelpersPanel';
import DiscordPanel from './DiscordPanel';
import StreamOverlayCard from '@/app/admin/dashboard/StreamOverlayCard';

/**
 * The owner's tools, kept small so the page stays the goals: rename the board or move its end date,
 * the stream overlay, its Discord channel, and a head-to-head challenge.
 */
export default function BoardTools({
  boardId,
  name,
  endDay,
  canChallenge,
  viewerHref,
  invite,
  role,
  rsn,
}: {
  boardId: number;
  name: string;
  /** The end date as 'YYYY-MM-DD', or '' for none. */
  endDay: string;
  canChallenge: boolean;
  /** The page as the owner's audience sees it. */
  viewerHref: string;
  /** Viewers get the one-time "make a board of your own" line after their first call. */
  invite: boolean;
  /** A helper (lib/goalHelpers) runs the goals but not the board's switches, helpers or deletion. */
  role: 'owner' | 'helper';
  rsn: string;
}) {
  const router = useRouter();
  const { confirm } = useDialog();
  const [panel, setPanel] = useState<'edit' | 'overlay' | 'helpers' | 'discord' | null>(null);
  const owner = role === 'owner';
  const open = panel === 'edit';
  const setOpen = (v: boolean) => setPanel(v ? 'edit' : null);
  const [draftName, setDraftName] = useState(name);
  const [deadline, setDeadline] = useState(endDay);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const [inviteOn, setInviteOn] = useState(invite);

  // Saves on its own, apart from the name and date.
  async function toggleInvite(next: boolean) {
    setInviteOn(next);
    setError(null);
    const res = await fetch(`/api/goals/boards/${boardId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invite: next }) });
    if (!res.ok) {
      setInviteOn(!next);
      const data: { error?: string } = await res.json().catch(() => ({}));
      setError(data.error ?? 'That didn’t save. Try again.');
    }
  }

  async function send(method: 'PATCH' | 'DELETE', body?: object) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/goals/boards/${boardId}`, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const data: { error?: string } = await res.json().catch(() => ({}));
      if (!res.ok) return setError(data.error ?? 'That didn’t work. Try again.');
      if (method === 'DELETE') return window.location.assign('/goals');
      setOpen(false);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const ok = await confirm({
      title: 'Delete this board?',
      body: 'Its goals and their progress go with it. This can’t be undone.',
      confirmLabel: 'Delete board',
      tone: 'danger',
    });
    if (ok) await send('DELETE');
  }

  const link = 'text-sm font-semibold text-text-muted hover:text-gold';
  return (
    <div className="mt-5">
      {!owner && <p className="mb-2 text-[13px] text-text-muted">You help run {rsn}&apos;s board.</p>}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <button type="button" onClick={() => setOpen(!open)} className={link} aria-expanded={open}>
          Edit board
        </button>
        <button type="button" onClick={() => setPanel(panel === 'overlay' ? null : 'overlay')} className={link} aria-expanded={panel === 'overlay'}>
          Stream overlay
        </button>
        <button type="button" onClick={() => setPanel(panel === 'discord' ? null : 'discord')} className={link} aria-expanded={panel === 'discord'}>
          Discord
        </button>
        {owner && (
          <button type="button" onClick={() => setPanel(panel === 'helpers' ? null : 'helpers')} className={link} aria-expanded={panel === 'helpers'}>
            Helpers
          </button>
        )}
        {owner && canChallenge && <ChallengeButton eventId={boardId} />}
        <a href={viewerHref} /* clan-prefix: platform -- the board's own page */ className={link}>
          View as a viewer
        </a>
      </div>
      {panel === 'overlay' && (
        <div className="mt-4 rounded-xl border border-card-border bg-card-bg p-5">
          <StreamOverlayCard eventId={boardId} goals defaultOpen embedded api={`/api/goals/boards/${boardId}/overlay`} />
        </div>
      )}
      {panel === 'discord' && (
        <div className="mt-4 rounded-xl border border-card-border bg-card-bg p-5">
          <DiscordPanel boardId={boardId} />
        </div>
      )}
      {panel === 'helpers' && (
        <div className="mt-4 rounded-xl border border-card-border bg-card-bg p-5">
          <HelpersPanel boardId={boardId} />
        </div>
      )}
      {open && (
        <div className="mt-4 rounded-xl border border-card-border bg-card-bg p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="text-[13px] font-medium">Board name</span>
              <Input className="mt-1" value={draftName} maxLength={60} onChange={(e) => setDraftName(e.target.value)} />
            </label>
            <label className="block">
              <span className="text-[13px] font-medium">Finish by</span>
              <div className="mt-1">
                <DateTimePicker dateOnly value={deadline} onChange={setDeadline} min={today} placeholder="No end date" ariaLabel="Finish by" />
              </div>
              {deadline && (
                <button type="button" onClick={() => setDeadline('')} className="mt-1 text-[12px] text-text-dim hover:text-gold">
                  No end date
                </button>
              )}
            </label>
          </div>
          {owner && (
          <div className="mt-4 border-t border-card-border pt-4">
            <Switch checked={inviteOn} onChange={toggleInvite} className="text-[13px]">
              Show viewers a one-time &ldquo;make a board of your own&rdquo; line after their first call
            </Switch>
          </div>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy || !draftName.trim()}
              onClick={() => send('PATCH', { name: draftName, deadline: deadline || null })}
              className="rounded-xl bg-gold px-5 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50"
            >
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="text-sm text-text-muted hover:text-gold">
              Cancel
            </button>
            {owner && (
              <button type="button" onClick={remove} disabled={busy} className="ml-auto text-sm font-semibold text-accent-red/80 hover:text-accent-red">
                Delete board
              </button>
            )}
          </div>
          {error && <p className="mt-3 text-sm text-accent-red">{error}</p>}
        </div>
      )}
    </div>
  );
}
