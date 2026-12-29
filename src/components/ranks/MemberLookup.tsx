'use client';

import { useCallback, useRef, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import DateTimePicker from '@/components/DateTimePicker';
import NumberInput from '@/components/NumberInput';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';

import { Btn, RANKS_API as API, type LaddersView } from './shared';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

interface MemberView {
  rsn: string;
  away: string | null;
  ladders: { id: string; name: string; kind: string; ranks: string[]; rank: string | null; next: string | null; standing: string; needs: { id: string; text: string; met: boolean | null }[]; slipped: string[]; misses: number }[];
  ticks: { id: string; label: string; on: boolean }[];
  counters: { key: string; label: string; value: number }[];
  gear: { id: string; label: string; result: 'yes' | 'no' | 'staff' | null; via: 'bank' | 'staff' | null; at: string | null; waiting: boolean }[];
}

/** Where one person stands: what their next rank still needs, staff checks, counters, gear and time away. */
export default function MemberLookup({ view }: { view: LaddersView }) {
  const [seatId, setSeatId] = useState('');
  const [m, setM] = useState<MemberView | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async (id: string) => {
    if (!id) return;
    const res = await clanFetch(`${API}/member?seatId=${id}`).catch(() => null);
    if (res?.ok) setM((await res.json()) as MemberView);
  }, []);

  async function set(body: object) {
    setMsg(null);
    const res = await clanFetch(`${API}/member`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ seatId: Number(seatId), ...body }) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string } | null;
    if (res?.ok) await load(seatId);
    else setMsg(out?.error ?? 'That didn’t save.');
  }

  return (
    <div className="space-y-4">
      <Select
        className="max-w-sm"
        value={seatId}
        placeholder="Pick a member…"
        searchable
        options={view.members.map((x) => ({ value: String(x.id), label: x.rank ? `${x.rsn} (${x.rank})` : x.rsn }))}
        onChange={(v) => {
          setSeatId(v);
          setM(null);
          void load(v);
        }}
      />
      {m && (
        <div className="space-y-4 rounded-xl border border-card-border bg-card-bg p-5">
          {m.ladders.map((l) => (
            <div key={l.id}>
              <p className="font-semibold">
                {l.name}: {l.rank ?? 'no rank'}
                {l.next ? <span className="text-text-muted">, next is {l.next}</span> : null}
                {l.misses > 0 && <span className="ml-2 text-xs text-amber-300">missed {l.misses} review{l.misses === 1 ? '' : 's'}</span>}
              </p>
              {l.kind === 'discord' && (
                <Select
                  className="mt-1 w-56"
                  value={l.rank ?? ''}
                  onChange={(v) => set({ set: 'rank', ladderId: l.id, rank: v || null })}
                  options={[{ value: '', label: 'No rank' }, ...l.ranks.map((r) => ({ value: r, label: r }))]}
                  ariaLabel="Set rank"
                />
              )}
              {l.needs.length > 0 && (
                <ul className="mt-1 text-sm">
                  {l.needs.map((n) => (
                    <li key={n.id} className={n.met === true ? 'text-text-muted line-through' : ''}>
                      {n.met === null ? '? ' : n.met ? '✓ ' : '○ '}
                      {n.text}
                    </li>
                  ))}
                </ul>
              )}
              {l.slipped.length > 0 && <p className="mt-1 text-xs text-amber-300">Not keeping it: {l.slipped.join(', ')}</p>}
            </div>
          ))}
          {m.ticks.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-text-muted">Staff checks</p>
              {m.ticks.map((t) => (
                <Checkbox key={t.id} checked={t.on} onChange={(on) => set({ set: 'tick', reqId: t.id, on })} label={t.label} />
              ))}
            </div>
          )}
          {m.gear.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-text-muted">Gear checks (only whether it passed: what’s in their bank stays theirs)</p>
              {m.gear.map((g) => (
                <div key={g.id} className="mb-1 flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-48">{g.label}</span>
                  <span className="text-text-muted">
                    {g.result
                      ? `${g.result === 'yes' ? 'Passed' : g.result === 'no' ? 'Not yet' : 'Needs a staff decision'}, ${g.via === 'bank' ? 'bank check' : 'set by staff'} ${new Date(g.at!).toLocaleDateString()}`
                      : g.waiting
                        ? 'Allowed, waiting for them to open their bank'
                        : 'Not checked'}
                  </span>
                  <Btn onClick={() => set({ set: 'gear', reqId: g.id, result: 'yes' })}>Passed (screenshot)</Btn>
                  <Btn onClick={() => set({ set: 'gear', reqId: g.id, result: 'no' })}>Not yet</Btn>
                  {g.result && <Btn onClick={() => set({ set: 'gear', reqId: g.id, result: null })}>Clear</Btn>}
                </div>
              ))}
            </div>
          )}
          {m.counters.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold text-text-muted">Counters</p>
              {m.counters.map((c) => (
                <CounterField key={c.key} label={c.label} value={c.value} onSave={(value) => set({ set: 'counter', key: c.key, value })} />
              ))}
            </div>
          )}
          <div className="max-w-xs">
            <p className="mb-1 text-xs font-semibold text-text-muted">Away until (they don’t have to keep their rank up while away)</p>
            <DateTimePicker value={m.away ?? ''} onChange={(iso) => set({ set: 'away', until: iso || null })} ariaLabel="Away until" />
            {m.away && (
              <button type="button" className="mt-1 text-xs text-text-muted hover:text-gold" onClick={() => set({ set: 'away', until: null })}>
                Back now
              </button>
            )}
          </div>
          {msg && <p className="text-xs text-red-400">{msg}</p>}
        </div>
      )}
    </div>
  );
}

function CounterField({ label, value, onSave }: { label: string; value: number; onSave: (v: number) => void }) {
  const [v, setV] = useState(value);
  // The latest typed value: onBlur fires right after the clamped onChange, before a re-render.
  const latest = useRef(value);
  return (
    <label className="mr-4 inline-flex items-center gap-2 text-sm">
      {label}
      <NumberInput className="w-24" min={0} max={1_000_000} value={v} onChange={(n) => {
          latest.current = n;
          setV(n);
        }}
        onBlur={() => latest.current !== value && onSave(latest.current)} aria-label={label} />
    </label>
  );
}
