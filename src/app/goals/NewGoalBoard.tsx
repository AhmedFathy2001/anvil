'use client';

import { useState } from 'react';
import Input from '@/components/Input';
import Select from '@/components/Select';
import DateTimePicker from '@/components/DateTimePicker';

/**
 * "New goals board": for one of the viewer's verified characters (or, for platform staff, any
 * character by name), with an optional end date and, optionally, a game mode it counts on.
 */
export default function NewGoalBoard({
  characters,
  modes,
  staff,
  forName = null,
}: {
  characters: { id: number; rsn: string }[];
  modes: { key: string; label: string }[];
  staff: boolean;
  /** Staff, making one for somebody else: their character's name, or '' to type it. */
  forName?: string | null;
}) {
  const [accountId, setAccountId] = useState(forName !== null ? 'rsn' : characters[0] ? String(characters[0].id) : staff ? 'rsn' : '');
  const [rsn, setRsn] = useState(forName ?? '');
  const [name, setName] = useState('');
  const [deadline, setDeadline] = useState('');
  const [mode, setMode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byName = staff && accountId === 'rsn';
  const today = new Date().toISOString().slice(0, 10);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/goals/boards', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ...(byName ? { rsn } : { accountId: Number(accountId) }),
          name,
          deadline: deadline || null,
          worldModes: mode ? [mode] : [],
          mainGameOff: !!mode,
        }),
      });
      const data: { eventId?: number; error?: string } = await res.json().catch(() => ({}));
      if (!res.ok || !data.eventId) {
        setError(data.error ?? 'That didn’t work. Try again.');
        return;
      }
      window.location.assign(`/goals/${data.eventId}`);
    } finally {
      setBusy(false);
    }
  }

  const characterOptions = [
    ...characters.map((c) => ({ value: String(c.id), label: c.rsn })),
    ...(staff ? [{ value: 'rsn', label: 'Another character, by name (staff)' }] : []),
  ];

  return (
    <form onSubmit={create} className="space-y-4">
      <label className="block">
        <span className="text-sm font-medium">Character</span>
        <div className="mt-1">
          <Select value={accountId} onChange={setAccountId} options={characterOptions} ariaLabel="Character" />
        </div>
      </label>
      {byName && (
        <label className="block">
          <span className="text-sm font-medium">Character name</span>
          <Input className="mt-1" value={rsn} onChange={(e) => setRsn(e.target.value)} maxLength={12} placeholder="In-game name" required />
          <span className="mt-1 block text-[13px] text-text-dim">If somebody has verified this character, the board is theirs straight away. If not, you run it until they do.</span>
        </label>
      )}
      <label className="block">
        <span className="text-sm font-medium">Board name</span>
        <Input className="mt-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Road to max" required />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium">Whole board ends (optional)</span>
          <div className="mt-1">
            <DateTimePicker dateOnly value={deadline} onChange={setDeadline} min={today} placeholder="No end date" ariaLabel="Whole board ends" />
          </div>
          {deadline && (
            <button type="button" onClick={() => setDeadline('')} className="mt-1 text-[13px] text-text-dim hover:text-gold">
              No end date
            </button>
          )}
        </label>
        <label className="block">
          <span className="text-sm font-medium">Counts on</span>
          <div className="mt-1">
            <Select value={mode} onChange={setMode} options={[{ value: '', label: 'The main game' }, ...modes.map((m) => ({ value: m.key, label: m.label }))]} ariaLabel="Counts on" />
          </div>
        </label>
      </div>
      <button
        type="submit"
        disabled={busy || !name.trim() || (!byName && !accountId) || (byName && !rsn.trim())}
        className="rounded-xl bg-gold px-5 py-2.5 text-sm font-semibold text-brown-dark transition-colors hover:bg-gold-light disabled:opacity-60"
      >
        {busy ? 'Making it…' : 'Make the board'}
      </button>
      {error && <p className="text-sm text-accent-red">{error}</p>}
    </form>
  );
}
