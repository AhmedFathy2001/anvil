'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import Input from '@/components/Input';
import Select from '@/components/Select';
import { BTN, BTN_GOLD, CARD } from '../../_components/ui';

export default function ClanBoostGift({ clanId, level: initialLevel, expiresAt }: { clanId: number; level: number | null; expiresAt: string | null }) {
  const router = useRouter();
  const [level, setLevel] = useState(initialLevel ?? 1);
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  async function save(nextLevel = level) {
    setBusy(true); setNote(null);
    const res = await fetch(`/api/staff/clans/${clanId}/boost-grant`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ level: nextLevel, days: days.trim() || null }) });
    const json = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setNote(json.error ?? 'Could not save the gift.');
    setNote(nextLevel ? 'Boost gift saved.' : 'Boost gift cleared.');
    router.refresh();
  }
  return (
    <section className={CARD}>
      <h2 className="text-lg font-semibold">Gifted clan boost</h2>
      <p className="mt-0.5 text-sm text-text-muted">Sets a boost level the clan has at least. Its members’ own boosts can still take it higher.</p>
      <p className="mt-3 text-sm">{initialLevel ? <span className="text-gold">Level {initialLevel}, {expiresAt ? `until ${expiresAt.slice(0, 10)}` : 'with no end'}</span> : 'No gift now.'}</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="text-sm text-text-muted">
          Level
          <Select value={String(level)} onChange={(v) => setLevel(Number(v))} options={[1, 2, 3].map((n) => ({ value: String(n), label: `Level ${n}` }))} ariaLabel="Boost level" className="mt-1 w-32" />
        </div>
        <label className="text-sm text-text-muted">
          Days, empty for no end
          <Input value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} inputMode="numeric" className="mt-1 block w-40" />
        </label>
        <button type="button" disabled={busy} onClick={() => void save()} className={BTN_GOLD}>{busy ? 'Saving…' : 'Gift boost'}</button>
        {initialLevel ? <button type="button" disabled={busy} onClick={() => void save(0)} className={BTN}>Clear gift</button> : null}
      </div>
      {note ? <p className="mt-2 text-sm text-text-muted">{note}</p> : null}
    </section>
  );
}
