'use client';

// The board a generator deals, as both of them show it: the event tool (admin, Edit board) and the
// public page. The grid, one tile's panel, the mix switches and the facts beside it.

import { useState, type ReactNode } from 'react';
import { amountsOf, deal, hoursText, pointsOf, titleOf, TRACK_TEXT } from '@/lib/boardGen/deal';
import { gridLines, lineHours, maxHours, swapsFor, type BoardSettings, type Slot } from '@/lib/boardGen/board';
import { MIX_NAMES, MIXES, type DealtTile, type Mix, type PoolTask } from '@/lib/boardGen/types';
import { cn } from '@/lib/utils';
import { btn, Facts, LevelTag, link, Pic } from './parts';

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

/** One square's panel: shorter or longer, lock, leave out, or swap it for something about as long. */
export function TilePanel({ index, slots, pool, settings, seed, pointsMode = false, onReplace, onLeaveOut, onClose }: {
  index: number;
  slots: Slot[];
  pool: readonly PoolTask[];
  settings: BoardSettings;
  seed: number;
  pointsMode?: boolean;
  onReplace: (slot: Slot) => void;
  onLeaveOut: (tile: DealtTile) => void;
  onClose: () => void;
}) {
  const [more, setMore] = useState(0);
  const slot = slots[index];
  if (!slot || slot.kind === 'empty') return null;
  if (slot.kind === 'kept') {
    return (
      <div>
        <Heading icon={slot.square.icon} title={slot.square.label} sub={slot.square.hours != null ? `About ${hoursText(slot.square.hours)}` : 'Anvil has no time for this one'} />
        <p className="text-sm text-text-muted">This tile was already on your board, so the generator leaves it alone.</p>
        <button type="button" onClick={onClose} className={cn(link, 'mt-2')}>Close</button>
      </div>
    );
  }
  const { tile, lock } = slot;
  const sizes = amountsOf(tile.task).map((n) => deal(tile.task, n)).filter((t) => t.hours <= maxHours(settings.days));
  const at = sizes.findIndex((t) => t.n === tile.n);
  const swaps = swapsFor(tile, slots, pool, settings, seed + index * 97 + more);
  return (
    <div>
      <Heading
        icon={tile.task.icon}
        title={titleOf(tile)}
        sub={`${pointsMode ? `${pointsOf(tile)} points, about` : 'About'} ${hoursText(tile.hours)}. ${TRACK_TEXT[tile.task.track]}.`}
        tag={<LevelTag level={tile.task.level} />}
      />
      <div className="flex flex-wrap gap-2">
        {sizes.length > 1 && (
          <>
            <button type="button" disabled={at <= 0} onClick={() => onReplace({ ...slot, tile: sizes[at - 1] })} className={btn}>Less</button>
            <button type="button" disabled={at < 0 || at >= sizes.length - 1} onClick={() => onReplace({ ...slot, tile: sizes[at + 1] })} className={btn}>More</button>
          </>
        )}
        <button type="button" onClick={() => onReplace({ ...slot, lock: !lock })} className={btn}>{lock ? 'Unlock' : 'Lock it in'}</button>
        <button type="button" onClick={() => onLeaveOut(tile)} className={btn}>Leave it out</button>
      </div>
      <p className="mb-1 mt-4 text-xs text-text-muted">Swap for something about as long</p>
      {swaps.map((t) => (
        <button key={t.task.id} type="button" onClick={() => onReplace({ kind: 'dealt', tile: t, lock })} className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 text-left text-sm hover:bg-card-bg-hover">
          <Pic src={t.task.icon} size={28} />
          <span className="min-w-0 flex-1">{titleOf(t)}</span>
          <span className="text-xs text-text-muted">{hoursText(t.hours)}</span>
        </button>
      ))}
      {!swaps.length && <p className="text-sm text-text-muted">Nothing else fits. Turn on more of the mix.</p>}
      <div className="mt-2 flex gap-4">
        {swaps.length > 0 && <button type="button" onClick={() => setMore(more + 1)} className={link}>Show others</button>}
        <button type="button" onClick={onClose} className={link}>Close</button>
      </div>
    </div>
  );
}

/** Tap a kind for more of it, or none. */
export function MixPicker({ mix, onChange }: { mix: BoardSettings['mix']; onChange: (mix: BoardSettings['mix']) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {MIXES.map((m) => {
        const v = mix[m];
        const next = ((v + 1) % 3) as 0 | 1 | 2;
        return (
          <button
            key={m}
            type="button"
            aria-label={`${MIX_NAMES[m]}: ${['none', 'some', 'lots'][v]}`}
            onClick={() => {
              const changed: Record<Mix, 0 | 1 | 2> = { ...mix, [m]: next };
              // Something has to be on. The last one skips "none".
              if (MIXES.every((k) => changed[k] === 0)) changed[m] = 1;
              onChange(changed);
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
  );
}

export function BoardGrid({ grid, slots, sel, onSel }: { grid: { rows: number; cols: number }; slots: Slot[]; sel: number | null; onSel: (i: number) => void }) {
  const { rows, cols } = grid;
  const lines = gridLines(grid);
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

export function BoardFacts({ grid, pointsMode = false, teamSize = null, slots, days, noun }: { grid: { rows: number; cols: number } | null; pointsMode?: boolean; teamSize?: number | null; slots: Slot[]; days: number; noun: string }) {
  const known = slots.flatMap((s): { title: string; hours: number; kept: boolean }[] =>
    s.kind === 'dealt' ? [{ title: titleOf(s.tile), hours: s.tile.hours, kept: false }] : s.kind === 'kept' && s.square.hours != null ? [{ title: s.square.label, hours: s.square.hours, kept: true }] : [],
  );
  if (!known.length) return null;
  const total = known.reduce((a, t) => a + t.hours, 0);
  const team = Math.max(1, Math.round(teamSize ?? 10));
  const longest = known.reduce((a, t) => (t.hours > a.hours ? t : a));
  const dealt = slots.flatMap((s) => (s.kind === 'dealt' ? [s.tile] : []));
  const auto = dealt.filter((t) => t.task.track !== 'screenshot').length;
  const sums = grid ? [...gridLines(grid).rows, ...gridLines(grid).cols].map((l) => lineHours(slots, l)) : [];
  return (
    <>
      <Facts
        title={grid ? 'This board' : 'This list'}
        rows={[
          ['All of it', `${Math.round(total).toLocaleString('en')} hours of play`],
          [`A team of ${team}`, `${hoursText(total / team / days)} a day each`],
          ...(sums.length ? [['Shortest and longest line', `${hoursText(Math.min(...sums))} and ${hoursText(Math.max(...sums))}`] as [string, string]] : []),
          [`Longest ${noun}`, `${longest.title}, ${hoursText(longest.hours)}`],
          ...(pointsMode ? [['Points', dealt.reduce((a, t) => a + pointsOf(t), 0).toLocaleString('en')] as [string, string]] : []),
          ['Tracks by itself', `${auto} of ${dealt.length}${dealt.length < slots.length ? ' new' : ''}`],
        ]}
      />
      {longest.kept && grid && longest.hours > maxHours(days) && (
        <p className="rounded-lg border border-amber-400/40 bg-amber-400/[0.08] p-3 text-sm">{longest.title} was already here and takes about {hoursText(longest.hours)}, so its row and column run long.</p>
      )}
    </>
  );
}
