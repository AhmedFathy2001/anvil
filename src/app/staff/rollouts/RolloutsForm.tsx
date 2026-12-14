'use client';

import { useState } from 'react';

import Input from '@/components/Input';
import type { RolloutMap, RolloutStage } from '@/lib/eventTypeRolloutRules';

interface TypeRow {
  key: string;
  name: string;
  group: string;
}
interface ClanRow {
  id: number;
  name: string;
  slug: string | null;
}

const STAGES: { value: RolloutStage; label: string }[] = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'clans', label: 'Only these clans' },
  { value: 'nobody', label: 'Nobody' },
];

export default function RolloutsForm({ types, initial, initialClans, canWrite }: { types: TypeRow[]; initial: RolloutMap; initialClans: ClanRow[]; canWrite: boolean }) {
  const [map, setMap] = useState<RolloutMap>(initial);
  const [named, setNamed] = useState<ClanRow[]>(initialClans);
  const slugsOf = (m: RolloutMap, key: string, list: ClanRow[]) =>
    (m[key as keyof RolloutMap]?.clans ?? []).map((id) => list.find((c) => c.id === id)?.slug ?? String(id)).join(', ');
  const [drafts, setDrafts] = useState<Record<string, { stage: RolloutStage; clans: string }>>(() =>
    Object.fromEntries(types.map((t) => [t.key, { stage: initial[t.key as keyof RolloutMap]?.stage ?? 'everyone', clans: slugsOf(initial, t.key, initialClans) }])),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ key: string; ok: boolean; text: string } | null>(null);

  async function save(key: string) {
    const d = drafts[key];
    setBusy(key);
    setNote(null);
    const res = await fetch('/api/staff/rollouts', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: key, stage: d.stage, clans: d.clans }),
    }).catch(() => null);
    const json = res ? ((await res.json().catch(() => ({}))) as { map?: RolloutMap; clans?: ClanRow[]; error?: string }) : {};
    setBusy(null);
    if (!res?.ok || !json.map) {
      setNote({ key, ok: false, text: json.error || 'That didn’t save.' });
      return;
    }
    const list = json.clans ?? [];
    setMap(json.map);
    setNamed(list);
    setDrafts((all) => ({ ...all, [key]: { stage: json.map![key as keyof RolloutMap]?.stage ?? 'everyone', clans: slugsOf(json.map!, key, list) } }));
    setNote({ key, ok: true, text: 'Saved. Other servers pick it up within 30 seconds.' });
  }

  const groups = [...new Set(types.map((t) => t.group))];
  return (
    <div className="space-y-6">
      {!canWrite && <p className="text-xs text-text-muted">Only platform root can change these.</p>}
      {groups.map((g) => (
        <section key={g} className="rounded-2xl border border-card-border bg-card-bg p-5">
          <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-foreground">
            <span className="h-5 w-1 rounded-full bg-gold" />
            {g}
          </h2>
          <ul className="divide-y divide-card-border">
            {types
              .filter((t) => t.group === g)
              .map((t) => {
                const d = drafts[t.key];
                const live = map[t.key as keyof RolloutMap];
                const dirty = d.stage !== (live?.stage ?? 'everyone') || (d.stage === 'clans' && d.clans.trim() !== slugsOf(map, t.key, named));
                const liveText = !live
                  ? 'Open to every clan'
                  : live.stage === 'nobody'
                    ? 'Hidden from every clan'
                    : `Only ${live.clans.map((id) => named.find((c) => c.id === id)?.name ?? `clan ${id}`).join(', ')}`;
                return (
                  <li key={t.key} className="py-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="min-w-44 flex-1">
                        <div className="text-sm font-medium text-foreground">{t.name}</div>
                        <div className={`text-xs ${live ? 'text-gold' : 'text-text-muted'}`}>{liveText}</div>
                      </div>
                      <div className="flex rounded-lg border border-card-border p-0.5" role="radiogroup" aria-label={`Who can create ${t.name}`}>
                        {STAGES.map((s) => (
                          <button
                            key={s.value}
                            type="button"
                            role="radio"
                            aria-checked={d.stage === s.value}
                            disabled={!canWrite || busy === t.key}
                            onClick={() => setDrafts((all) => ({ ...all, [t.key]: { ...all[t.key], stage: s.value } }))}
                            className={`rounded-md px-2.5 py-1 text-xs disabled:opacity-50 ${d.stage === s.value ? 'bg-gold/15 text-gold' : 'text-text-muted hover:text-foreground'}`}
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => void save(t.key)}
                        disabled={!canWrite || !dirty || busy === t.key}
                        className="rounded border border-gold/50 bg-gold/10 px-3 py-1.5 text-xs font-semibold text-gold hover:bg-gold/20 disabled:opacity-40"
                      >
                        {busy === t.key ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                    {d.stage === 'clans' && (
                      <Input
                        value={d.clans}
                        onChange={(e) => setDrafts((all) => ({ ...all, [t.key]: { ...all[t.key], clans: e.target.value } }))}
                        disabled={!canWrite || busy === t.key}
                        placeholder="Clan slugs or ids, e.g. ironforge, 12"
                        aria-label={`Clans that can create ${t.name}`}
                        className="mt-2 max-w-md"
                      />
                    )}
                    {note?.key === t.key && <p className={`mt-1.5 text-xs ${note.ok ? 'text-accent-green-light' : 'text-accent-red'}`}>{note.text}</p>}
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </div>
  );
}
