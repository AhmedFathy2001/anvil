'use client';

import { useMemo, useState } from 'react';

import Checkbox from '@/components/Checkbox';
import Input from '@/components/Input';
import PollHuntBuilder, { huntFormOf, huntKindOf } from '@/components/PollHuntBuilder';
import { LengthField } from '@/components/PollSetupFields';
import { DEFAULT_RUN_COUNT, RunCountFields, runCountPayload, type RunCountValue } from '@/components/weekly/RunCountFields';
import { HuntPrizesField } from '@/components/weekly/HuntFields';
import { huntPayload, type HuntFormValue } from '@/lib/huntForm';
import type { HuntConfig } from '@/lib/itemHunt';
import { nextPluginPending } from '@/lib/pluginFeatureGate';
import { runOfMetric } from '@/lib/runCount';
import { becomes, cleanOptionName, kindOf, type PollSetup, type WeeklyKind, optionDetail, optionKey, optionLabel, type OptionSetup, type PollOption } from '@/lib/clanPolls';
import { BOSSES, metricKeys } from '@/lib/constants';
import { METRIC_GROUPS } from '@/lib/metricGroups';
import { competitionIconUrl, competitionImageUrl, itemIconUrl } from '@/lib/tileIcons';
import { MAX_WEEKLY_METRIC_KEYS } from '@/lib/weeklyMetricInput';

export interface Metric {
  type: string;
  metric: string;
  label: string;
}
export interface Run {
  weekly: WeeklyKind | null;
  id: number;
  title: string;
  kind: string;
  hunt?: HuntConfig;
}
/** An option as picked here. The label is only an earlier competition's name; the server writes its own. */
export interface Pick {
  type: string;
  metric: string;
  label?: string;
  name?: string;
  about?: string;
  /** type 'hunt': its rules, as the event form posts them or as the server keeps them. */
  hunt?: object;
  /** The builder's own value, while the page is open. Never sent. */
  form?: HuntFormValue;
  setup?: OptionSetup;
  /** 'run' only: which kind of weekly it was. */
  kind?: WeeklyKind;
}

/** Options as the server takes them: a hunt goes the way the event form sends one, wherever it came from. */
export const picksToSend = (picks: Pick[]) => picks.map(({ form: _form, ...p }) => (p.type === 'hunt' ? { ...p, hunt: huntPayload(huntFormOf({ ...p, form: _form })) } : p));

export const pickKey = (p: Pick) => optionKey(p as PollOption);
const nameOf = (p: Pick) => optionLabel(p as PollOption);

/** The boss whose waves this can count instead of kills. Run reports come with the next plugin (lib/pluginFeatureGate): until it is out, kills only. */
const runFor = (p: Pick) => (nextPluginPending() ? null : runOfMetric(p.type, p.metric));

type Tab = 'boss' | 'skill' | 'rush' | 'hunt' | 'run';

function pictureOf(p: Pick): string | null {
  if (p.type === 'run') return null;
  if (p.type === 'hunt') {
    const form = huntFormOf(p);
    const boss = form.rule === 'rush' ? form.rush.targets.map((t) => BOSSES.find((b) => b.label === t)?.key).find(Boolean) : null;
    return boss ? competitionImageUrl('boss', boss) : form.items[0] ? itemIconUrl(form.items[0].id) : null;
  }
  return p.type === 'boss' ? competitionImageUrl('boss', metricKeys(p.metric)[0]) : competitionIconUrl(p.type, p.metric);
}

function Picture({ p, className }: { p: Pick; className: string }) {
  const src = pictureOf(p);
  // Skill icons are drawn dark: a lighter tile behind them.
  const tile = p.type === 'boss' || p.type === 'hunt' ? '' : 'rounded-md bg-white/[0.14] p-1';
  // eslint-disable-next-line @next/next/no-img-element -- cached game art
  return src ? <img src={src} alt="" loading="lazy" className={`object-contain ${tile} ${className}`} /> : <span aria-hidden className={className} />;
}

/**
 * The things a competition can be, as pictures to press: bosses, skills and the clan's earlier
 * competitions. What is pressed goes in as one option each, or together as one named option;
 * ready-made sets ("DT2 bosses") go in with a press of their own. A Boss Rush or an item hunt is set up
 * right here, as in the event form.
 */
export default function PollOptionPicker({ metrics, runs, types, money = false, value, onChange, max, only, setup, locked }: { /** Offer one kind of weekly alone. */ only?: WeeklyKind; /** The event the winner becomes: each option then says what it would be. */ setup?: PollSetup | null; /** People have voted: what's here stays, and only its name (where it can change) and its own settings do. */ locked?: { rename: boolean }; metrics: Metric[]; runs: Run[]; /** What this clan may run, 'rush' and 'hunt' included. */ types: string[]; /** May set prizes. */ money?: boolean; value: Pick[]; onChange: (v: Pick[]) => void; max: number }) {
  const all = useMemo<(Pick & { name: string; tab: Tab })[]>(
    () => [
      ...metrics.map((m) => ({ type: m.type, metric: m.metric, name: m.label, tab: (m.type === 'boss' ? 'boss' : 'skill') as Tab })),
      ...runs.map((r) => ({ type: 'run', metric: String(r.id), label: r.title, kind: r.weekly ?? undefined, name: r.title, tab: 'run' as Tab })),
    ]
      .filter((o) => !only || kindOf(o) === only)
      .sort((a, b) => (a.tab === 'boss' && b.tab === 'boss' ? a.name.localeCompare(b.name) : 0)),
    [metrics, runs, only],
  );
  const tabs = ([['boss', 'Bosses'], ['skill', 'Skills'], ['rush', 'Boss Rush'], ['hunt', 'Item hunt'], ['run', 'Run one again']] as [Tab, string][]).filter(([t]) => (t === 'rush' || t === 'hunt' ? types.includes(t) && (!only || only === t) : all.some((o) => o.tab === t)));
  const [picked, setPicked] = useState<Tab | null>(null);
  const tab = picked ?? tabs[0]?.[0] ?? 'boss';
  const [query, setQuery] = useState('');
  const [sel, setSel] = useState<Pick[]>([]);
  const [bundle, setBundle] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  // Remade empty after each one goes in.
  const [built, setBuilt] = useState(0);
  const building = tab === 'rush' || tab === 'hunt';

  const taken = new Set(value.map(pickKey));
  const selKeys = new Set(sel.map(pickKey));
  const room = max - value.length;
  const q = query.trim().toLowerCase();
  const shown = all.filter((o) => o.tab === tab && (!q || o.name.toLowerCase().includes(q)));
  const groups = METRIC_GROUPS.filter((g) => g.type === tab && all.some((o) => o.type === g.type) && (!q || [g.label, ...(g.keywords ?? [])].some((w) => w.toLowerCase().includes(q))));

  const add = (list: Pick[]) => {
    const fresh = list.filter((p) => !taken.has(pickKey(p))).slice(0, room);
    if (fresh.length) onChange([...value, ...fresh]);
    // Doom's kills or its waves: asked as it goes in, not found later.
    const asks = fresh.find(runFor);
    if (asks) setOpen(pickKey(asks));
    setSel([]);
    setBundle('');
  };
  const press = (o: Pick) => setSel(selKeys.has(pickKey(o)) ? sel.filter((x) => pickKey(x) !== pickKey(o)) : [...sel, { type: o.type, metric: o.metric, ...(o.label ? { label: o.label } : {}), ...(o.kind ? { kind: o.kind } : {}) }]);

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

  const change = (p: Pick, next: Pick) => onChange(value.map((x) => (pickKey(x) === pickKey(p) ? next : x)));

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
                      {runFor(p) && !p.setup?.runCount && <span className="block text-[13px] text-text-muted">Counts kills, not waves</span>}
                      {setup && <span className="block text-[13px] text-text-muted">{becomes(p as PollOption, setup)}</span>}
                    </span>
                    <span className="flex items-center">
                      {!locked && (
                        <>
                      <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${nameOf(p)} up`} className={quiet}>
                        ↑
                      </button>
                      <button type="button" onClick={() => move(i, 1)} disabled={i === value.length - 1} aria-label={`Move ${nameOf(p)} down`} className={quiet}>
                        ↓
                      </button>
                        </>
                      )}
                      <button type="button" aria-expanded={open === k} onClick={() => setOpen(open === k ? null : k)} aria-label={`Set up ${nameOf(p)}`} className={`${quiet} ${open === k ? 'text-gold' : ''}`}>
                        {open === k ? 'Close' : 'Set up'}
                      </button>
                      {(!locked || locked.rename) && (
                        <button type="button" onClick={() => setRenaming(k)} aria-label={`Rename ${nameOf(p)}`} className={quiet}>
                          Rename
                        </button>
                      )}
                      {!locked && <button type="button" onClick={() => onChange(value.filter((x) => pickKey(x) !== k))} aria-label={`Remove ${nameOf(p)}`} className={quiet}>
                        Remove
                      </button>}
                    </span>
                  </>
                )}
                {open === k && (
                  <div className="mb-3 w-full border-t border-card-border pt-3">
                    <OptionSetupFields p={p} money={money} onChange={(setup) => change(p, { ...p, setup })} />
                    {p.type === 'hunt' && !locked && (
                      <div className="mt-4 border-t border-card-border pt-4">
                        <PollHuntBuilder
                          kind={huntKindOf(p)}
                          runs={runs}
                          editing={p}
                          onDone={(next) => {
                            change(p, next);
                            setOpen(null);
                          }}
                          onCancel={() => setOpen(null)}
                        />
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {!locked && room > 0 && (
        <div className="rounded-xl border border-card-border p-3">
          <div className="flex flex-wrap items-center gap-2">
            {tabs.length > 1 && <div role="group" aria-label="What to pick from" className="flex flex-wrap gap-1 rounded-lg bg-brown-dark p-1">
              {tabs.map(([t, label]) => (
                <button key={t} type="button" aria-pressed={tab === t} onClick={() => setPicked(t)} className={`min-h-10 rounded-md px-3 text-sm ${tab === t ? 'bg-gold/15 font-semibold text-gold-light' : 'text-text-muted hover:text-gold'}`}>
                  {label}
                </button>
              ))}
            </div>}
            {!building && <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search what to pick" className="min-w-40 flex-1" />}
          </div>

          {building && (
            <div className="mt-4">
              <PollHuntBuilder
                key={`${tab}${built}`}
                kind={tab}
                runs={runs}
                onDone={(p) => {
                  onChange([...value, p]);
                  setBuilt(built + 1);
                }}
              />
            </div>
          )}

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

          {!building && <ul className={`mt-3 grid max-h-80 gap-2 overflow-y-auto pr-1 ${tab === 'run' ? 'sm:grid-cols-2' : 'grid-cols-3 sm:grid-cols-4 lg:grid-cols-5'}`}>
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
          </ul>}
          {!building && shown.length === 0 && groups.length === 0 && <p className="mt-3 text-sm text-text-muted">Nothing here is called that.</p>}

          {!building && sel.length > 0 && (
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
      {!locked && room <= 0 && <p className="text-[13px] text-text-muted">That’s all {max}. Remove one to add another.</p>}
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

/** What this option does differently from the rest of the poll. */
function OptionSetupFields({ p, money, onChange }: { p: Pick; money: boolean; onChange: (s: OptionSetup | undefined) => void }) {
  const s = p.setup ?? {};
  const set = (patch: Partial<OptionSetup>) => {
    const next = Object.fromEntries(Object.entries({ ...s, ...patch }).filter(([, v]) => v !== undefined)) as OptionSetup;
    onChange(Object.keys(next).length ? next : undefined);
  };
  const run = runFor(p);
  const counted: RunCountValue = s.runCount ? { by: s.runCount.by, from: s.runCount.from ?? 1, upTo: s.runCount.by === 'waves' ? (s.runCount.upTo ?? null) : null, ...(s.runCount.by === 'waves' ? { min: s.runCount.min, bonus: s.runCount.bonus } : {}) } : DEFAULT_RUN_COUNT;
  return (
    <div className="space-y-3">
      {run && <RunCountFields run={run} value={counted} onChange={(v) => set({ runCount: runCountPayload(v) ?? undefined })} />}
      <div className="flex flex-wrap items-center gap-3">
        <Checkbox checked={!!s.hours} onChange={(on) => set({ hours: on ? 168 : undefined })} label="Its own length" />
        {!!s.hours && <LengthField hours={s.hours} onChange={(hours) => set({ hours })} label={`How long ${nameOf(p)} runs`} />}
      </div>
      {p.type === 'run' && <p className="text-[13px] text-text-muted">It runs again with its own targets, points and settings. Its prizes and fee come along only when a treasurer or admin starts the poll.</p>}
      {p.type !== 'run' && money && (
        <>
          <Checkbox checked={!!s.prizes} onChange={(on) => set({ prizes: on ? [0] : undefined })} label="Its own prizes" />
          {s.prizes && <HuntPrizesField places={s.prizes} onChange={(prizes) => set({ prizes })} />}
        </>
      )}
    </div>
  );
}
