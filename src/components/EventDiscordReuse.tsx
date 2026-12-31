'use client';

import { useCallback, useEffect, useState } from 'react';

import { useDialog } from '@/components/Confirm';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import { NEW, type Current, type ExistingOptions, type ExistingPicks } from '@/lib/eventDiscordExisting';

/** The one Anvil made for this event stays. */
const KEEP = 'keep';

interface Props {
  eventId: number;
  teams: { id: number; name: string }[];
  /** Something is set up already, so this swaps rather than sets up. */
  provisioned: boolean;
  busy: boolean;
  onSave: (picks: ExistingPicks) => void;
  /** Only when it can be closed again. */
  onClose?: () => void;
}

const people = (n: number) => `${n.toLocaleString('en')} ${n === 1 ? 'person has' : 'people have'} it already`;

/**
 * What the event server already has, next to what this event needs: each team's role, the shared
 * channels and their category. Every line is one that is there or a new one (lib/eventDiscord
 * pickFromServer), with the likeliest match filled in.
 */
export default function EventDiscordReuse({ eventId, teams, provisioned, busy, onSave, onClose }: Props) {
  const { confirm } = useDialog();
  const [data, setData] = useState<ExistingOptions | null>(null);
  const [error, setError] = useState('');
  const [picks, setPicks] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setError('');
    const res = await clanFetch(`/api/admin/events/${eventId}/event-discord?existing=1`);
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) {
      setError(body?.error ?? 'Could not read the server.');
      return;
    }
    const got = body as ExistingOptions;
    const all: [string, Current, string | null][] = [
      ['category', got.current.category, got.suggested.category],
      ['text', got.current.text, got.suggested.text],
      ['voice', got.current.voice, got.suggested.voice],
      ...Object.keys(got.current.roles).map((id): [string, Current, string | null] => [`role-${id}`, got.current.roles[id], got.suggested.roles[id]]),
    ];
    // Somebody has picked before: show their picks, not ours.
    const chosen = all.some(([, now]) => now && !now.made);
    setPicks(Object.fromEntries(all.map(([key, now, hint]) => [key, now && !now.made ? now.id : ((chosen ? null : hint) ?? (now ? KEEP : NEW))])));
    setData(got);
  }, [eventId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first read of the server
    void load();
  }, [load]);

  if (error) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-3 text-[13px] text-accent-red">
        {error}
        <button type="button" onClick={() => void load()} className="min-h-11 text-gold underline-offset-2 hover:underline">Try again</button>
        {onClose && <button type="button" onClick={onClose} className="min-h-11 text-text-muted underline-offset-2 hover:underline">Close</button>}
      </p>
    );
  }
  if (!data) return <p className="text-[13px] text-text-muted">Reading the server...</p>;

  const pick = (key: string, value: string) => setPicks((p) => ({ ...p, [key]: value }));
  const base = (now: Current) => (now?.made ? { value: KEEP, label: 'The one Anvil made' } : { value: NEW, label: 'Make a new one' });
  const roleTaken = (key: string, id: string) => Object.entries(picks).some(([k, v]) => k !== key && k.startsWith('role-') && v === id);

  const lines = [
    ...teams.map((t) => {
      const key = `role-${t.id}`;
      const role = data.roles.find((r) => r.id === picks[key]);
      return {
        key,
        label: `${t.name} role`,
        now: data.current.roles[t.id] ?? null,
        options: data.roles.map((r) => ({ value: r.id, label: `@${r.name}`, disabled: roleTaken(key, r.id) })),
        note: role && [role.members ? `${people(role.members)}, and will see this event’s channels.` : '', role.opens ? `It also opens ${role.opens} private ${role.opens === 1 ? 'channel' : 'channels'} already there.` : ''].filter(Boolean).join(' '),
      };
    }),
    ...([['category', 'Category', data.categories, data.current.category, ''], ['text', 'Shared text channel', data.texts, data.current.text, '#'], ['voice', 'Shared voice channel', data.voices, data.current.voice, '']] as const).map(([key, label, list, now, mark]) => ({
      key: key as string,
      label,
      now,
      options: list.map((c) => ({ value: c.id, label: `${mark}${c.name}`, disabled: false })),
      note: key !== 'category' && list.find((c) => c.id === picks[key])?.open ? 'Everyone in that server can see this channel, not only the teams.' : '',
    })),
  ];
  const swapped = lines.filter((l) => l.now?.made && picks[l.key] !== KEEP);

  async function save() {
    if (swapped.length > 0) {
      const ok = await confirm({
        title: 'Use these instead?',
        body: `Anvil deletes what it made for this event: ${swapped.map((l) => l.label).join(', ')}.${swapped.some((l) => l.key === 'text') ? ' Messages in that text channel go with it.' : ''} Everything that was in the server before stays.`,
        confirmLabel: 'Use these',
      });
      if (!ok) return;
    }
    const of = (key: string) => (picks[key] === KEEP ? undefined : picks[key]);
    onSave({
      category: of('category'),
      text: of('text'),
      voice: of('voice'),
      roles: Object.fromEntries(teams.flatMap((t) => { const v = of(`role-${t.id}`); return v ? [[String(t.id), v]] : []; })),
    });
  }

  return (
    <div className="space-y-3 rounded-lg border border-card-border p-3">
      <div>
        <div className="font-semibold">Use what the server already has</div>
        <p className="text-[12px] text-text-muted">Anvil never renames or deletes anything you pick here, also not when the event ends. Roles with staff permissions, or above the bot&rsquo;s own role, aren&rsquo;t listed.</p>
      </div>
      <ul className="space-y-3">
        {lines.map((l) => (
          <li key={l.key} className="grid gap-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] sm:items-center sm:gap-3">
            <span className="font-medium">{l.label}</span>
            <Select value={picks[l.key]} onChange={(v) => pick(l.key, v)} options={[base(l.now), ...l.options]} ariaLabel={l.label} disabled={busy} className="[&>button]:min-h-11" />
            {l.note && <span className="text-[12px] text-yellow-300/90 sm:col-start-2">{l.note}</span>}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void save()} disabled={busy} className="min-h-11 rounded-md bg-gold px-3 text-[13px] font-semibold text-black disabled:opacity-50">
          {busy ? 'Working...' : provisioned ? 'Use these' : 'Set up and bring players in'}
        </button>
        {onClose && <button type="button" onClick={onClose} disabled={busy} className="min-h-11 rounded-md border border-card-border px-3 text-[13px] disabled:opacity-50">Cancel</button>}
      </div>
    </div>
  );
}
