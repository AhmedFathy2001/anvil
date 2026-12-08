'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Input from '@/components/Input';
import Select from '@/components/Select';
import type { GoalLine } from '@/lib/goalBoardView';
import { GOAL_ADD_KINDS, GOAL_RAIDS, shortGp, type GoalAddKind } from '@/lib/goalEditorRules';

export interface GoalOptions {
  skills: string[];
  bosses: { key: string; label: string }[];
  caTiers: string[];
  clogPages: string[];
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The goals as item slots. A finished goal lights up in a gold frame; an unfinished one is a dim,
 * greyed icon with its progress along the slot's floor. The owner adds goals in an empty slot at the
 * end, removes one from its corner, and ticks off the ones nothing tracks.
 */
export default function GoalGrid({
  boardId,
  goals,
  versus,
  canEdit,
  locked,
  options,
}: {
  boardId: number;
  goals: GoalLine[];
  versus: boolean;
  canEdit: boolean;
  /** A started head-to-head race: its goals are fixed. */
  locked: boolean;
  options: GoalOptions;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<number | 'add' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function call(method: 'POST' | 'PATCH' | 'DELETE', body?: object, query = '') {
    const res = await fetch(`/api/goals/boards/${boardId}/goals${query}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data: { error?: string } = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? 'That didn’t work. Try again.');
  }

  async function run(key: number | 'add', fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const editable = canEdit && !locked;

  return (
    <div>
      <ul className="grid gap-3 md:grid-cols-2">
        {goals.map((g) => (
          <li key={g.tileId}>
            <GoalRow
              goal={g}
              versus={versus}
              busy={busy === g.tileId}
              onToggle={canEdit && g.manual && !versus ? () => run(g.tileId, () => call('PATCH', { tileId: g.tileId, done: !g.done })) : undefined}
              onRemove={editable ? () => run(g.tileId, () => call('DELETE', undefined, `?tileId=${g.tileId}`)) : undefined}
              onSave={editable ? (body) => run(g.tileId, () => call('PATCH', { tileId: g.tileId, ...body })) : undefined}
            />
          </li>
        ))}
        {editable && !adding && (
          <li>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="flex h-full min-h-[5.5rem] w-full items-center gap-4 rounded-xl border border-dashed border-white/12 px-4 text-left text-text-muted transition-colors hover:border-gold/50 hover:bg-gold/[0.03] hover:text-gold"
            >
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-dashed border-current text-2xl leading-none" aria-hidden>
                +
              </span>
              <span>
                <span className="block text-[15px] font-semibold">Add a goal</span>
                <span className="block text-[13px] text-text-dim">A level, a kill count, an item, or anything else</span>
              </span>
            </button>
          </li>
        )}
      </ul>
      {editable && adding && (
        <AddGoal
          options={options}
          busy={busy === 'add'}
          onCancel={() => setAdding(false)}
          onAdd={(body) =>
            run('add', async () => {
              await call('POST', body);
              setAdding(false);
            })
          }
        />
      )}
      {goals.length === 0 && !editable && <p className="text-sm text-text-muted">No goals yet.</p>}
      {error && <p className="mt-3 text-sm text-accent-red">{error}</p>}
    </div>
  );
}

/** A goal's icon in its slot: game sprites drawn crisp, a picture smooth. */
export function GoalIcon({ goal, size = 'md' }: { goal: Pick<GoalLine, 'icon' | 'label' | 'done' | 'percent'>; size?: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'h-9 w-9 rounded-md' : 'h-14 w-14 rounded-lg';
  return (
    <span
      className={`relative flex shrink-0 items-center justify-center overflow-hidden border ${box} ${
        goal.done
          ? 'border-gold/70 bg-[radial-gradient(circle_at_50%_45%,rgba(212,160,23,0.28),rgba(30,22,12,0.95)_72%)]'
          : 'border-white/[0.07] bg-[#120e0a] shadow-[inset_0_2px_6px_rgba(0,0,0,0.7)]'
      }`}
    >
      {goal.icon ? (
        // eslint-disable-next-line @next/next/no-img-element -- wiki sprites and uploads through our cache
        <img
          src={goal.icon}
          alt=""
          loading="lazy"
          className={`h-[72%] w-[72%] object-contain drop-shadow-[0_2px_2px_rgba(0,0,0,0.8)] ${
            goal.icon.startsWith('/img/') ? '[image-rendering:pixelated]' : 'rounded-sm'
          } ${goal.done || goal.percent > 0 ? '' : 'opacity-80 saturate-[0.65]'}`}
        />
      ) : (
        <span className={`display font-semibold ${size === 'sm' ? 'text-base' : 'text-2xl'} ${goal.done ? 'text-gold' : 'text-white/25'}`} aria-hidden>
          {goal.label.trim().charAt(0).toUpperCase()}
        </span>
      )}
    </span>
  );
}

function GoalRow({
  goal,
  versus,
  busy,
  onToggle,
  onRemove,
  onSave,
}: {
  goal: GoalLine;
  versus: boolean;
  busy: boolean;
  onToggle?: () => void;
  onRemove?: () => void;
  onSave?: (body: { label: string; amount?: string }) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const shown = (a: NonNullable<GoalLine['amount']>) => (a.unit === 'gp' ? shortGp(a.amount) : String(a.amount));
  const [name, setName] = useState(goal.label);
  const [amount, setAmount] = useState(goal.amount ? shown(goal.amount) : '');
  if (editing && onSave) {
    const unit = goal.amount?.unit;
    return (
      <form
        className="flex h-full flex-col gap-3 rounded-xl border border-gold/40 bg-card-bg px-4 py-3.5"
        onSubmit={async (e) => {
          e.preventDefault();
          await onSave({ label: name, ...(goal.amount ? { amount } : {}) });
          setEditing(false);
        }}
      >
        <div className="flex items-center gap-3">
          <GoalIcon goal={goal} size="sm" />
          <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} aria-label="Goal name" className="flex-1" />
        </div>
        {unit && (
          <label className="flex items-center gap-3 text-[13px] text-text-muted">
            <span className="w-24 shrink-0">{unit === 'level' ? 'Level' : unit === 'kills' ? 'Kills' : unit === 'gp' ? 'Worth' : 'How many'}</span>
            <Input
              value={amount}
              inputMode={unit === 'gp' ? 'text' : 'numeric'}
              onChange={(e) => setAmount(unit === 'gp' ? e.target.value.replace(/[^\d.,kmbKMB]/g, '') : e.target.value.replace(/[^\d,]/g, ''))}
              aria-label="Amount"
              className="flex-1"
            />
          </label>
        )}
        <div className="flex items-center gap-3">
          <button type="submit" disabled={busy || !name.trim()} className="rounded-lg bg-gold px-4 py-1.5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50">
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button type="button" onClick={() => setEditing(false)} className="text-sm text-text-muted hover:text-gold">
            Cancel
          </button>
          {onRemove && (
            <button type="button" disabled={busy} onClick={onRemove} className="ml-auto text-sm font-semibold text-accent-red/80 hover:text-accent-red">
              Remove goal
            </button>
          )}
        </div>
      </form>
    );
  }
  const bars = versus ? goal.sides : [{ teamId: 0, name: '', percent: goal.percent, color: null as string | null, done: goal.done, text: goal.text }];
  return (
    <div
      className={`group relative flex h-full items-center gap-4 rounded-xl border py-3.5 pl-4 transition-colors ${onSave ? 'pr-11' : 'pr-4'} ${
        goal.done
          ? 'border-gold/40 bg-[linear-gradient(100deg,rgba(212,160,23,0.12),rgba(212,160,23,0.02)_60%)]'
          : 'border-card-border bg-card-bg hover:border-white/15'
      }`}
    >
      <GoalIcon goal={goal} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className={`truncate text-[15px] font-semibold ${goal.done ? 'text-gold' : 'text-foreground'}`} title={goal.label}>
            {goal.label}
          </p>
          {!versus && (
            <span className={`shrink-0 text-[13px] font-semibold tabular-nums ${goal.done ? 'text-gold' : goal.percent > 0 ? 'text-foreground' : 'text-text-dim'}`}>
              {goal.done ? 'Done' : `${goal.percent}%`}
            </span>
          )}
        </div>
        <div className="mt-2 space-y-1.5">
          {bars.map((s) => (
            <div key={s.teamId}>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
                <div
                  className={`h-full rounded-full ${s.done ? 'shadow-[0_0_8px_rgba(212,160,23,0.6)]' : ''}`}
                  style={{ width: `${s.done ? 100 : Math.max(s.percent, 0)}%`, background: s.color ?? '#d4a017' }}
                />
              </div>
              {versus && (
                <p className="mt-0.5 text-[12px] tabular-nums text-text-muted">
                  <span style={{ color: s.color ?? undefined }}>{s.name}</span> {s.done ? 'done' : s.text || 'not yet'}
                </p>
              )}
            </div>
          ))}
        </div>
        {!versus && (
          <div className="mt-1.5 flex items-center justify-between gap-3 text-[12px]">
            <span className="tabular-nums text-text-muted">{goal.done ? 'Finished' : goal.text || (goal.manual ? 'Ticked off by hand' : 'Not yet')}</span>
            {onToggle && (
              <button type="button" disabled={busy} onClick={onToggle} className="font-semibold text-gold hover:text-gold-light disabled:opacity-60">
                {goal.done ? 'Undo' : 'Mark done'}
              </button>
            )}
          </div>
        )}
      </div>
      {onSave && (
        <button
          type="button"
          aria-label={`Edit ${goal.label}`}
          onClick={() => {
            setName(goal.label);
            setAmount(goal.amount ? shown(goal.amount) : '');
            setEditing(true);
          }}
          className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-md text-text-dim opacity-0 transition-opacity hover:bg-white/5 hover:text-gold focus:opacity-100 group-hover:opacity-100 max-md:opacity-100"
        >
          <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden>
            <path d="M10.5 2.5l3 3L6 13H3v-3z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
          </svg>
        </button>
      )}
    </div>
  );
}

function AddGoal({
  options,
  busy,
  onCancel,
  onAdd,
}: {
  options: GoalOptions;
  busy: boolean;
  onCancel: () => void;
  onAdd: (body: object) => void;
}) {
  const [kind, setKind] = useState<GoalAddKind>('level');
  const [metric, setMetric] = useState('overall');
  const [target, setTarget] = useState('');
  const [depth, setDepth] = useState('');
  const [label, setLabel] = useState('');
  const [items, setItems] = useState<{ id: number; name: string }[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ id: number; name: string }[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const metricOptions = useMemo(() => {
    if (kind === 'level') return [{ value: 'overall', label: 'Total level' }, ...options.skills.filter((s) => s !== 'overall').map((s) => ({ value: s, label: cap(s) }))];
    if (kind === 'kc') return options.bosses.map((b) => ({ value: b.key, label: b.label }));
    if (kind === 'ca') return options.caTiers.map((t) => ({ value: t, label: t }));
    if (kind === 'clog') return options.clogPages.map((p) => ({ value: p, label: p }));
    if (kind === 'raid') return GOAL_RAIDS.map((r) => ({ value: r.id, label: r.label }));
    return [];
  }, [kind, options]);

  function pick(k: GoalAddKind) {
    setKind(k);
    setTarget('');
    setDepth('');
    setItems([]);
    setMetric(
      k === 'level' ? 'overall' : k === 'kc' ? options.bosses[0]?.key ?? '' : k === 'ca' ? 'Elite' : k === 'clog' ? options.clogPages[0] ?? '' : k === 'raid' ? 'cox' : '',
    );
  }

  function search(q: string) {
    setQuery(q);
    if (timer.current) clearTimeout(timer.current);
    if (q.trim().length < 2) return setResults([]);
    timer.current = setTimeout(async () => {
      const res = await fetch(`/api/gear/items-search?q=${encodeURIComponent(q.trim())}`).catch(() => null);
      const data: { items?: { id: number; name: string }[] } = res ? await res.json().catch(() => ({})) : {};
      setResults((data.items ?? []).filter((r) => !items.some((i) => i.id === r.id)).slice(0, 8));
    }, 250);
  }

  const needsTarget = kind === 'level' || kind === 'kc' || kind === 'pvp' || kind === 'pk' || kind === 'bank';
  const raid = kind === 'raid' ? GOAL_RAIDS.find((r) => r.id === metric) : undefined;
  const ready =
    kind === 'custom'
      ? label.trim() !== ''
      : kind === 'item'
        ? items.length > 0
        : kind === 'pvp' || kind === 'pk' || kind === 'bank'
          ? target.trim() !== ''
          : needsTarget
            ? metric !== '' && target.trim() !== ''
            : metric !== '';
  const gp = kind === 'pk' || kind === 'bank';

  return (
    <div className="mt-6 rounded-xl border border-gold/25 bg-card-bg p-5">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Kind of goal">
        {GOAL_ADD_KINDS.map((k) => (
          <button
            key={k.key}
            type="button"
            role="radio"
            aria-checked={kind === k.key}
            title={k.hint}
            onClick={() => pick(k.key)}
            className={`rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors ${
              kind === k.key ? 'border-gold bg-gold/15 text-gold' : 'border-card-border text-text-muted hover:border-gold/40'
            }`}
          >
            {k.label}
          </button>
        ))}
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {metricOptions.length > 0 && (
          <label className="block">
            <span className="text-[13px] font-medium">{kind === 'level' ? 'Skill' : kind === 'kc' ? 'Boss' : kind === 'ca' ? 'Tier' : kind === 'raid' ? 'Raid' : 'Page'}</span>
            <div className="mt-1">
              <Select value={metric} onChange={setMetric} options={metricOptions} ariaLabel="What for" />
            </div>
          </label>
        )}
        {needsTarget && (
          <label className="block">
            <span className="text-[13px] font-medium">
              {kind === 'level' ? (metric === 'overall' ? 'Total level' : 'Level') : kind === 'pk' ? 'Loot worth' : kind === 'bank' ? 'Bank worth' : 'Kills'}
            </span>
            <Input
              className="mt-1"
              inputMode={gp ? 'text' : 'numeric'}
              value={target}
              onChange={(e) => setTarget(gp ? e.target.value.replace(/[^\d.,kmbKMB]/g, '') : e.target.value.replace(/[^\d,]/g, ''))}
              placeholder={kind === 'level' ? (metric === 'overall' ? '1500' : '99') : kind === 'pk' ? '10m' : kind === 'bank' ? '1b' : kind === 'pvp' ? '50' : '500'}
            />
          </label>
        )}
        {kind === 'raid' && (
          <>
            {raid?.depth && (
              <label className="block">
                <span className="text-[13px] font-medium">{raid.depth.word === 'invocation' ? 'Invocation (optional)' : `${raid.depth.word.charAt(0).toUpperCase()}${raid.depth.word.slice(1)} (optional)`}</span>
                <Input
                  className="mt-1"
                  inputMode="numeric"
                  value={depth}
                  onChange={(e) => setDepth(e.target.value.replace(/[^\d]/g, ''))}
                  placeholder={raid.depth.word === 'invocation' ? '500' : String(raid.depth.max)}
                />
              </label>
            )}
            <label className="block">
              <span className="text-[13px] font-medium">How many times</span>
              <Input className="mt-1" inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/[^\d,]/g, ''))} placeholder="1" />
            </label>
          </>
        )}
        {kind === 'item' && (
          <>
            <div className="sm:col-span-2">
              <span className="text-[13px] font-medium">Items (any of them counts)</span>
              {items.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {items.map((i) => (
                    <button
                      key={i.id}
                      type="button"
                      onClick={() => setItems(items.filter((x) => x.id !== i.id))}
                      className="rounded-full border border-gold/40 bg-gold/10 px-2.5 py-1 text-[13px] text-gold hover:border-accent-red hover:text-accent-red"
                      aria-label={`Remove ${i.name}`}
                    >
                      {i.name} ×
                    </button>
                  ))}
                </div>
              )}
              <Input className="mt-1.5" value={query} onChange={(e) => search(e.target.value)} placeholder="Search for an item" />
              {results.length > 0 && (
                <ul className="mt-1 overflow-hidden rounded-lg border border-card-border">
                  {results.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setItems([...items, r]);
                          setResults([]);
                          setQuery('');
                        }}
                        className="w-full px-3 py-2 text-left text-sm hover:bg-white/5"
                      >
                        {r.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <label className="block">
              <span className="text-[13px] font-medium">How many</span>
              <Input className="mt-1" inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/[^\d,]/g, ''))} placeholder="1" />
            </label>
          </>
        )}
        <label className={`block ${kind === 'custom' ? 'sm:col-span-2' : ''}`}>
          <span className="text-[13px] font-medium">{kind === 'custom' ? 'The goal' : 'Name (optional)'}</span>
          <Input className="mt-1" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} placeholder={kind === 'custom' ? 'Grow the hair back' : 'Leave blank to name it for you'} />
        </label>
      </div>

      <div className="mt-5 flex items-center gap-3">
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() =>
            onAdd({
              kind,
              metric,
              target: kind === 'item' || kind === 'raid' ? target || '1' : target,
              depth,
              itemIds: items.map((i) => i.id),
              itemNames: items.map((i) => i.name),
              label,
            })
          }
          className="rounded-xl bg-gold px-5 py-2.5 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-50"
        >
          {busy ? 'Adding…' : 'Add goal'}
        </button>
        <button type="button" onClick={onCancel} className="text-sm text-text-muted hover:text-gold">
          Cancel
        </button>
      </div>
    </div>
  );
}
