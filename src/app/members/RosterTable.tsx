'use client';

import { BoosterMark } from '@/components/ClanBoost';
import SupporterName from '@/components/SupporterName';
import type { MemberSortKey as SortKey } from '@/lib/memberSort';
import { pageButtons, statOf, type RosterPlayer, type RosterStats, type RosterUnit, type StatKey } from '@/lib/memberRoster';
import { normalizeRank } from '@/lib/rankRules';
import type { SupporterLook } from '@/lib/supporterStyle';
import RankBadge, { Face, type RankLooks } from './RankBadge';

/** What every row needs, whichever view draws it. */
export interface RowProps {
  /** Wraps a row in its link (or the button that opens the side panel). */
  open: (p: RosterPlayer, className: string, children: React.ReactNode) => React.ReactNode;
  looks: Record<string, SupporterLook>;
  boosters: Record<string, number>;
  ranks: RankLooks;
  stats: RosterStats;
  /** Say who is on Anvil: only where somebody listed is not. */
  markOnAnvil: boolean;
}

export function xpWords(xp: number): string {
  if (xp >= 1_000_000_000) return `${(xp / 1_000_000_000).toFixed(2)}B`;
  if (xp >= 1_000_000) return `${(xp / 1_000_000).toFixed(1)}M`;
  if (xp >= 1_000) return `${(xp / 1_000).toFixed(0)}K`;
  return xp.toLocaleString('en-US');
}

const hours = (h: number) => (h >= 100 ? Math.round(h).toLocaleString('en-US') : h.toFixed(1));

/** Heading, width in the table, how the cell prints, and how a phone's line says it. */
const STAT: Record<StatKey, { label: string; width: string; cell: (v: number) => string; words: (v: number) => string }> = {
  week: { label: '7 days', width: '64px', cell: (v) => `+${v.toFixed(1)}h`, words: (v) => `+${v.toFixed(1)}h in 7 days` },
  streak: { label: 'Streak', width: '72px', cell: (v) => `${v} ${v === 1 ? 'week' : 'weeks'}`, words: (v) => `${v} week streak` },
  ehp: { label: 'Hours played', width: '88px', cell: hours, words: (v) => `${hours(v)}h played` },
  ehb: { label: 'Hours bossed', width: '92px', cell: hours, words: (v) => `${hours(v)}h bossed` },
  xp: { label: 'XP', width: '64px', cell: xpWords, words: (v) => `${xpWords(v)} XP` },
};

export function PlayerName({ p, row, delta = 0 }: { p: RosterPlayer; row: RowProps; delta?: number }) {
  const look = row.looks[p.rsn];
  return (
    <span className="flex min-w-0 items-center gap-2 text-[15px] font-semibold">
      <SupporterName name={p.rsn} tier={look?.tier} style={look?.style} tenure={look?.tenure} className="truncate" plain />
      {row.boosters[p.rsn] ? <BoosterMark count={row.boosters[p.rsn]} /> : null}
      {p.mine && p.altOf == null && <span className="shrink-0 rounded bg-gold px-1.5 text-xs font-bold leading-[18px] text-brown-dark">You</span>}
      {delta !== 0 && (
        <span
          className={`shrink-0 text-[11px] font-normal tabular-nums ${delta > 0 ? 'text-accent-green-light' : 'text-red-400'}`}
          title={`${delta > 0 ? 'Up' : 'Down'} ${Math.abs(delta)} ${Math.abs(delta) === 1 ? 'place' : 'places'} since last week`}
        >
          {delta > 0 ? '▲' : '▼'}
          {Math.abs(delta)}
        </span>
      )}
    </span>
  );
}

/** Seven days of gains as a small line. Only for somebody who gained: a flat one says nothing. */
function Spark({ points }: { points: number[] }) {
  const max = Math.max(...points, 0.01);
  const [w, h] = [76, 20];
  const step = points.length > 1 ? w / (points.length - 1) : w;
  const coords = points.map((v, i) => [2 + i * step, h - 2 - (v / max) * (h - 5)] as const);
  const [lastX, lastY] = coords[coords.length - 1] ?? [w, h];
  return (
    <svg width={w + 4} height={h + 2} viewBox={`0 0 ${w + 4} ${h + 2}`} aria-hidden className="shrink-0 overflow-visible">
      <polyline points={coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} fill="none" stroke="var(--gold-dark)" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lastX} cy={lastY} r="2.4" fill="var(--gold)" />
    </svg>
  );
}

/** Everyone in one table that sorts. Where there is no room for columns each row is a short block. */
export default function RosterTable({
  you,
  units,
  columns,
  sort,
  onSort,
  row,
}: {
  you: RosterUnit | null;
  units: RosterUnit[];
  columns: StatKey[];
  sort: { key: SortKey; desc: boolean };
  onSort: (key: SortKey) => void;
  row: RowProps;
}) {
  // The wide one has the week's line beside its number.
  const grid = {
    '--cols': `minmax(0,1fr) 132px ${columns.map((c) => STAT[c].width).join(' ')}`,
    '--cols-wide': `minmax(0,1fr) 150px ${columns.map((c) => (c === 'week' ? '156px' : STAT[c].width)).join(' ')}`,
  } as React.CSSProperties;
  const shape = '@3xl:grid @3xl:grid-cols-[var(--cols)] @3xl:gap-x-3.5 @5xl:grid-cols-[var(--cols-wide)]';

  const heading = (key: SortKey, label: string, right = false) => {
    const on = sort.key === key;
    const way = key === 'name' ? (sort.desc ? 'Z to A' : 'A to Z') : key === 'rank' ? (sort.desc ? 'most senior first' : 'newest ranks first') : sort.desc ? 'highest first' : 'lowest first';
    return (
      <button
        key={key}
        type="button"
        onClick={() => onSort(key)}
        aria-label={on ? `${label}, sorted ${way}. Click to reverse.` : `Sort by ${label}`}
        className={`inline-flex min-h-11 items-center gap-1 whitespace-nowrap ${right ? '@3xl:justify-end' : ''} ${on ? 'text-gold-light' : 'text-text-muted hover:text-foreground'}`}
      >
        {label}
        {on && (
          <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden>
            <path d={sort.desc ? 'M4 6.5 1 2h6z' : 'M4 1.5 7 6H1z'} fill="currentColor" />
          </svg>
        )}
      </button>
    );
  };

  const line = (p: RosterPlayer, under: boolean) => {
    const rank = p.isGuest || !p.rank ? undefined : row.ranks[normalizeRank(p.rank) ?? ''];
    const mv = row.stats.movement[p.id];
    const said = columns.flatMap((c) => {
      const v = statOf(p, c, row.stats);
      return v == null ? [] : [{ c, v }];
    });
    const sub = p.altWords ? `${p.altWords}${p.isGuest ? ', guest' : ''}` : p.isGuest ? 'Guest' : row.markOnAnvil && !p.notOnAnvil && !p.mine ? 'On Anvil' : null;
    return row.open(
      p,
      `block min-h-[54px] border-t border-card-border-soft px-3 py-1.5 transition-colors hover:bg-card-bg-hover @3xl:items-center @3xl:pr-[18px] ${shape} ${
        p.mine ? 'bg-gold/10' : 'bg-brown-light'
      }`,
      <>
        <span className={`relative flex min-w-0 items-center gap-3 ${under ? 'pl-7' : ''}`}>
          {under && <span aria-hidden className="absolute -top-4 left-3 h-9 w-2.5 rounded-bl-[5px] border-b border-l border-text-dim" />}
          <Face name={p.rsn} src={p.face} />
          <span className="min-w-0 flex-1 leading-tight">
            <PlayerName p={p} row={row} delta={mv?.delta} />
            {sub && <span className={`block truncate text-[12.5px] ${p.isGuest && !p.altWords ? 'text-[#e6c88a]' : 'text-text-muted'}`}>{sub}</span>}
          </span>
          {rank && (
            <span className="max-w-[45%] shrink-0 @3xl:hidden">
              <RankBadge look={rank} />
            </span>
          )}
        </span>
        <span className="hidden min-w-0 @3xl:block">{rank && <RankBadge look={rank} />}</span>
        {said.length > 0 && (
          <span className={`block pt-0.5 text-[13px] text-text-muted @3xl:hidden ${under ? 'pl-[82px]' : 'pl-[54px]'}`}>
            {said.map(({ c, v }) => STAT[c].words(v)).join(', ')}
          </span>
        )}
        {columns.map((c) => {
          const v = statOf(p, c, row.stats);
          return (
            <span key={c} className="hidden items-center justify-end gap-3 text-right text-[15px] tabular-nums @3xl:flex">
              {v != null && (
                <>
                  {c === 'week' && mv && (
                    <span className="hidden @5xl:block">
                      <Spark points={mv.spark} />
                    </span>
                  )}
                  {STAT[c].cell(v)}
                </>
              )}
            </span>
          );
        })}
      </>,
    );
  };

  return (
    <div style={grid} className="overflow-hidden rounded-xl border border-card-border">
      <div className={`flex flex-wrap gap-x-4 bg-card-bg px-3 text-[13px] @3xl:pr-[18px] ${shape}`}>
        {heading('name', 'Player')}
        {heading('rank', 'Clan rank')}
        {columns.map((c) => heading(c, STAT[c].label, true))}
      </div>
      {[...(you ? [you] : []), ...units].flatMap((u) => [line(u.player, false), ...u.alts.map((a) => line(a, true))])}
    </div>
  );
}

export function Pager({ page, pages, onPage, className = '' }: { page: number; pages: number; onPage: (n: number) => void; className?: string }) {
  if (pages < 2) return null;
  const button = 'h-11 min-w-11 rounded-[7px] border px-2.5 text-center transition-colors disabled:cursor-default disabled:opacity-35 sm:h-9 sm:min-w-9';
  return (
    <nav aria-label="Pages" className={`flex flex-wrap items-center gap-1.5 whitespace-nowrap text-sm text-text-muted ${className}`}>
      <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} className={`${button} border-card-border text-foreground enabled:hover:border-gold/50`}>
        Back
      </button>
      {pageButtons(page, pages).map((n, i) =>
        n == null ? (
          <span key={`gap-${i}`} aria-hidden>
            …
          </span>
        ) : (
          <button
            key={n}
            type="button"
            onClick={() => onPage(n)}
            aria-label={`Page ${n}`}
            aria-current={n === page ? 'page' : undefined}
            className={`${button} ${n === page ? 'border-gold text-gold-light' : 'border-card-border text-foreground hover:border-gold/50'}`}
          >
            {n}
          </button>
        ),
      )}
      <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages} className={`${button} border-card-border text-foreground enabled:hover:border-gold/50`}>
        Next
      </button>
    </nav>
  );
}
