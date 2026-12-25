'use client';

// The board tab: every blank square dealt at once, then lock, swap and reroll until it looks right.
// The host's own tiles stay where they are, in green.

import { useEffect, useState, type ReactNode } from 'react';
import Checkbox from '@/components/Checkbox';
import { amountsOf, DIFFICULTIES, deal, hoursText, nextSeed, pointsOf, rowOf, titleOf, TRACK_TEXT, type Difficulty } from '@/lib/boardGen/deal';
import { DEFAULT_MIX, dealBoard, gridLines, lineHours, maxHours, swapsFor, type BoardSettings, type Slot } from '@/lib/boardGen/board';
import { MIX_NAMES, MIXES, type DealtTile, type GeneratorData, type Mix } from '@/lib/boardGen/types';
import type { TileCsvRow } from '@/lib/csvTiles';
import { cn } from '@/lib/utils';
import { btn, btnGold, Facts, Field, LeftOut, LevelTag, link, Pic, Seg, useUndo } from './parts';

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
    redeal({ slots: startSlots(data, Math.min(data.room, blanks || 20)), settings: { days: data.days ?? DEFAULT_DAYS, difficulty: 'mid', mix: DEFAULT_MIX, own: false, out: [] } }, seed),
  );
  const [sel, setSel] = useState<number | null>(null);
  const [more, setMore] = useState(0);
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
  const panel = active && active.kind !== 'empty' && sel != null ? tilePanel(sel, active) : null;

  function tilePanel(index: number, slot: Exclude<Slot, { kind: 'empty' }>): ReactNode {
    if (slot.kind === 'kept') {
      return (
        <div>
          <Heading icon={slot.square.icon} title={slot.square.label} sub={slot.square.hours != null ? `About ${hoursText(slot.square.hours)}` : 'Anvil has no time for this one'} />
          <p className="text-sm text-text-muted">This tile was already on your board, so the generator leaves it alone.</p>
          <button type="button" onClick={() => setSel(null)} className={cn(link, 'mt-2')}>Close</button>
        </div>
      );
    }
    const { tile, lock } = slot;
    const sizes = amountsOf(tile.task).map((n) => deal(tile.task, n)).filter((t) => t.hours <= maxHours(settings.days));
    const at = sizes.findIndex((t) => t.n === tile.n);
    const swaps = swapsFor(tile, slots, pool, settings, state.seed + index * 97 + more);
    return (
      <div>
        <Heading
          icon={tile.task.icon}
          title={titleOf(tile)}
          sub={`${data.pointsMode ? `${pointsOf(tile)} points, about` : 'About'} ${hoursText(tile.hours)}. ${TRACK_TEXT[tile.task.track]}.`}
          tag={<LevelTag level={tile.task.level} />}
        />
        <div className="flex flex-wrap gap-2">
          {sizes.length > 1 && (
            <>
              <button type="button" disabled={at <= 0} onClick={() => replace(index, { ...slot, tile: sizes[at - 1] })} className={btn}>Less</button>
              <button type="button" disabled={at < 0 || at >= sizes.length - 1} onClick={() => replace(index, { ...slot, tile: sizes[at + 1] })} className={btn}>More</button>
            </>
          )}
          <button type="button" onClick={() => replace(index, { ...slot, lock: !lock })} className={btn}>{lock ? 'Unlock' : 'Lock it in'}</button>
          <button type="button" onClick={() => leaveOut(tile)} className={btn}>Leave it out</button>
        </div>
        <p className="mb-1 mt-4 text-xs text-text-muted">Swap for something about as long</p>
        {swaps.map((t) => (
          <button key={t.task.id} type="button" onClick={() => replace(index, { kind: 'dealt', tile: t, lock })} className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 text-left text-sm hover:bg-card-bg-hover">
            <Pic src={t.task.icon} size={28} />
            <span className="min-w-0 flex-1">{titleOf(t)}</span>
            <span className="text-xs text-text-muted">{hoursText(t.hours)}</span>
          </button>
        ))}
        {!swaps.length && <p className="text-sm text-text-muted">Nothing else fits. Turn on more of the mix.</p>}
        <div className="mt-2 flex gap-4">
          {swaps.length > 0 && <button type="button" onClick={() => setMore(more + 1)} className={link}>Show others</button>}
          <button type="button" onClick={() => setSel(null)} className={link}>Close</button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-text-muted">
        {grid ? `${data.grid!.cols} by ${data.grid!.rows}` : `${count} ${noun}s`}, for {settings.days} days{data.days == null ? ' (the event has no dates yet)' : ''}.{' '}
        {kept ? `Your ${kept} ${kept === 1 ? `${noun} stays` : `${noun}s stay`}${grid ? ', in green' : ''}. Only new ones are dealt.` : ''}
      </p>
      <div className="flex flex-wrap gap-x-6 gap-y-4">
        {!grid && counts.length > 1 && (
          <Field label={`How many ${noun}s`}>
            <Seg label={`How many ${noun}s`} value={count} options={counts.map((n) => [n, String(n)] as const)} onChange={setCount} />
          </Field>
        )}
        {data.days == null && (
          <Field label="How long it runs">
            <Seg label="How long it runs" value={settings.days} options={[[2, 'Weekend'], [7, 'A week'], [14, '2 weeks'], [30, 'A month']]} onChange={(days) => change({ days })} />
          </Field>
        )}
        <Field label="How hard">
          <Seg<Difficulty> label="How hard" value={settings.difficulty} options={DIFFICULTIES.map((d) => [d.key, d.name] as const)} onChange={(difficulty) => change({ difficulty })} />
        </Field>
        <Field label="What's on it. Tap for more, or none">
          <div className="flex flex-wrap gap-1.5">
            {MIXES.map((m) => {
              const v = settings.mix[m];
              const next = ((v + 1) % 3) as 0 | 1 | 2;
              return (
                <button
                  key={m}
                  type="button"
                  aria-label={`${MIX_NAMES[m]}: ${['none', 'some', 'lots'][v]}`}
                  onClick={() => {
                    const mix: Record<Mix, 0 | 1 | 2> = { ...settings.mix, [m]: next };
                    // Something has to be on. The last one skips "none".
                    if (MIXES.every((k) => mix[k] === 0)) mix[m] = 1;
                    change({ mix });
                  }}
                  className={cn('min-h-12 rounded-lg border px-3.5 text-sm transition-colors', v ? 'border-gold/50 bg-gold/10 text-foreground' : 'border-card-border text-text-muted line-through')}
                >
                  {MIX_NAMES[m]}
                  <span className="mt-1 flex justify-center gap-1" aria-hidden>
                    {[1, 2].map((k) => <i key={k} className={cn('h-1 w-4 rounded-full', v >= k ? 'bg-gold' : 'bg-card-border')} />)}
                  </span>
                </button>
              );
            })}
          </div>
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <span className="text-text-muted">{DIFFICULTIES.find((d) => d.key === settings.difficulty)!.text}</span>
        {hasOwn && (
          <Checkbox
            checked={settings.own}
            onChange={(own) => change({ own })}
            label="Use our clan's library tasks too"
            description={settings.own && data.ownWithoutTime > 0 ? `${data.ownWithoutTime} left out: Anvil has no time for them` : undefined}
          />
        )}
      </div>
      <LeftOut items={settings.out.map((f) => ({ key: f, name: data.pool.find((t) => t.family === f)?.groupName ?? f }))} onBack={(f) => change({ out: settings.out.filter((x) => x !== f) })} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          {grid ? <Grid data={data} slots={slots} sel={sel} onSel={(i) => { setMore(0); setSel(i === sel ? null : i); }} /> : (
            <ol className="divide-y divide-card-border-soft rounded-xl border border-card-border">
              {slots.map((s, i) => s.kind === 'dealt' && (
                <li key={i}>
                  <button type="button" aria-pressed={sel === i} onClick={() => { setMore(0); setSel(i === sel ? null : i); }} className={cn('flex min-h-14 w-full items-center gap-3 px-3 text-left text-sm hover:bg-card-bg-hover', sel === i && 'bg-gold/10')}>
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
          {empty > 0 && <p className="mt-3 text-sm text-amber-300">{empty} {empty === 1 ? 'square has' : 'squares have'} nothing that fits. Turn on more of the mix, or make it harder.</p>}
          <div className="sticky bottom-0 z-10 mt-4 sm:-bottom-4 flex flex-wrap gap-2 border-t border-card-border bg-card-bg py-3">
            <button type="button" disabled={locked >= count} onClick={() => change({})} className={btn}>{locked ? `Reroll the other ${count - locked}` : 'Reroll'}</button>
            <button type="button" disabled={!steps} onClick={() => { setSel(null); undo(); }} className={btn}>Undo</button>
            <button type="button" disabled={busy || !dealt.length} onClick={add} className={cn(btnGold, 'ml-auto')}>{busy ? 'Adding...' : `Add ${dealt.length} ${noun}${dealt.length === 1 ? '' : 's'}`}</button>
          </div>
          <p className="text-xs text-text-muted">Nothing is saved until you add them. After that they are ordinary {noun}s you can edit.</p>
        </div>
        <aside className="space-y-6">
          {panel && <section className="hidden rounded-xl border border-gold/40 bg-brown-dark p-4 lg:block">{panel}</section>}
          <BoardFacts data={data} slots={slots} days={settings.days} noun={noun} />
        </aside>
      </div>
    </div>
  );
}

function Heading({ icon, title, sub, tag }: { icon: string | null; title: string; sub: string; tag?: ReactNode }) {
  return (
    <div className="mb-3 flex items-start gap-3">
      <Pic src={icon} size={44} />
      <div className="min-w-0">
        <h3 className="font-bold leading-snug">{title}</h3>
        <p className="mb-1 text-sm text-text-muted">{sub}</p>
        {tag}
      </div>
    </div>
  );
}

function Grid({ data, slots, sel, onSel }: { data: GeneratorData; slots: Slot[]; sel: number | null; onSel: (i: number) => void }) {
  const { rows, cols } = data.grid!;
  const lines = gridLines(data.grid!);
  const total = (l: number[]) => <span className="self-center text-center text-[11px] text-text-muted">{hoursText(lineHours(slots, l))}</span>;
  return (
    <div className="overflow-x-auto">
      {/* Big grids scroll sideways on a phone; up to 5 across they fit. */}
      <div className="grid grid-cols-[repeat(var(--cols),minmax(0,1fr))] gap-1 sm:grid-cols-[repeat(var(--cols),minmax(0,1fr))_40px] sm:gap-1.5" style={{ ['--cols' as string]: cols, minWidth: cols > 5 ? cols * 74 : undefined }}>
        {Array.from({ length: rows }, (_, r) => [
          ...lines.rows[r].map((i) => {
            const s = slots[i];
            if (!s || s.kind === 'empty') return <span key={i} className="grid min-h-24 place-items-center rounded-lg border border-dashed border-card-border text-xs text-text-dim">Blank</span>;
            const title = s.kind === 'dealt' ? titleOf(s.tile) : s.square.label;
            const hours = s.kind === 'dealt' ? s.tile.hours : s.square.hours;
            const lock = s.kind === 'dealt' && s.lock;
            return (
              <button
                key={i}
                type="button"
                aria-pressed={sel === i}
                onClick={() => onSel(i)}
                className={cn(
                  'relative flex min-h-24 min-w-0 flex-col items-center justify-between gap-1 rounded-lg border px-0.5 py-1.5 text-center transition-colors sm:min-h-32 sm:p-2',
                  s.kind === 'kept' ? 'border-accent-green/60 bg-tile-completed' : 'border-tile-border bg-tile-bg hover:border-gold/50',
                  lock && 'border-gold/70',
                  sel === i && 'border-gold ring-1 ring-gold',
                )}
              >
                <Pic src={s.kind === 'dealt' ? s.tile.task.icon : s.square.icon} size={30} />
                <span className="line-clamp-4 w-full hyphens-auto break-words text-[11px] leading-tight tracking-tight sm:text-[13px] sm:tracking-normal">{title}</span>
                <span className="text-[11px] text-text-muted">{hours != null ? hoursText(hours) : 'No time'}</span>
                {lock && <LockMark />}
              </button>
            );
          }),
          <span key={`r${r}`} className="hidden sm:grid">{total(lines.rows[r])}</span>,
        ])}
        {lines.cols.map((l, c) => <span key={`c${c}`} className="hidden py-1 sm:grid">{total(l)}</span>)}
      </div>
    </div>
  );
}

function LockMark() {
  return (
    <svg width="12" height="14" viewBox="0 0 14 16" className="absolute right-1.5 top-1.5 text-gold" role="img" aria-label="Locked">
      <path d="M3 7V5a4 4 0 0 1 8 0v2" fill="none" stroke="currentColor" strokeWidth="2" />
      <rect x="1" y="7" width="12" height="8" rx="2" fill="currentColor" />
    </svg>
  );
}

function BoardFacts({ data, slots, days, noun }: { data: GeneratorData; slots: Slot[]; days: number; noun: string }) {
  const known = slots.flatMap((s): { title: string; hours: number; kept: boolean }[] =>
    s.kind === 'dealt' ? [{ title: titleOf(s.tile), hours: s.tile.hours, kept: false }] : s.kind === 'kept' && s.square.hours != null ? [{ title: s.square.label, hours: s.square.hours, kept: true }] : [],
  );
  if (!known.length) return null;
  const total = known.reduce((a, t) => a + t.hours, 0);
  const team = Math.max(1, Math.round(data.teamSize ?? 10));
  const longest = known.reduce((a, t) => (t.hours > a.hours ? t : a));
  const dealt = slots.flatMap((s) => (s.kind === 'dealt' ? [s.tile] : []));
  const auto = dealt.filter((t) => t.task.track !== 'screenshot').length;
  const sums = data.grid ? [...gridLines(data.grid).rows, ...gridLines(data.grid).cols].map((l) => lineHours(slots, l)) : [];
  return (
    <>
      <Facts
        title={data.grid ? 'This board' : 'This list'}
        rows={[
          ['All of it', `${Math.round(total).toLocaleString('en')} hours of play`],
          [`A team of ${team}`, `${hoursText(total / team / days)} a day each`],
          ...(sums.length ? [['Shortest and longest line', `${hoursText(Math.min(...sums))} and ${hoursText(Math.max(...sums))}`] as [string, string]] : []),
          [`Longest ${noun}`, `${longest.title}, ${hoursText(longest.hours)}`],
          ...(data.pointsMode ? [['Points', dealt.reduce((a, t) => a + pointsOf(t), 0).toLocaleString('en')] as [string, string]] : []),
          ['Tracks by itself', `${auto} of ${dealt.length} new`],
        ]}
      />
      {longest.kept && data.grid && longest.hours > maxHours(days) && (
        <p className="rounded-lg border border-amber-400/40 bg-amber-400/[0.08] p-3 text-sm">{longest.title} was already here and takes about {hoursText(longest.hours)}, so its row and column run long.</p>
      )}
    </>
  );
}
