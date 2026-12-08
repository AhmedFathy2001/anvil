'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Input from '@/components/Input';
import Select from '@/components/Select';
import type { GoalLine } from '@/lib/goalBoardView';
import { GOAL_ADD_KINDS, type GoalAddKind } from '@/lib/goalEditorRules';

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
      <ul className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 lg:grid-cols-4">
        {goals.map((g) => (
          <li key={g.tileId} className="group relative">
            <Slot goal={g} versus={versus} />
            <p className={`mt-2 text-[14px] font-medium leading-snug ${g.done ? 'text-gold' : 'text-foreground'}`}>{g.label}</p>
            {versus ? (
              <div className="mt-0.5 space-y-0.5">
                {g.sides.map((s) => (
                  <p key={s.teamId} className="text-[12px] tabular-nums text-text-muted">
                    <span style={{ color: s.color ?? undefined }}>{s.name}</span> {s.done ? 'done' : s.text || 'not yet'}
                  </p>
                ))}
              </div>
            ) : (
              g.text && <p className="mt-0.5 text-[12px] tabular-nums text-text-muted">{g.text}</p>
            )}
            {canEdit && g.manual && !versus && (
              <button
                type="button"
                disabled={busy === g.tileId}
                onClick={() => run(g.tileId, () => call('PATCH', { tileId: g.tileId, done: !g.done }))}
                className="mt-1 text-[12px] font-semibold text-gold hover:text-gold-light disabled:opacity-60"
              >
                {g.done ? 'Undo' : 'Mark done'}
              </button>
            )}
            {editable && (
              <button
                type="button"
                aria-label={`Remove ${g.label}`}
                disabled={busy === g.tileId}
                onClick={() => run(g.tileId, () => call('DELETE', undefined, `?tileId=${g.tileId}`))}
                className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-md bg-black/60 text-text-muted opacity-0 transition-opacity hover:text-accent-red focus:opacity-100 group-hover:opacity-100 max-sm:opacity-100"
              >
                <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden>
                  <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </button>
            )}
          </li>
        ))}
        {editable && !adding && (
          <li>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-white/10 text-text-muted transition-colors hover:border-gold/50 hover:text-gold"
            >
              <span className="text-3xl leading-none" aria-hidden>
                +
              </span>
              <span className="text-sm font-semibold">Add a goal</span>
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

function Slot({ goal, versus }: { goal: GoalLine; versus: boolean }) {
  const started = goal.percent > 0;
  return (
    <div
      className={`relative flex aspect-square items-center justify-center overflow-hidden rounded-lg border ${
        goal.done
          ? 'border-gold/70 bg-[radial-gradient(circle_at_50%_40%,rgba(212,160,23,0.18),rgba(20,15,10,0.9)_70%)] shadow-[0_0_0_1px_rgba(212,160,23,0.35),0_0_24px_-6px_rgba(212,160,23,0.55)]'
          : 'border-white/[0.06] bg-[#16110c] shadow-[inset_0_3px_8px_rgba(0,0,0,0.65)]'
      }`}
    >
      {goal.icon ? (
        // eslint-disable-next-line @next/next/no-img-element -- wiki item art through our cache
        <img
          src={goal.icon}
          alt=""
          loading="lazy"
          className={`h-[58%] w-[58%] object-contain drop-shadow-[0_2px_2px_rgba(0,0,0,0.8)] ${goal.icon.startsWith('/img/') ? '[image-rendering:pixelated]' : 'rounded-md'} ${
            goal.done ? '' : started ? 'opacity-75' : 'opacity-40 grayscale'
          }`}
        />
      ) : (
        <span className={`display text-4xl font-semibold ${goal.done ? 'text-gold' : 'text-white/15'}`} aria-hidden>
          {goal.label.trim().charAt(0).toUpperCase()}
        </span>
      )}
      {goal.done && (
        <span className="absolute left-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-gold text-brown-dark" aria-label="Done">
          <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden>
            <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      )}
      {!goal.done && (
        <div className="absolute inset-x-2 bottom-2 space-y-1">
          {(versus ? goal.sides : [{ teamId: 0, percent: goal.percent, color: null as string | null }]).map((s) => (
            <div key={s.teamId} className="h-1 overflow-hidden rounded-full bg-black/60">
              <div className="h-full rounded-full" style={{ width: `${s.percent}%`, background: s.color ?? '#d4a017' }} />
            </div>
          ))}
        </div>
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
    return [];
  }, [kind, options]);

  function pick(k: GoalAddKind) {
    setKind(k);
    setTarget('');
    setItems([]);
    setMetric(k === 'level' ? 'overall' : k === 'kc' ? options.bosses[0]?.key ?? '' : k === 'ca' ? 'Elite' : k === 'clog' ? options.clogPages[0] ?? '' : '');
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

  const needsTarget = kind === 'level' || kind === 'kc';
  const ready =
    kind === 'custom' ? label.trim() !== '' : kind === 'item' ? items.length > 0 : needsTarget ? metric !== '' && target.trim() !== '' : metric !== '';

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
            <span className="text-[13px] font-medium">{kind === 'level' ? 'Skill' : kind === 'kc' ? 'Boss' : kind === 'ca' ? 'Tier' : 'Page'}</span>
            <div className="mt-1">
              <Select value={metric} onChange={setMetric} options={metricOptions} ariaLabel="What for" />
            </div>
          </label>
        )}
        {needsTarget && (
          <label className="block">
            <span className="text-[13px] font-medium">{kind === 'level' ? (metric === 'overall' ? 'Total level' : 'Level') : 'Kills'}</span>
            <Input
              className="mt-1"
              inputMode="numeric"
              value={target}
              onChange={(e) => setTarget(e.target.value.replace(/[^\d,]/g, ''))}
              placeholder={kind === 'level' ? (metric === 'overall' ? '1500' : '99') : '500'}
            />
          </label>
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
              target: kind === 'item' ? target || '1' : target,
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
