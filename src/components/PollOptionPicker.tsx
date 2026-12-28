'use client';

import { useMemo, useState } from 'react';

import Input from '@/components/Input';
import { cleanOptionName, optionDetail, optionKey, optionLabel, type PollOption } from '@/lib/clanPolls';
import { metricKeys } from '@/lib/constants';
import { METRIC_GROUPS } from '@/lib/metricGroups';
import { competitionIconUrl, competitionImageUrl } from '@/lib/tileIcons';
import { MAX_WEEKLY_METRIC_KEYS } from '@/lib/weeklyMetricInput';

export interface Metric {
  type: string;
  metric: string;
  label: string;
}
export interface Run {
  id: number;
  title: string;
  kind: string;
}
/** An option as picked here. The label is only an earlier competition's name; the server writes its own. */
export interface Pick {
  type: string;
  metric: string;
  label?: string;
  name?: string;
}

export const pickKey = (p: Pick) => optionKey(p as PollOption);
const nameOf = (p: Pick) => optionLabel(p as PollOption);

type Tab = 'boss' | 'skill' | 'run';

function pictureOf(p: Pick): string | null {
  if (p.type === 'run') return null;
  return p.type === 'boss' ? competitionImageUrl('boss', metricKeys(p.metric)[0]) : competitionIconUrl(p.type, p.metric);
}

function Picture({ p, className }: { p: Pick; className: string }) {
  const src = pictureOf(p);
  // Skill icons are drawn dark: a lighter tile behind them.
  const tile = p.type === 'boss' ? '' : 'rounded-md bg-white/[0.14] p-1';
  // eslint-disable-next-line @next/next/no-img-element -- cached game art
  return src ? <img src={src} alt="" loading="lazy" className={`object-contain ${tile} ${className}`} /> : <span aria-hidden className={className} />;
}

/**
 * The things a competition can be, as pictures to press: bosses, skills and the clan's earlier
 * competitions. What is pressed goes in as one option each, or together as one named option;
 * ready-made sets ("DT2 bosses") go in with a press of their own.
 */
export default function PollOptionPicker({ metrics, runs, value, onChange, max }: { metrics: Metric[]; runs: Run[]; value: Pick[]; onChange: (v: Pick[]) => void; max: number }) {
  const all = useMemo<(Pick & { name: string; tab: Tab })[]>(
    () => [
      ...metrics.map((m) => ({ type: m.type, metric: m.metric, name: m.label, tab: (m.type === 'boss' ? 'boss' : 'skill') as Tab })),
      ...runs.map((r) => ({ type: 'run', metric: String(r.id), label: r.title, name: r.title, tab: 'run' as Tab })),
    ],
    [metrics, runs],
  );
  const tabs = ([['boss', 'Bosses'], ['skill', 'Skills'], ['run', 'Run one again']] as [Tab, string][]).filter(([t]) => all.some((o) => o.tab === t));
  const [picked, setPicked] = useState<Tab | null>(null);
  const tab = picked ?? tabs[0]?.[0] ?? 'boss';
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState<Pick[]>([]);
  const [bundle, setBundle] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);

  const taken = new Set(value.map(pickKey));
  const selKeys = new Set(sel.map(pickKey));
  const room = max - value.length;
  const q = query.trim().toLowerCase();
  const shown = all.filter((o) => o.tab === tab && (!q || o.name.toLowerCase().includes(q)));
  const groups = METRIC_GROUPS.filter((g) => g.type === tab && all.some((o) => o.type === g.type) && (!q || [g.label, ...(g.keywords ?? [])].some((w) => w.toLowerCase().includes(q))));

  const add = (list: Pick[]) => {
    const fresh = list.filter((p) => !taken.has(pickKey(p))).slice(0, room);
    if (fresh.length) onChange([...value, ...fresh]);
    setSel([]);
    setBundle('');
  };
  const press = (o: Pick) => setSel(selKeys.has(pickKey(o)) ? sel.filter((x) => pickKey(x) !== pickKey(o)) : [...sel, { type: o.type, metric: o.metric, ...(o.label ? { label: o.label } : {}) }]);

  // Together: one kind only, and no more than one competition can add up.
  const keys = [...new Set(sel.flatMap((p) => metricKeys(p.metric)))];
  const oneKind = sel.length > 1 && sel.every((p) => p.type === sel[0].type) && (sel[0].type === 'boss' || sel[0].type === 'skill');
  const together = oneKind && keys.length <= MAX_WEEKLY_METRIC_KEYS ? { type: sel[0].type, metric: keys.join(',') } : null;
  const togetherTaken = !!together && taken.has(pickKey(together));

  const move = (i: number, by: number) => {
    const next = [...value];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x);
    onChange(next);
  };
  const rename = (p: Pick, name: string | null) => {
    onChange(value.map((x) => (pickKey(x) === pickKey(p) ? { ...x, name: name ?? undefined } : x)));
    setRenaming(null);
  };

  const quiet = 'min-h-11 px-2 text-sm text-text-muted hover:text-gold disabled:opacity-30';
  return (
    <div className="space-y-3">
      {value.length > 0 && (
        <ol className="divide-y divide-card-border rounded-xl border border-card-border bg-brown-dark">
          {value.map((p, i) => {
            const detail = optionDetail(p as PollOption);
            const k = pickKey(p);
            return (
              <li key={k} className="flex flex-wrap items-center gap-x-3 px-3 py-1.5">
                <Picture p={p} className="h-10 w-10 shrink-0" />
                {renaming === k ? (
                  <RenameField initial={nameOf(p)} onDone={(n) => rename(p, n)} />
                ) : (
                  <>
                    <span className="min-w-0 flex-1 basis-40 py-1">
                      <span className="block break-words text-[15px] font-semibold">{nameOf(p)}</span>
                      {detail && <span className="block text-[13px] text-text-muted">{detail}</span>}
                    </span>
                    <span className="flex items-center">
                      <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${nameOf(p)} up`} className={quiet}>
                        ↑
                      </button>
                      <button type="button" onClick={() => move(i, 1)} disabled={i === value.length - 1} aria-label={`Move ${nameOf(p)} down`} className={quiet}>
                        ↓
                      </button>
                      <button type="button" onClick={() => setRenaming(k)} aria-label={`Rename ${nameOf(p)}`} className={quiet}>
                        Rename
                      </button>
                      <button type="button" onClick={() => onChange(value.filter((x) => pickKey(x) !== k))} aria-label={`Remove ${nameOf(p)}`} className={quiet}>
                        Remove
                      </button>
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {room > 0 && (
        <div className="rounded-xl border border-card-border p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="What to pick from" className="flex gap-1 rounded-lg bg-brown-dark p-1">
              {tabs.map(([t, label]) => (
                <button key={t} type="button" aria-pressed={tab === t} onClick={() => setPicked(t)} className={`min-h-10 rounded-md px-3 text-sm ${tab === t ? 'bg-gold/15 font-semibold text-gold-light' : 'text-text-muted hover:text-gold'}`}>
                  {label}
                </button>
              ))}
            </div>
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search what to pick" className="min-w-40 flex-1" />
          </div>

          {groups.length > 0 && (
            <div className="mt-3">
              <p className="mb-1.5 text-[13px] text-text-muted">Ready-made, each one option</p>
              <div className="flex flex-wrap gap-2">
                {groups.map((g) => {
                  const on = taken.has(pickKey(g));
                  return (
                    <button key={g.label} type="button" disabled={on} onClick={() => add([{ type: g.type, metric: g.metric }])} className="min-h-10 rounded-lg border border-card-border bg-card-bg px-3 text-sm hover:border-gold/60 disabled:opacity-50">
                      {g.label}
                      {on ? ' ✓' : ''}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <ul className={`mt-3 grid max-h-80 gap-2 overflow-y-auto pr-1 ${tab === 'run' ? 'sm:grid-cols-2' : 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-5'}`}>
            {shown.map((o) => {
              const on = selKeys.has(pickKey(o));
              const used = taken.has(pickKey(o));
              return (
                <li key={pickKey(o)}>
                  <button
                    type="button"
                    aria-pressed={on}
                    disabled={used}
                    onClick={() => press(o)}
                    className={`flex h-full w-full rounded-lg border p-2 text-[13px] leading-tight disabled:opacity-40 ${tab === 'run' ? 'min-h-11 items-center text-left' : 'flex-col items-center gap-1.5 text-center'} ${on ? 'border-gold bg-gold/10 text-gold-light' : 'border-card-border bg-brown-dark hover:border-gold/60'}`}
                  >
                    {tab !== 'run' && <Picture p={o} className={tab === 'boss' ? 'h-14 w-full' : 'h-10 w-10'} />}
                    <span className="min-w-0 break-words">{o.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {shown.length === 0 && groups.length === 0 && <p className="mt-3 text-sm text-text-muted">Nothing here is called that.</p>}

          {sel.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-card-border pt-3">
              <button type="button" onClick={() => add(sel)} className="min-h-11 rounded-lg bg-gold px-4 text-sm font-semibold text-brown-dark">
                {sel.length === 1 ? 'Add 1 option' : `Add as ${Math.min(sel.length, room)} options`}
              </button>
              {together && !togetherTaken && (
                <>
                  <span className="text-sm text-text-muted">or</span>
                  <Input value={bundle} maxLength={55} onChange={(e) => setBundle(e.target.value)} placeholder={optionLabel(together as PollOption)} aria-label="Name for them together" className="min-w-44 flex-1" />
                  <button type="button" onClick={() => add([{ ...together, name: cleanOptionName(bundle) ?? undefined }])} className="min-h-11 rounded-lg border border-gold/60 px-4 text-sm font-semibold text-gold-light hover:bg-gold/10">
                    Bundle into one
                  </button>
                </>
              )}
              <button type="button" onClick={() => setSel([])} className={quiet}>
                Clear
              </button>
              {oneKind && !together && <p className="w-full text-[13px] text-text-muted">One option counts up to {MAX_WEEKLY_METRIC_KEYS} together (a raid in any mode is 2).</p>}
            </div>
          )}
        </div>
      )}
      {room <= 0 && <p className="text-[13px] text-text-muted">That’s all {max}. Remove one to add another.</p>}
    </div>
  );
}

function RenameField({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const [name, setName] = useState(initial);
  const save = () => onDone(cleanOptionName(name));
  return (
    <span className="flex flex-1 flex-wrap items-center gap-2 py-1">
      <Input
        autoFocus
        value={name}
        maxLength={55}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            save();
          }
        }}
        aria-label="Name for this option"
        className="min-w-40 flex-1"
      />
      <button type="button" onClick={save} className="min-h-11 text-sm font-semibold text-gold hover:text-gold-light">
        Save
      </button>
      <button type="button" onClick={() => onDone(null)} className="min-h-11 text-sm text-text-muted hover:text-gold">
        Use the usual name
      </button>
    </span>
  );
}
