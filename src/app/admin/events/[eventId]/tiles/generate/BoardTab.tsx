'use client';

// The board tab: every blank square dealt at once, then lock, swap and reroll until it looks right.
// The host's own tiles stay where they are, in green.

import { useEffect, useState } from 'react';
import Checkbox from '@/components/Checkbox';
import { hoursText, nextSeed, pointsOf, rowOf, titleOf } from '@/lib/boardGen/deal';
import { DEFAULT_SETTINGS, dealBoard, LENGTHS, MAX_TEAM, withPick, type BoardSettings, type Slot } from '@/lib/boardGen/board';
import type { DealtTile, GeneratorData, PoolTask } from '@/lib/boardGen/types';
import type { TileCsvRow } from '@/lib/csvTiles';
import { cn } from '@/lib/utils';
import { BoardFacts, BoardGrid, Demands, demandText, habitText, MixFold, MustHave, Themes, TilePanel } from '@/components/boardGen/Board';
import { btn, btnGold, Field, LeftOut, Pic, Seg, useUndo } from '@/components/boardGen/parts';

interface State {
  slots: Slot[];
  settings: BoardSettings;
  seed: number;
}

/** A week stands in until the event has dates. */
export const DEFAULT_DAYS = 7;

function startSlots(data: GeneratorData, count: number): Slot[] {
  const squares = data.squares.map((square): Slot => (square.blank ? { kind: 'empty' } : { kind: 'kept', square }));
  if (data.shape === 'grid') return squares;
  // Off a grid the kept tiles only matter for what they already cover.
  return [...squares.filter((s) => s.kind === 'kept'), ...Array.from({ length: count }, (): Slot => ({ kind: 'empty' }))];
}

export default function BoardTab({ data, noun, seed, busy, onAdd, onDirty }: {
  data: GeneratorData;
  noun: string;
  seed: number;
  busy: boolean;
  onAdd: (rows: TileCsvRow[], label: string) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const blanks = data.squares.filter((s) => s.blank).length;
  const grid = data.shape === 'grid';
  const shape = data.shape === 'ladders' ? 'list' : data.shape;
  // Squares taken by something that isn't one (a mission) are as good as left out.
  const pool = data.alsoTaken.length ? data.pool.filter((t) => !data.alsoTaken.includes(t.family)) : data.pool;
  const redeal = (s: Omit<State, 'seed'>, from: number): State => {
    const next = nextSeed(from);
    return { settings: s.settings, seed: next, slots: dealBoard({ slots: s.slots, pool, settings: s.settings, shape, grid: data.grid, seed: next }) };
  };
  const { state, set, undo, steps } = useUndo<State>(() =>
    redeal({ slots: startSlots(data, Math.min(data.room, blanks || 20)), settings: { ...DEFAULT_SETTINGS, ...(data.habits ? { pace: data.habits.pace, much: data.habits.much } : {}), days: data.days ?? DEFAULT_DAYS, team: Math.min(MAX_TEAM, Math.max(1, Math.round(data.teamSize ?? data.teamGuess))) } }, seed),
  );
  const [sel, setSel] = useState<number | null>(null);
  useEffect(() => onDirty(steps > 0), [steps, onDirty]);

  const { slots, settings } = state;
  const dealt = slots.flatMap((s) => (s.kind === 'dealt' ? [s] : []));
  const locked = dealt.filter((s) => s.lock).length;
  const kept = slots.filter((s) => s.kind === 'kept').length;
  const count = slots.length - kept;
  const empty = slots.filter((s) => s.kind === 'empty').length;
  // Every blank is always on offer, whatever its number.
  const counts = [...new Set([10, 20, 30, 40, 60, 100, blanks, count])].filter((n) => n > 0 && n <= data.room).sort((a, b) => a - b);
  const hasOwn = data.pool.some((t) => t.kind === 'own');

  const change = (patch: Partial<BoardSettings>, from = slots) => {
    setSel(null);
    set(redeal({ slots: from, settings: { ...settings, ...patch } }, state.seed));
  };
  const replace = (i: number, slot: Slot) => set({ ...state, slots: slots.map((s, j) => (j === i ? slot : s)) });
  const setCount = (n: number) => {
    const want = Math.max(1, Math.min(data.room, n));
    if (want === count) return;
    const keep = slots.filter((s) => s.kind === 'kept' || (s.kind === 'dealt' && s.lock));
    const openCount = Math.max(0, want - keep.filter((s) => s.kind === 'dealt').length);
    change({}, [...keep, ...Array.from({ length: openCount }, (): Slot => ({ kind: 'empty' }))]);
  };
  const mustHave = (task: PoolTask) => {
    const next = withPick(slots, task, settings, state.seed);
    if (next) change({ out: settings.out.filter((f) => f !== task.family) }, next);
    return !!next;
  };
  const leaveOut = (t: DealtTile) => change({ out: [...settings.out, t.task.family] }, slots.map((s) => (s.kind === 'dealt' && s.tile.task.family === t.task.family ? { kind: 'empty' } : s)));

  const add = () => {
    // Blanks fill in order, so a square nothing fitted sends its own title back and stays blank.
    const blankLabels = data.squares.filter((s) => s.blank).map((s) => s.label);
    const rows = slots.filter((s) => s.kind !== 'kept').map((s, i): TileCsvRow | null =>
      s.kind === 'dealt' ? rowOf(s.tile, data.pointsMode ? pointsOf(s.tile) : null) : blankLabels[i] ? { label: blankLabels[i] } : null,
    );
    onAdd(rows.filter((r): r is TileCsvRow => r != null), `${dealt.length} generated`);
  };

  const active = sel != null ? slots[sel] : undefined;
  const panel = active && active.kind !== 'empty' && sel != null ? (
    <TilePanel
      key={sel}
      index={sel}
      slots={slots}
      pool={pool}
      settings={settings}
      pointsMode={data.pointsMode}
      onReplace={(slot) => replace(sel, slot)}
      onLeaveOut={leaveOut}
      onClose={() => setSel(null)}
    />
  ) : null;

  return (
    <div className="space-y-5">
      <p className="text-sm text-text-muted">
        {grid ? `${data.grid!.cols} by ${data.grid!.rows}` : `${count} ${noun}s`}, for {settings.days} days{data.days == null ? ' (the event has no dates yet)' : ''}.{' '}
        {kept ? `Your ${kept} ${kept === 1 ? `${noun} stays` : `${noun}s stay`}${grid ? ', in green' : ''}. Only new ones are dealt.` : ''}
      </p>
      <Themes settings={settings} onChange={change} />
      <div className="flex flex-wrap gap-x-6 gap-y-4">
        {!grid && counts.length > 1 && (
          <Field label={`How many ${noun}s`}>
            <Seg label={`How many ${noun}s`} value={count} options={counts.map((n) => [n, String(n)] as const)} onChange={setCount} />
          </Field>
        )}
        {data.days == null && (
          <Field label="How long it runs">
            <Seg label="How long it runs" value={settings.days} options={LENGTHS} onChange={(days) => change({ days })} />
          </Field>
        )}
        <Demands settings={settings} onChange={change} />
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span className="text-text-muted">{demandText(settings)} {data.habits && habitText(data.habits, settings)}</span>
        {hasOwn && (
          <Checkbox
            checked={settings.own}
            onChange={(own) => change({ own })}
            label="Use our clan's library tasks too"
            description={settings.own && data.ownWithoutTime > 0 ? `${data.ownWithoutTime} can't be dealt, because Anvil doesn't know how long ${data.ownWithoutTime === 1 ? 'it takes' : 'they take'}. Add ${data.ownWithoutTime === 1 ? 'it' : 'them'} with Pick from the library.` : undefined}
          />
        )}
      </div>
      {settings.mix.slayer > 0 && <Checkbox checked={!settings.noCombatXp} onChange={(on) => change({ noCombatXp: !on })} label="Combat skills" description="XP in Attack, Strength, Defence, Hitpoints, Ranged and Magic. Slayer and Prayer stay either way." />}
      <Checkbox checked={!!settings.pvp} onChange={(pvp) => change({ pvp })} label="Player kills" description="Easy to fake and hard to prove, so they are only dealt if you want them." />
      <MixFold mix={settings.mix} onChange={(mix) => change({ mix })} />
      <MustHave slots={slots} pool={pool} settings={settings} onAdd={mustHave} onReplace={replace} onRemove={(at) => change({}, slots.map((s, i) => (i === at ? { kind: 'empty' } : s)))} />
      <LeftOut items={settings.out.map((f) => ({ key: f, name: data.pool.find((t) => t.family === f)?.groupName ?? f }))} onBack={(f) => change({ out: settings.out.filter((x) => x !== f) })} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          {grid ? <BoardGrid grid={data.grid!} slots={slots} sel={sel} onSel={(i) => { setSel(i === sel ? null : i); }} /> : (
            <ol className="divide-y divide-card-border-soft rounded-xl border border-card-border">
              {slots.map((s, i) => s.kind === 'dealt' && (
                <li key={i}>
                  <button type="button" aria-pressed={sel === i} onClick={() => { setSel(i === sel ? null : i); }} className={cn('flex min-h-14 w-full items-center gap-3 px-3 text-left text-sm hover:bg-card-bg-hover', sel === i && 'bg-gold/10')}>
                    <span className="w-6 text-right text-xs text-text-muted">{i - kept + 1}</span>
                    <Pic src={s.tile.task.icon} />
                    <span className="min-w-0 flex-1">{titleOf(s.tile)}{s.lock && <span className="text-xs text-gold"> locked</span>}</span>
                    <span className="text-right text-xs text-text-muted">{data.pointsMode ? `${pointsOf(s.tile)} pts, ` : ''}{hoursText(s.tile.hours)}</span>
                  </button>
                  {sel === i && <div className="border-t border-card-border-soft bg-brown-dark p-4 lg:hidden">{panel}</div>}
                </li>
              ))}
            </ol>
          )}
          {grid && panel && <div className="mt-3 rounded-xl border border-gold/40 bg-brown-dark p-4 lg:hidden">{panel}</div>}
          {empty > 0 && <p className="mt-3 text-sm text-amber-300">{empty} {empty === 1 ? 'square has' : 'squares have'} nothing that fits. Turn on more kinds, or give the team more time.</p>}
          <div className="sticky bottom-0 z-10 mt-4 sm:-bottom-4 flex flex-wrap gap-2 border-t border-card-border bg-card-bg py-3">
            <button type="button" disabled={locked >= count} onClick={() => change({})} className={btn}>{locked ? `Reroll the other ${count - locked}` : 'Reroll'}</button>
            <button type="button" disabled={!steps} onClick={() => { setSel(null); undo(); }} className={btn}>Undo</button>
            <button type="button" disabled={busy || !dealt.length} onClick={add} className={cn(btnGold, 'ml-auto')}>{busy ? 'Adding...' : `Add ${dealt.length} ${noun}${dealt.length === 1 ? '' : 's'}`}</button>
          </div>
          <p className="text-xs text-text-muted">Nothing is saved until you add them. After that they are ordinary {noun}s you can edit.</p>
        </div>
        <aside className="space-y-6 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:self-start lg:overflow-y-auto">
          {panel && <section className="hidden rounded-xl border border-gold/40 bg-brown-dark p-4 lg:block">{panel}</section>}
          <BoardFacts grid={data.grid} pointsMode={data.pointsMode} slots={slots} settings={settings} noun={noun} />
        </aside>
      </div>
    </div>
  );
}
