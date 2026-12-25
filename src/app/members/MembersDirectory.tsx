'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import ViewSwitch from '@/components/ViewSwitch';
import { WIKI_ASSET_PREFIX, itemAssetUrl } from '@/lib/assetUrls';
import type { HiscoresRosterView } from '@/lib/hiscoresMembers';
import type { MemberSortKey as SortKey } from '@/lib/memberSort';
import {
  FILTER_LABEL,
  LIST_FROM,
  RANK_CHUNK,
  ROSTER_FILTERS,
  defaultSort,
  filterCounts,
  foldsFromParam,
  foldsToParam,
  inFilter,
  pageOf,
  rankGroups,
  rosterUnits,
  sortUnits,
  statColumns,
  viewerFirst,
  type Fold,
  type RosterFilter,
  type RosterPlayer,
  type RosterStats,
  type RosterUnit,
} from '@/lib/memberRoster';
import { normalizeRank } from '@/lib/rankRules';
import type { SupporterLook } from '@/lib/supporterStyle';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { rememberList } from './BackToMembers';
import NotOnAnvilPanel, { type PanelMember } from './NotOnAnvilPanel';
import type { RankLooks } from './RankBadge';
import RosterTable, { Pager } from './RosterTable';
import RankSection from './RankSection';
import WhoSheet from './WhoSheet';

// Players looking each other up. Filtering, sorting and paging happen in the browser, on a list the
// server already sent whole: a clan is hundreds of rows, so search is instant over everyone and costs
// the database nothing per keystroke. The rules are in lib/memberRoster; this holds the state.

type View = 'rank' | 'list';

/** The way each column sorts on first click: names A→Z, everything else highest (or most senior) first. */
const FIRST_DESC: Record<SortKey, boolean> = { name: false, rank: true, week: true, streak: true, ehp: true, ehb: true, xp: true };
const SORT_KEYS = Object.keys(FIRST_DESC) as SortKey[];

const PANEL_ENTRY = 'membersPanel';

const FILTER_NOTE: Partial<Record<RosterFilter, string>> = {
  guests: 'Guests join in without being in the clan.',
  notOnAnvil: 'Nobody has claimed these names on Anvil yet. Pick one to invite them.',
  alts: 'An alt is another character of a player already on the list.',
};

export default function MembersDirectory({
  players,
  stats,
  ranks,
  rankOrder,
  supporterLooks = {},
  boosters = {},
  hiscores,
}: {
  players: RosterPlayer[];
  stats: RosterStats;
  ranks: RankLooks;
  /** Ranks most senior first; a rank not on it (or a guest) sorts after every known one. */
  rankOrder: string[];
  /** Supporter look (tier and colours) by roster name; only supporters appear. */
  supporterLooks?: Record<string, SupporterLook>;
  /** This clan's boosting characters by name (lib/clanBoosts boosterMarks). */
  boosters?: Record<string, number>;
  /** Names not on Anvil, read from the hiscores (lib/hiscoresMembers). Clan insiders only. */
  hiscores?: HiscoresRosterView;
}) {
  const counts = useMemo(() => filterCounts(players), [players]);
  const firstView: View = counts.all > LIST_FROM ? 'list' : 'rank';
  const firstSort = useMemo(() => defaultSort(players), [players]);

  // The search, filter, view, sort, page and folded ranks live in the address (?q, ?show, ?view, ?sort,
  // ?dir, ?page, ?ranks), so opening somebody and coming back finds the list as it was left, and a
  // filtered list can be sent to someone.
  const params = useSearchParams();
  const who = params.get('who');
  const pageAt = useRef<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [filter, setFilter] = useState<RosterFilter>(() => ROSTER_FILTERS.find((f) => f === params.get('show')) ?? 'all');
  const [view, setView] = useState<View>(() => {
    const v = params.get('view');
    // A link that names a sort (the plugin's "Top accounts") means the table.
    return v === 'rank' || v === 'list' ? v : SORT_KEYS.some((k) => k === params.get('sort')) ? 'list' : firstView;
  });
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>(() => {
    const key = SORT_KEYS.find((k) => k === params.get('sort')) ?? firstSort;
    const dir = params.get('dir');
    return { key, desc: dir === 'asc' ? false : dir === 'desc' ? true : FIRST_DESC[key] };
  });
  const [page, setPage] = useState(() => Number(params.get('page')) || 1);
  const [folds, setFolds] = useState<Record<string, Fold>>(() => foldsFromParam(params.get('ranks')));
  const [choosing, setChoosing] = useState(false);
  const phone = useMediaQuery('(max-width: 639.98px)');

  useEffect(() => {
    pageAt.current ??= window.location.pathname;
    const t = setTimeout(() => {
      // A click may have left the page before this ran: never write the list's state on another one.
      if (window.location.pathname !== pageAt.current) return;
      const url = new URL(window.location.href);
      const put = (name: string, value: string | null) => (value ? url.searchParams.set(name, value) : url.searchParams.delete(name));
      put('q', query.trim() || null);
      put('show', filter === 'all' ? null : filter);
      put('sort', sort.key === firstSort ? null : sort.key);
      put('dir', sort.desc === FIRST_DESC[sort.key] ? null : sort.desc ? 'desc' : 'asc');
      // Spelled out beside a sort, which would otherwise open the table.
      put('view', view === firstView && !(view === 'rank' && sort.key !== firstSort) ? null : view);
      put('page', view === 'list' && page > 1 ? String(page) : null);
      put('ranks', foldsToParam(folds));
      url.searchParams.delete('rows');
      if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
      rememberList(url);
    }, 200);
    return () => clearTimeout(t);
    // `who` too: closing the panel steps back to an address that may be older than the list.
  }, [query, filter, view, sort, page, folds, firstSort, firstView, who]);

  // Somebody not on Anvil opens in a side panel with its own address (?who=), so Back closes it.
  const picked = useMemo((): PanelMember | null => {
    const m = who && hiscores ? players.find((x) => x.rsn.toLowerCase() === who.toLowerCase()) : undefined;
    const src = m && hiscores?.bySeat[m.id];
    return m && src && src.source !== 'anvil' ? { seatId: m.id, accountId: m.accountId, rsn: m.rsn, rank: m.rank, isGuest: m.isGuest, source: src.source } : null;
  }, [who, players, hiscores]);
  const openPanel = (rsn: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('who', rsn);
    if (picked) window.history.replaceState(null, '', url);
    // Marked, so closing it steps back over the entry it added (and a panel opened from a link doesn't).
    else window.history.pushState({ [PANEL_ENTRY]: true }, '', url);
  };
  const closePanel = () => {
    if ((window.history.state as Record<string, unknown> | null)?.[PANEL_ENTRY]) {
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('who');
    window.history.replaceState(null, '', url);
  };

  const { you, rest } = useMemo(() => viewerFirst(rosterUnits(players, filter, query), query), [players, filter, query]);
  const sorted = useMemo(() => sortUnits(rest, sort, stats, rankOrder), [rest, sort, stats, rankOrder]);
  // By filter and not by search, so a column does not come and go with each letter typed.
  const columns = useMemo(() => statColumns(players.filter((p) => filter === 'all' || inFilter(p, filter)), stats), [players, filter, stats]);
  const paged = pageOf(sorted, page);
  const nobody = !you && rest.length === 0;

  const pickFilter = (f: RosterFilter) => {
    setFilter(f);
    setPage(1);
  };
  const pickSort = (key: SortKey) => {
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: FIRST_DESC[key] }));
    setPage(1);
  };
  const turn = (to: number, fromBottom = false) => {
    setPage(to);
    if (fromBottom) top.current?.scrollIntoView({ block: 'start' });
  };
  const clear = () => {
    setQuery('');
    pickFilter('all');
  };

  // The one row link, whichever view draws it: a profile, or the side panel for a name not on Anvil.
  const open = (p: RosterPlayer, className: string, children: React.ReactNode) =>
    p.notOnAnvil && !p.mine ? (
      <button key={p.id} type="button" className={`${className} w-full text-left`} onClick={() => openPanel(p.rsn)}>
        {children}
      </button>
    ) : (
      <ClanLink key={p.id} href={`/members/${encodeURIComponent(p.rsn)}`} className={className}>
        {children}
      </ClanLink>
    );
  // Marked only where it tells people apart: a list with names not on Anvil on it.
  const row = { open, looks: supporterLooks, boosters, ranks, stats, markOnAnvil: counts.notOnAnvil > 0 };

  // A filter with nobody behind it is not offered, unless an address already picked it.
  const filters = ROSTER_FILTERS.filter((f) => f === 'all' || f === filter || (counts[f] > 0 && !(f === 'members' && counts.guests === 0)));
  const options = filters.map((f) => ({ key: f, label: FILTER_LABEL[f], count: counts[f] }));

  const sections: { key: string; title: string; icon: string | null; note?: string; count?: number; units: RosterUnit[]; yours?: boolean }[] =
    view === 'rank'
      ? [
          ...(you
            ? [{
                key: 'you',
                title: 'You',
                icon: null,
                note: you.alts.length > 0 ? `${NUMBER[you.alts.length + 1] ?? you.alts.length + 1} characters, one player` : rankWords(you.player, ranks),
                units: [you],
                yours: true,
              }]
            : []),
          ...rankGroups(rest, rankOrder).map((g) => ({
            key: g.kind === 'guests' ? 'guests*' : g.kind === 'none' ? 'none*' : g.key,
            title: g.kind === 'guests' ? 'Guests' : g.kind === 'none' ? 'No rank yet' : (ranks[g.key]?.title ?? g.key),
            icon: g.kind === 'guests' ? GUEST_ICON : g.kind === 'none' ? itemAssetUrl(HAMMER) : (ranks[g.key]?.icon ?? null),
            note:
              g.kind === 'guests' ? 'They join in without being in the clan' : g.kind === 'none' ? 'In the clan, but the game has not sent a rank' : undefined,
            count: g.units.length,
            units: g.units,
          })),
        ]
      : [];

  return (
    <div className="@container">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Who to show" className="flex flex-wrap gap-2 max-sm:hidden">
          {options.length > 1 &&
            options.map((o) => (
              <button
                key={o.key}
                type="button"
                aria-pressed={filter === o.key}
                onClick={() => pickFilter(o.key)}
                className={`h-10 whitespace-nowrap rounded-lg border px-3 text-sm transition-colors ${
                  filter === o.key ? 'border-gold bg-gold/15 text-gold-light' : 'border-card-border hover:border-gold/50'
                }`}
              >
                {o.label} <span className={`ml-0.5 tabular-nums ${filter === o.key ? '' : 'text-text-muted'}`}>{o.count.toLocaleString('en-US')}</span>
              </button>
            ))}
        </div>
        <div className="relative w-full sm:order-last sm:w-[260px]">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted">
            <circle cx="7" cy="7" r="4.4" />
            <path d="M10.4 10.4 14 14" />
          </svg>
          <Input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder={filter === 'all' ? `Search all ${counts.all.toLocaleString('en-US')} players` : `Search ${FILTER_LABEL[filter].toLowerCase()}`}
            aria-label="Search by name"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="h-11 rounded-lg bg-card-bg pl-9 sm:h-10"
          />
        </div>
        {options.length > 1 && (
          <button
            type="button"
            onClick={() => setChoosing(true)}
            aria-haspopup="dialog"
            className="flex h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-card-border bg-card-bg px-3 text-sm sm:hidden"
          >
            <span className="truncate">
              {FILTER_LABEL[filter]} {counts[filter].toLocaleString('en-US')}
            </span>
            <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden className="size-3 shrink-0 text-text-muted">
              <path d="m2.5 4.5 3.5 3.5 3.5-3.5" />
            </svg>
          </button>
        )}
        <div className="sm:ml-auto [&_button]:max-sm:min-h-11">
          <ViewSwitch
            label="How to lay out the list"
            value={view}
            onChange={setView}
            options={[
              { key: 'rank', label: 'By rank' },
              { key: 'list', label: 'List' },
            ]}
          />
        </div>
      </div>

      <div ref={top} className="scroll-mt-20">
        {nobody ? (
          <div className="mt-3.5 rounded-xl border border-card-border px-5 py-9 text-center text-sm text-text-muted">
            {players.length === 0 ? (
              'No members yet. A clan admin loads the list from the Anvil plugin.'
            ) : (
              <>
                No player matches.{' '}
                <button type="button" onClick={clear} className="font-semibold text-gold-light hover:underline max-sm:min-h-11">
                  Clear search and filters
                </button>
              </>
            )}
          </div>
        ) : view === 'rank' ? (
          sections.map(({ key, ...s }, i) => {
            // A phone opens on you and the first rank, or on whatever a search found.
            const first = !phone || i < 2 || !!query.trim();
            return (
              <RankSection
                key={key}
                {...s}
                row={row}
                isOpen={folds[key] ? folds[key] !== 'shut' : first}
                // Until the browser says how wide it is, the first paint folds by CSS alone.
                foldOnPhone={!folds[key] && i >= 2 && !query.trim()}
                limit={folds[key] === 'full' ? Infinity : RANK_CHUNK}
                onFold={(f) => setFolds((was) => ({ ...was, [key]: f }))}
              />
            );
          })
        ) : (
          <>
            <div className="mb-2.5 mt-4 flex items-center justify-between gap-5 text-sm text-text-muted">
              <p>
                <b className="font-semibold text-foreground">
                  {you ? 'You, then ' : ''}
                  {paged.total > 0 ? `${paged.from} to ${paged.to} of ${paged.total.toLocaleString('en-US')}` : 'nobody else'}.
                </b>{' '}
                {FILTER_NOTE[filter]}
              </p>
              <Pager page={paged.page} pages={paged.pages} onPage={(n) => turn(n)} className="max-sm:hidden" />
            </div>
            <RosterTable you={you} units={paged.rows} columns={columns} sort={sort} onSort={pickSort} row={row} />
            <Pager page={paged.page} pages={paged.pages} onPage={(n) => turn(n, true)} className="mt-4 justify-center" />
            {columns.length > 0 && (
              <p className="mt-3 text-xs text-text-muted">
                Numbers come from the latest hiscores check, and only players who have one show one.
                {columns.includes('week') && ' 7 days is efficient hours gained this week, and an arrow is places moved since last week.'}
                {columns.includes('streak') && ' A streak is weeks in a row with 3 or more active days.'}
              </p>
            )}
          </>
        )}
      </div>

      {choosing && <WhoSheet options={options} value={filter} onPick={pickFilter} onClose={() => setChoosing(false)} />}
      {picked && hiscores && <NotOnAnvilPanel key={picked.seatId} member={picked} view={hiscores} onClose={closePanel} />}
    </div>
  );
}

const HAMMER = 2347;
const GUEST_ICON = `${WIKI_ASSET_PREFIX}Clan_icon_-_Guest.png`;
const NUMBER: Record<number, string> = { 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five' };

function rankWords(p: RosterPlayer, ranks: RankLooks): string {
  if (p.isGuest) return 'Guest';
  const look = ranks[normalizeRank(p.rank) ?? ''];
  return look?.title ?? 'No clan rank yet';
}
