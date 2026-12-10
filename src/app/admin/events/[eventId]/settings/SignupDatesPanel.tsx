'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import DateTimePicker from '@/components/DateTimePicker';
import { clanFetch } from '@/lib/clanFetch';
import SettingsCard from './SettingsCard';
import { useSaveBar } from './SaveBar';

type Dates = { opens: string; closes: string; captains: string };

/**
 * When the sign-up form opens and closes, and when captains are picked by. These were only on the
 * Sign-ups page's configuration card, beside fee and team fields Settings already had; now Settings
 * holds every sign-up setting and the Sign-ups page is the list of who signed up.
 */
export default function SignupDatesPanel({
  eventId,
  initial,
  drafts,
}: {
  eventId: number;
  initial: { signupOpensAt: string | null; signupDeadline: string | null; captainSelectionDeadline: string | null };
  /** Captains only matter where a draft picks the teams. */
  drafts: boolean;
}) {
  const router = useRouter();
  const start: Dates = { opens: initial.signupOpensAt ?? '', closes: initial.signupDeadline ?? '', captains: initial.captainSelectionDeadline ?? '' };
  const [v, setV] = useState(start);
  const [saved, setSaved] = useState(JSON.stringify(start));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = JSON.stringify(v) !== saved;

  async function save(): Promise<boolean> {
    setBusy(true);
    setNote(null);
    const res = await clanFetch(`/api/events/${eventId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        signupOpensAt: v.opens || null,
        signupDeadline: v.closes || null,
        ...(drafts ? { captainSelectionDeadline: v.captains || null } : {}),
      }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) {
      setNote({ ok: false, text: data.error || 'Couldn’t save.' });
      return false;
    }
    setSaved(JSON.stringify(v));
    setNote({ ok: true, text: 'Saved.' });
    router.refresh();
    return true;
  }

  const inBar = useSaveBar('signup-dates', 'Sign-up dates', dirty, save, () => {
    setV(JSON.parse(saved));
    setNote(null);
  });

  return (
    <SettingsCard
      id="signup-dates"
      title="Sign-up dates"
      description="When the form opens and closes. When the event itself starts and ends is under Event, Schedule."
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <span className="text-xs text-text-muted">Sign-ups open</span>
          <div className="mt-1">
            <DateTimePicker value={v.opens} onChange={(opens) => setV({ ...v, opens })} placeholder="Open now" ariaLabel="Sign-ups open" />
          </div>
        </div>
        <div>
          <span className="text-xs text-text-muted">Sign-ups close</span>
          <div className="mt-1">
            <DateTimePicker value={v.closes} onChange={(closes) => setV({ ...v, closes })} placeholder="When the event starts" ariaLabel="Sign-ups close" />
          </div>
        </div>
        {drafts && (
          <div>
            <span className="text-xs text-text-muted">Captains picked by</span>
            <div className="mt-1">
              <DateTimePicker value={v.captains} onChange={(captains) => setV({ ...v, captains })} placeholder="No date" ariaLabel="Captains picked by" />
            </div>
            <p className="mt-1 text-xs text-text-muted">A reminder for staff, between sign-ups closing and the draft.</p>
          </div>
        )}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          hidden={inBar}
          onClick={() => void save()}
          disabled={busy || !dirty}
          className="rounded-lg bg-gold px-4 py-1.5 text-[13px] font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-50"
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        {note && <span className={`text-[12.5px] ${note.ok ? 'text-accent-green-light' : 'text-accent-red'}`}>{note.text}</span>}
      </div>
    </SettingsCard>
  );
}
