/* eslint-disable @next/next/no-img-element -- rank icons through our own proxy */
'use client';

import { BoosterMark } from '@/components/ClanBoost';
import SupporterName from '@/components/SupporterName';
import type { MemberSortKey } from '@/lib/memberSort';
import { pageButtons, statOf, type RosterPlayer, type RosterStats, type RosterUnit, type StatKey } from '@/lib/memberRoster';
import { shortAmount, xpShort, type MemberWeek, type WeekMetric } from '@/lib/memberWeek';
import { normalizeRank } from '@/lib/rankRules';
import type { SupporterLook } from '@/lib/supporterStyle';
import AccountBadge from './AccountBadge';
import { Face, RankIcon, type RankLooks } from './RankBadge';
import { MetricIcon } from './WeekRace';

/** The table's columns, and what somebody did of one boss or skill. */
export type SortKey = MemberSortKey | 'did';

/** What every row needs. */
export interface RowProps {
  /** Wraps a row in the link that opens the side panel. */
  open: (p: RosterPlayer, className: string, children: React.ReactNode) => React.ReactNode;
  looks: Record<string, SupporterLook>;
  boosters: Record<string, number>;
  ranks: RankLooks;
  stats: RosterStats;
  week: MemberWeek;
  /** Titles held, by seat. */
  held: Map<number, WeekMetric[]>;
  /** The one boss or skill the list is cut to. */
  did: string | null;
}

/** One block of the table: everyone, or one rank under its own heading. */
export interface TableGroup {
  key: string;
  heading?: { title: string; icon: string | null; note: string; count: number; isOpen: boolean; onFold: () => void };
  units: RosterUnit[];
  /** "Show all 40", when this block is cut short. */
  more?: { label: string; onClick: () => void };
}

const hours = (h: number) => (h >= 100 ? Math.round(h).toLocaleString('en-US') : h.toFixed(1));

const STAT: Record<StatKey, { label: string; title: string; width: string; cell: (v: number) => string; words: (v: number) => string }> = {
  week: { label: 'Week', title: 'Hours this week', width: '68px', cell: (v) => `${v.toFixed(1)}h`, words: (v) => `${v.toFixed(1)}h` },
  streak: { label: 'Streak', title: 'Weeks in a row with 3 or more active days', width: '80px', cell: (v) => `${v} ${v === 1 ? 'week' : 'weeks'}`, words: (v) => `${v} ${v === 1 ? 'week' : 'weeks'}` },
  ehp: { label: 'Played', title: 'Hours played, all time', width: '68px', cell: hours, words: (v) => `${hours(v)}h` },
  ehb: { label: 'Bossed', title: 'Hours bossed, all time', width: '72px', cell: hours, words: (v) => `${hours(v)}h` },
  xp: { label: 'XP', title: 'Total XP', width: '76px', cell: xpShort, words: (v) => `${xpShort(v)} XP` },
};

function topsWords(held: WeekMetric[]): string {
  const say = held.slice(0, 2).map((m) => (m.kind === 'hours' ? 'hours played' : m.label));
  return `Tops ${say.join(held.length > 2 ? ', ' : ' and ')}${held.length > 2 ? ` and ${held.length - 2} more` : ''}`;
}

export default function RosterTable({
  groups,
  columns,
  sort,
  onSort,
  row,
}: {
  groups: TableGroup[];
  columns: StatKey[];
  sort: { key: SortKey; desc: boolean };
  onSort: (key: SortKey) => void;
  row: RowProps;
}) {
  const grid = { '--cols': `minmax(0,1.15fr) minmax(0,1.1fr) ${columns.map((c) => STAT[c].width).join(' ')}` } as React.CSSProperties;
  const shape = '@3xl:grid @3xl:grid-cols-[var(--cols)] @3xl:gap-x-3.5';

  const heading = (key: SortKey, label: string, title = label, right = false) => {
    const on = sort.key === key;
    const way = key === 'name' ? (sort.desc ? 'Z to A' : 'A to Z') : sort.desc ? 'highest first' : 'lowest first';
    return (
      <button
        key={key}
        type="button"
        onClick={() => onSort(key)}
        title={title}
        aria-label={on ? `${title}, sorted ${way}. Click to reverse.` : `Sort by ${title}`}
        className={`inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap ${right ? '@3xl:justify-end' : ''} ${on ? 'text-gold-light' : 'text-text-muted hover:text-foreground'}`}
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
    const mine = p.mine && p.altOf == null;
    const look = row.looks[p.rsn];
    const delta = row.stats.movement[p.id]?.delta ?? 0;
    const held = row.held.get(p.id) ?? [];
    const tops = new Set(held.map((m) => m.key));
    const did = (row.week.acts[p.id] ?? []).flatMap(([k, v]) => (row.week.metrics[k] ? [{ m: row.week.metrics[k], v }] : []));
    if (row.did) did.sort((a, b) => Number(b.m.key === row.did) - Number(a.m.key === row.did));
    const sub = p.offHiscores ? 'No longer on the hiscores' : p.altWords ? `${p.altWords}${p.isGuest ? ', guest' : ''}` : held.length ? topsWords(held) : p.isGuest ? 'Guest' : (rank?.title ?? 'No rank yet');
    // A phone has room for one figure: the one the list is sorted by.
    const one: StatKey = sort.key === 'name' || sort.key === 'rank' || sort.key === 'did' ? 'week' : sort.key;
    const oneValue = statOf(p, one, row.stats);
    return row.open(
      p,
      `grid min-h-[60px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-t border-card-border-soft px-3.5 py-2 text-left transition-colors hover:bg-card-bg-hover @3xl:px-4 ${shape} ${p.mine ? 'bg-[#241c0c]' : 'bg-brown-light'}`,
      <>
        <span className={`relative flex min-w-0 items-center gap-3 ${under ? 'pl-7' : ''}`}>
          {under && <span aria-hidden className="absolute -top-4 left-3 h-9 w-2.5 rounded-bl-[5px] border-b border-l border-text-dim" />}
          <Face name={p.rsn} src={p.face} icon={did[0]?.m.icon} online={p.online} active={did.length > 0} />
          <span className="min-w-0 leading-tight">
            <span className="flex min-w-0 items-center gap-[7px] text-[15px] font-semibold">
              <AccountBadge type={p.type} />
              <SupporterName name={p.rsn} tier={look?.tier} style={look?.style} tenure={look?.tenure} className="truncate" plain />
              <RankIcon look={rank} />
              {row.boosters[p.rsn] ? <BoosterMark count={row.boosters[p.rsn]} /> : null}
              {mine && <span className="shrink-0 rounded bg-gold px-1.5 text-xs font-bold leading-[18px] text-brown-dark">You</span>}
              {delta !== 0 && (
                <span
                  className={`shrink-0 text-xs font-normal tabular-nums ${delta > 0 ? 'text-accent-green-light' : 'text-red-400'}`}
                  title={`${delta > 0 ? 'Up' : 'Down'} ${Math.abs(delta)} ${Math.abs(delta) === 1 ? 'place' : 'places'} since last week`}
                >
                  {delta > 0 ? '▲' : '▼'}
                  {Math.abs(delta)}
                </span>
              )}
            </span>
            <span className="block truncate text-[13px] text-text-muted">{sub}</span>
          </span>
        </span>
        <span className="whitespace-nowrap text-right text-[15px] tabular-nums @3xl:hidden">{oneValue != null && STAT[one].words(oneValue)}</span>
        <span className={`flex min-w-0 flex-wrap gap-x-3.5 gap-y-1 text-sm @max-3xl:col-span-2 ${under ? '@max-3xl:pl-[82px]' : '@max-3xl:pl-[54px]'} ${did.length ? '' : '@max-3xl:hidden'}`}>
          {did.slice(0, 3).map(({ m, v }) => (
            <span
              key={m.key}
              title={`${m.label}${tops.has(m.key) ? ', the most in the clan' : ''}`}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums ${tops.has(m.key) ? 'font-semibold text-gold-light' : ''}`}
            >
              <MetricIcon icon={m.icon} alt={m.label} className="size-5" />
              {shortAmount(m, v)}
            </span>
          ))}
        </span>
        {columns.map((c) => {
          const v = statOf(p, c, row.stats);
          return (
            <span key={c} className="hidden whitespace-nowrap text-right text-[15px] tabular-nums @3xl:block">
              {v != null && STAT[c].cell(v)}
            </span>
          );
        })}
      </>,
    );
  };

  const wide = 'min-h-[50px] w-full border-t border-card-border text-center font-semibold text-gold-light hover:bg-card-bg-hover';
  return (
    <div style={grid} className="overflow-hidden rounded-[14px] border border-card-border bg-brown-light">
      <div className={`flex gap-x-4 overflow-x-auto bg-card-bg px-3.5 text-[13px] [scrollbar-width:none] @3xl:px-4 ${shape}`}>
        {heading('name', 'Player')}
        {row.did ? heading('did', row.week.metrics[row.did]?.label ?? 'This week') : <span className="flex items-center text-text-muted @max-3xl:hidden">{row.week.over ? 'Last week' : 'This week'}</span>}
        {columns.map((c) => heading(c, STAT[c].label, c === 'week' && row.week.over ? 'Hours last week' : STAT[c].title, true))}
      </div>
      {groups.map((g) => (
        <section key={g.key}>
          {g.heading && (
            <h3>
              <button type="button" onClick={g.heading.onFold} aria-expanded={g.heading.isOpen} className="flex min-h-[50px] w-full items-center gap-3 border-t border-card-border bg-tile-bg px-3.5 text-left @3xl:px-4">
                {g.heading.icon && <img src={g.heading.icon} alt="" width={22} height={22} className="size-[22px] shrink-0 object-contain [image-rendering:pixelated]" />}
                <span className="display truncate text-lg font-semibold">{g.heading.title}</span>
                <span className="min-w-0 truncate text-sm text-text-muted">
                  {g.heading.count.toLocaleString('en-US')}, {g.heading.note}
                </span>
                <span className="ml-auto shrink-0 text-sm font-semibold text-gold-light">{g.heading.isOpen ? 'Fold' : 'Show'}</span>
              </button>
            </h3>
          )}
          {(g.heading?.isOpen ?? true) && (
            <>
              {g.units.flatMap((u) => [line(u.player, false), ...u.alts.map((a) => line(a, true))])}
              {g.more && (
                <button type="button" onClick={g.more.onClick} className={wide}>
                  {g.more.label}
                </button>
              )}
            </>
          )}
        </section>
      ))}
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
