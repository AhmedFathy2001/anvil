'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';

import Input from '@/components/Input';
import NumberInput from '@/components/NumberInput';
import Select, { type SelectOption } from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import { cleanReq, type GearLine, type GearSpec, type Needs, type Req, type ReqGroup, type ReqType } from '@/lib/rankLadders';

import { Btn, Fold, LinkBtn, newId, RANKS_API as API, type LaddersView } from './shared';

const TYPE_LABEL: Record<ReqType, string> = {
  total: 'Total level',
  level: 'A skill level',
  days: 'Time in the clan',
  points: 'Clan points',
  events: 'Clan events played',
  kc: 'Boss kills',
  xp: 'Skill xp',
  ehp: 'EHP',
  ehb: 'EHB',
  xpGained: 'Xp gained lately',
  ehpGained: 'EHP gained lately',
  ehbGained: 'EHB gained lately',
  clogSlots: 'Collection log slots',
  clogItem: 'An item in the collection log',
  streak: 'Active weeks in a row',
  wins: 'Event wins',
  pb: 'A personal best',
  gear: 'Gear in their bank',
  splits: 'Drops split with others',
  counter: 'Something staff count',
  staff: 'Something staff check',
};
const TYPE_OPTIONS: SelectOption[] = (Object.keys(TYPE_LABEL) as ReqType[]).map((t) => ({ value: t, label: TYPE_LABEL[t] }));
const SPLIT_KEY_OPTIONS: SelectOption[] = [
  { value: 'given', label: 'drops split' },
  { value: 'gp', label: 'gp given (drops the plugin saw)' },
  { value: 'got', label: 'splits received' },
];
const WINDOW_OPTIONS: SelectOption[] = [7, 14, 30, 60, 90, 180, 365].map((d) => ({ value: String(d), label: `the last ${d} days` }));
const EVER_OPTIONS: SelectOption[] = [{ value: '0', label: 'all time' }, ...WINDOW_OPTIONS];

function newReq(type: ReqType): Req {
  const r: Req = { id: newId(), type, n: 1 };
  if (type === 'level') Object.assign(r, { key: 'attack', n: 70 });
  if (type === 'xp') Object.assign(r, { key: 'attack', n: 1_000_000 });
  if (type === 'kc') Object.assign(r, { key: '', n: 50 });
  if (type === 'total') r.n = 1500;
  if (type === 'ehp' || type === 'ehb') r.n = 100;
  if (type === 'xpGained') Object.assign(r, { n: 1_000_000, days: 30 });
  if (type === 'ehpGained' || type === 'ehbGained') Object.assign(r, { n: 10, days: 30 });
  if (type === 'clogSlots') r.n = 300;
  if (type === 'days') r.n = 30;
  if (type === 'streak') r.n = 4;
  if (type === 'events') Object.assign(r, { n: 2, days: 30 });
  if (type === 'pb') Object.assign(r, { key: '', n: 120, teamSize: 0 });
  if (type === 'staff') r.label = '';
  if (type === 'counter') Object.assign(r, { key: '', label: '', n: 5 });
  if (type === 'gear') Object.assign(r, { label: 'Gear check', gear: { lines: [], allowMissing: 0, beyond: 'staff' } });
  if (type === 'points') r.n = 100;
  if (type === 'splits') Object.assign(r, { key: 'given', n: 5, days: 0 });
  return r;
}

/** A line that would be dropped on save because something in it is still empty, in words. */
export function unfinished(reqs: Req[]): string | null {
  const bad = reqs.find((r) => cleanReq(r) === null || r.gear?.lines.some((l) => !l.options.length || !l.slot.trim()));
  return bad ? `“${TYPE_LABEL[bad.type]}” isn’t filled in yet. Finish it or remove it.` : null;
}

/** What someone needs: every line here, plus any "2 of these" choices, folded away until used. */
export function NeedsEditor({ needs, view, onChange }: { needs: Needs; view: LaddersView; onChange: (n: Needs) => void }) {
  const groups = needs.any.map((g, gi) => (
    <GroupEditor
      key={gi}
      group={g}
      view={view}
      onChange={(next) => onChange({ ...needs, any: needs.any.map((x, i) => (i === gi ? next : x)) })}
      onRemove={() => onChange({ ...needs, any: needs.any.filter((_, i) => i !== gi) })}
    />
  ));
  const add = needs.any.length < 5 && <LinkBtn onClick={() => onChange({ ...needs, any: [...needs.any, { need: 1, of: [] }] })}>+ Add a choice, like “any 2 of these”</LinkBtn>;
  return (
    <div>
      <ReqList reqs={needs.all} view={view} onChange={(all) => onChange({ ...needs, all })} />
      {groups.length > 0 ? (
        <div className="mt-3 space-y-3">
          {groups}
          {add}
        </div>
      ) : (
        <div className="mt-1">
          <Fold title="More settings">{add}</Fold>
        </div>
      )}
    </div>
  );
}

function GroupEditor({ group, view, onChange, onRemove }: { group: ReqGroup; view: LaddersView; onChange: (g: ReqGroup) => void; onRemove: () => void }) {
  return (
    <div className="rounded-lg border border-dashed border-card-border p-3">
      <div className="mb-1 flex items-center gap-2 text-sm">
        Any
        <Select
          className="w-20"
          value={String(Math.min(group.need, Math.max(1, group.of.length)))}
          onChange={(v) => onChange({ ...group, need: Number(v) })}
          options={Array.from({ length: Math.max(1, group.of.length) }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
          ariaLabel="How many of these"
        />
        of these
        <span className="ml-auto">
          <RemoveX label="Remove this choice" onClick={onRemove} />
        </span>
      </div>
      <ReqList reqs={group.of} view={view} onChange={(of) => onChange({ need: Math.min(group.need, Math.max(1, of.length)), of })} />
    </div>
  );
}

function RemoveX({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-base text-text-muted hover:text-accent-red max-sm:h-10 max-sm:w-10">
      ×
    </button>
  );
}

export function ReqList({ reqs, view, onChange }: { reqs: Req[]; view: LaddersView; onChange: (r: Req[]) => void }) {
  return (
    <div>
      {reqs.map((r) => (
        <ReqEditor key={r.id} req={r} view={view} onChange={(next) => onChange(reqs.map((x) => (x.id === r.id ? next : x)))} onRemove={() => onChange(reqs.filter((x) => x.id !== r.id))} />
      ))}
      <Select className="mt-2.5 w-full max-w-72" value="" placeholder="+ Add something they need" options={TYPE_OPTIONS} searchable onChange={(v) => onChange([...reqs, newReq(v as ReqType)])} ariaLabel="Add something they need" />
    </div>
  );
}

/** One need, written as the sentence it is, with the numbers in boxes. */
function ReqEditor({ req, view, onChange, onRemove }: { req: Req; view: LaddersView; onChange: (r: Req) => void; onRemove: () => void }) {
  const p = (x: Partial<Req>) => onChange({ ...req, ...x });
  const skills = useMemo(() => view.metrics.skills.map((s) => ({ value: s.key, label: s.label })), [view.metrics.skills]);
  const bosses = useMemo(() => view.metrics.bosses.map((s) => ({ value: s.key, label: s.label })), [view.metrics.bosses]);
  const num = (label: string, w = 'w-24') => <NumberInput className={w} min={0} value={req.n} onChange={(v) => p({ n: Math.max(0, Math.round(v || 0)) })} aria-label={label} />;
  const over = (options: SelectOption[], d: number) => <Select className="w-40" value={String(req.days ?? d)} onChange={(v) => p({ days: Number(v) })} options={options} ariaLabel="Counted over" />;
  const skill = <Select className="w-40" value={req.key ?? ''} onChange={(key) => p({ key })} options={skills} searchable ariaLabel="Skill" />;

  const sentence: Record<ReqType, () => ReactNode> = {
    total: () => <>Total level {num('Total level')} or more</>,
    level: () => <>{skill} level {num('Level', 'w-20')} or more</>,
    xp: () => <>{num('Xp', 'w-36')} xp in {skill}</>,
    kc: () => <>{num('Kills')} kills of <Select className="w-52" value={req.key ?? ''} onChange={(key) => p({ key })} options={bosses} searchable ariaLabel="Boss" placeholder="Pick a boss" /></>,
    ehp: () => <>{num('EHP')} EHP</>,
    ehb: () => <>{num('EHB')} EHB</>,
    xpGained: () => <>{num('Xp gained', 'w-36')} xp gained in {over(WINDOW_OPTIONS, 30)}</>,
    ehpGained: () => <>{num('EHP gained')} EHP gained in {over(WINDOW_OPTIONS, 30)}</>,
    ehbGained: () => <>{num('EHB gained')} EHB gained in {over(WINDOW_OPTIONS, 30)}</>,
    clogSlots: () => <>{num('Collection log slots')} collection log slots</>,
    clogItem: () => <>Has <ClogItemPicker req={req} onChange={onChange} /> in the collection log</>,
    days: () => <>In the clan for {num('Days in the clan')} days</>,
    streak: () => <>Active {num('Weeks in a row', 'w-20')} weeks in a row</>,
    events: () => <>Played {num('Clan events', 'w-20')} clan events in {over(EVER_OPTIONS, 0)}</>,
    wins: () => <>Won {num('Event wins', 'w-20')} clan events</>,
    pb: () => (
      <>
        <Input className="w-44" value={req.key ?? ''} placeholder="Activity, e.g. Vorkath" onChange={(e) => p({ key: e.target.value })} aria-label="Activity" /> under{' '}
        <NumberInput className="w-20" min={0} value={Math.floor(req.n / 60)} onChange={(v) => p({ n: Math.max(0, Math.round(v || 0)) * 60 + (req.n % 60) })} aria-label="Minutes" /> min{' '}
        <NumberInput className="w-20" min={0} max={59} value={req.n % 60} onChange={(v) => p({ n: Math.floor(req.n / 60) * 60 + Math.min(59, Math.max(0, Math.round(v || 0))) })} aria-label="Seconds" /> s
        <Select className="w-32" value={String(req.teamSize ?? 0)} onChange={(v) => p({ teamSize: Number(v) })} options={[{ value: '0', label: 'Any team' }, { value: '1', label: 'Solo' }, ...[2, 3, 4, 5].map((n) => ({ value: String(n), label: `Team of ${n}` }))]} ariaLabel="Team size" />
      </>
    ),
    staff: () => <>You check: <Input className="w-60" value={req.label ?? ''} maxLength={80} placeholder="e.g. has led a raid" onChange={(e) => p({ label: e.target.value })} aria-label="What staff check" /></>,
    counter: () => (
      <>
        {num('How many', 'w-20')}{' '}
        <Input
          className="w-48"
          value={req.label ?? ''}
          maxLength={80}
          placeholder="e.g. masses hosted"
          onChange={(e) => p({ label: e.target.value, key: e.target.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) })}
          aria-label="What staff count"
        />{' '}
        (staff keep count)
      </>
    ),
    points: () => (
      <>
        {num('Clan points')} clan points in the last {view.points.windowDays} days
        {!view.points.on && <span className="basis-full text-[12.5px] text-gold">Clan points are off, so nobody has any. Turn them on under Points.</span>}
      </>
    ),
    splits: () => (
      <>
        {num('Splits', req.key === 'gp' ? 'w-36' : 'w-24')}
        <Select className="w-56" value={req.key ?? 'given'} onChange={(key) => p({ key })} options={SPLIT_KEY_OPTIONS} ariaLabel="What counts" /> in {over(EVER_OPTIONS, 0)}
      </>
    ),
    gear: () => <GearEditor req={req} view={view} onChange={onChange} />,
  };
  return (
    <div className="flex items-start gap-2 border-b border-card-border-soft py-1.5 text-sm">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{sentence[req.type]()}</div>
      <RemoveX label={`Remove ${TYPE_LABEL[req.type]}`} onClick={onRemove} />
    </div>
  );
}

const RULE_OPTIONS: SelectOption[] = [
  { value: 'must', label: 'Must have' },
  { value: 'can_miss', label: 'Can be missing' },
  { value: 'staff', label: 'Staff decide' },
];

function GearEditor({ req, view, onChange }: { req: Req; view: LaddersView; onChange: (r: Req) => void }) {
  const gear: GearSpec = req.gear ?? { lines: [], allowMissing: 0, beyond: 'staff' };
  const [names, setNames] = useState<Record<number, string>>(view.gearNames);
  const g = (x: Partial<GearSpec>) => onChange({ ...req, gear: { ...gear, ...x } });
  const line = (i: number, x: Partial<GearLine>) => g({ lines: gear.lines.map((l, j) => (j === i ? { ...l, ...x } : l)) });
  const canMiss = gear.lines.filter((l) => l.rule === 'can_miss').length;
  return (
    <div className="w-full space-y-2 rounded-lg border border-card-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-56" value={req.label ?? ''} maxLength={80} placeholder="e.g. Raid-ready melee" onChange={(e) => onChange({ ...req, label: e.target.value })} aria-label="Name of the gear check" />
        <Select
          className="w-56"
          value=""
          placeholder="Start from a preset…"
          options={view.gearPresets.map((p) => ({ value: p.key, label: p.label }))}
          onChange={(v) => {
            const p = view.gearPresets.find((x) => x.key === v);
            if (p) onChange({ ...req, label: p.label, gear: p.gear });
          }}
        />
      </div>
      {gear.lines.map((l, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2 border-t border-card-border pt-2">
          <Input className="w-32" value={l.slot} maxLength={40} onChange={(e) => line(i, { slot: e.target.value })} aria-label="Line" />
          <span className="flex flex-1 flex-wrap items-center gap-1">
            {l.options.map((id, k) => (
              <span key={id} className="inline-flex items-center gap-1">
                {k > 0 && <span className="text-xs text-text-muted">or</span>}
                <button
                  type="button"
                  className="rounded-full border border-gold/40 bg-gold/10 px-2 py-0.5 text-xs text-gold hover:bg-gold/20"
                  onClick={() => line(i, { options: l.options.filter((x) => x !== id) })}
                  aria-label={`Remove ${names[id] ?? id}`}
                >
                  {names[id] ?? `Item ${id}`} ✕
                </button>
              </span>
            ))}
            {l.options.length < 12 && (
              <GearItemSearch
                onPick={(it) => {
                  setNames({ ...names, [it.id]: it.name });
                  if (!l.options.includes(it.id)) line(i, { options: [...l.options, it.id] });
                }}
              />
            )}
          </span>
          <Select className="w-40" value={l.rule} onChange={(v) => line(i, { rule: v as GearLine['rule'] })} options={RULE_OPTIONS} ariaLabel="If it’s missing" />
          <button type="button" onClick={() => g({ lines: gear.lines.filter((_, j) => j !== i) })} className="text-xs text-text-muted hover:text-red-400" aria-label="Remove line">
            ✕
          </button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 border-t border-card-border pt-2 text-xs text-text-muted">
        <Btn onClick={() => g({ lines: [...gear.lines, { slot: `Line ${gear.lines.length + 1}`, options: [], rule: 'must' }] })}>+ Add a line</Btn>
        {canMiss > 0 && (
          <>
            Passes with up to
            <Select
              className="w-20"
              value={String(Math.min(gear.allowMissing, canMiss))}
              onChange={(v) => g({ allowMissing: Number(v) })}
              options={Array.from({ length: canMiss + 1 }, (_, n) => ({ value: String(n), label: String(n) }))}
            />
            “can be missing” lines missing. Beyond that:
            <Select
              className="w-36"
              value={gear.beyond}
              onChange={(v) => g({ beyond: v === 'no' ? 'no' : 'staff' })}
              options={[
                { value: 'staff', label: 'Staff decide' },
                { value: 'no', label: 'Not yet' },
              ]}
            />
          </>
        )}
      </div>
      <p className="text-xs text-text-muted">
        {gear.lines.length === 0 || gear.lines.some((l) => !l.options.length)
          ? 'Every line needs at least one item, or it isn’t saved. '
          : ''}
        Ornament kits, recolours, charged and degraded forms count as the item. Broken gear never does. Members see this whole list before they allow a bank check; staff
        only see whether it passed.
      </p>
    </div>
  );
}

function GearItemSearch({ onPick }: { onPick: (it: { id: number; name: string }) => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<{ id: number; name: string; slot: string }[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      clanFetch(`${API}/gear-items?q=${encodeURIComponent(q.trim())}`)
        .then((r) => (r.ok ? (r.json() as Promise<{ items: { id: number; name: string; slot: string }[] }>) : null))
        .then((d) => {
          if (live && d) setItems(d.items);
        })
        .catch(() => null);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  return (
    <span className="relative">
      <Input className="w-44" value={q} placeholder="+ item…" onChange={(e) => setQ(e.target.value)} aria-label="Add an item" />
      {items.length > 0 && q.trim().length >= 2 && (
        <ul className="absolute z-20 mt-1 max-h-56 w-72 overflow-auto rounded-lg border border-card-border bg-card-bg shadow-lg">
          {items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                className="flex w-full justify-between px-3 py-1.5 text-left text-sm hover:bg-gold/10"
                onClick={() => {
                  onPick(it);
                  setQ('');
                  setItems([]);
                }}
              >
                <span>{it.name}</span>
                <span className="text-xs text-text-muted">{it.slot}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

function ClogItemPicker({ req, onChange }: { req: Req; onChange: (r: Req) => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<{ id: number; name: string }[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      clanFetch(`${API}/clog-items?q=${encodeURIComponent(q.trim())}`)
        .then((r) => (r.ok ? (r.json() as Promise<{ items: { id: number; name: string }[] }>) : null))
        .then((d) => {
          if (live && d) setItems(d.items);
        })
        .catch(() => null);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  if (req.itemId) {
    return (
      <span className="flex items-center gap-2">
        <b>{req.label}</b>
        <button type="button" className="text-xs text-text-muted hover:text-gold" onClick={() => onChange({ ...req, itemId: undefined, label: undefined })}>
          change
        </button>
      </span>
    );
  }
  return (
    <span className="relative">
      <Input className="w-56" value={q} placeholder="Search the collection log…" onChange={(e) => setQ(e.target.value)} aria-label="Item" />
      {items.length > 0 && q.trim().length >= 2 && (
        <ul className="absolute z-20 mt-1 max-h-56 w-64 overflow-auto rounded-lg border border-card-border bg-card-bg shadow-lg">
          {items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                className="block w-full px-3 py-1.5 text-left text-sm hover:bg-gold/10"
                onClick={() => {
                  onChange({ ...req, itemId: it.id, label: it.name, n: 1 });
                  setQ('');
                  setItems([]);
                }}
              >
                {it.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
