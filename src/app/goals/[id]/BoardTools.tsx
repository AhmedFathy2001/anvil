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
  streams,
  listed,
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
  /** The owner streams: the overlay sits up front. Everybody else finds it inside Edit board. */
  streams: boolean;
  /** Shown on Anvil (lib/goalListing); null when this viewer has no say in it. */
  listed: boolean | null;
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
  const [listedOn, setListedOn] = useState(listed === true);

  // These save on their own, apart from the name and date.
  async function toggle(key: 'invite' | 'listed', next: boolean) {
    const set = key === 'invite' ? setInviteOn : setListedOn;
    set(next);
    setError(null);
    const res = await fetch(`/api/goals/boards/${boardId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ [key]: next }) });
    if (!res.ok) {
      set(!next);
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
        {streams && (
          <button type="button" onClick={() => setPanel(panel === 'overlay' ? null : 'overlay')} className={link} aria-expanded={panel === 'overlay'}>
            Stream overlay
          </button>
        )}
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
          {streams ? 'View as a viewer' : 'See it as others do'}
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
              <span className="text-[13px] font-medium">Whole board ends (optional)</span>
              <div className="mt-1">
                <DateTimePicker dateOnly value={deadline} onChange={setDeadline} min={today} placeholder="No end date" ariaLabel="Whole board ends" />
              </div>
              <span className="mt-1 block text-[12px] text-text-dim">Each goal can have a date of its own: set it on the goal.</span>
              {deadline && (
                <button type="button" onClick={() => setDeadline('')} className="mt-1 text-[12px] text-text-dim hover:text-gold">
                  No end date
                </button>
              )}
            </label>
          </div>
          {owner && (
          <div className="mt-4 space-y-4 border-t border-card-border pt-4">
            {listed !== null && (
              <div>
                <Switch checked={listedOn} onChange={(v) => toggle('listed', v)} className="text-[13px]">
                  Show this board on Anvil
                </Switch>
                <p className="mt-1 text-[12px] text-text-dim">Anyone can find it on the Goals page and when they search {rsn}. Off, only people with the link see it.</p>
              </div>
            )}
            <Switch checked={inviteOn} onChange={(v) => toggle('invite', v)} className="text-[13px]">
              Show {streams ? 'viewers' : 'visitors'} a one-time &ldquo;make a board of your own&rdquo; line after their first call
            </Switch>
          </div>
          )}
          {!streams && (
            <p className="mt-4 text-[13px] text-text-muted">
              Streaming?{' '}
              <button type="button" onClick={() => setPanel('overlay')} className="font-semibold text-gold hover:text-gold-light">
                Put the board on your stream
              </button>
            </p>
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
