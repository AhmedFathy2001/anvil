'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSearchParams } from 'next/navigation';
import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import Select from '@/components/Select';
import ViewSwitch from '@/components/ViewSwitch';
import { isRosterType, ROSTER_TYPES, rosterTypeBadgeFile, rosterTypeLabel, type RosterType } from '@/lib/accountType';
import { itemAssetUrl, WIKI_ASSET_PREFIX, wikiImageUrl } from '@/lib/assetUrls';
import type { HiscoresRosterView } from '@/lib/hiscoresMembers';
import type { ClanAnalytics, RosterEvent } from '@/lib/memberProfile';
import {
  CUT_FROM,
  FILTER_LABEL,
  FIRST_ROWS,
  RANK_CHUNK,
  VIEWER_FILTERS,
  defaultSort,
  foldsFromParam,
  foldsToParam,
  headcounts,
  pageOf,
  rankGroups,
  rosterUnits,
  sortUnits,
  statColumns,
  statOf,
  type Fold,
  type RosterFilter,
  type RosterPlayer,
  type RosterStats,
  type RosterUnit,
  type Viewer,
} from '@/lib/memberRoster';
import { playsLike, rivals, titlesHeld, weekTitles, type Happening, type MemberWeek } from '@/lib/memberWeek';
import { normalizeRank } from '@/lib/rankRules';
import type { SupporterLook } from '@/lib/supporterStyle';
import { rememberList } from './BackToMembers';
import ClanPulse from './ClanPulse';
import PlayerSheet from './PlayerSheet';
import type { RankLooks } from './RankBadge';
import RosterSources from './RosterSources';
import RosterTable, { Pager, type RowProps, type SortKey, type TableGroup } from './RosterTable';
import WeekRace, { MetricIcon } from './WeekRace';
import WeekSide from './WeekSide';

// The roster tab: this week's titles, what just happened, and everyone. Filtering, sorting and paging
// happen in the browser, on a list the server already sent whole: a clan is hundreds of rows, so search
// is instant over everyone and costs the database nothing per keystroke. The rules are in
// lib/memberRoster and lib/memberWeek; this holds the state.

type View = 'list' | 'rank';

/** The way each column sorts on first click: names A to Z, everything else highest (or most senior) first. */
const FIRST_DESC: Record<SortKey, boolean> = { name: false, rank: true, week: true, streak: true, ehp: true, ehb: true, xp: true, did: true };
const SORT_KEYS = Object.keys(FIRST_DESC) as SortKey[];

const PANEL_ENTRY = 'membersPanel';

/**
 * Whose panel the address names, read from the address itself. useSearchParams follows it only once the
 * router is free: with anything still loading (the page refreshing behind you) the address changed on a
 * click and the panel never came until a reload. This one answers the click.
 */
const panelListeners = new Set<() => void>();
const panelMoved = () => panelListeners.forEach((f) => f());
function followPanel(onChange: () => void) {
  panelListeners.add(onChange);
  window.addEventListener('popstate', onChange);
  return () => {
    panelListeners.delete(onChange);
    window.removeEventListener('popstate', onChange);
  };
}
const panelInAddress = () => new URLSearchParams(window.location.search).get('who');

/** A clan that has only just arrived is all new faces: the filter says nothing past this share. */
const NEW_AT_MOST = 0.5;

export interface RosterData {
  players: RosterPlayer[];
  stats: RosterStats;
  week: MemberWeek;
  viewer: Viewer;
  /** Guests compete for titles here. */
  countGuests: boolean;
  /** Roster names a stranger is not shown, counted. */
  unlisted: number;
  ranks: RankLooks;
  /** Ranks most senior first; a rank not on it (or a guest) sorts after every known one. */
  rankOrder: string[];
  happened: Happening[];
  /** Names that left in the last month; null for anyone but a member. */
  left: string[] | null;
  analytics: ClanAnalytics;
  rosterLog: RosterEvent[];
  tracked: number;
  /** Supporter look (tier and colours) by roster name; only supporters appear. */
  supporterLooks: Record<string, SupporterLook>;
  /** This clan's boosting characters by name (lib/clanBoosts boosterMarks). */
  boosters: Record<string, number>;
  /** Names not on Anvil, read from the hiscores (lib/hiscoresMembers). Clan insiders only. */
  hiscores?: HiscoresRosterView;
  hallHref: string;
  ask: { clanName: string; href: string } | null;
}

export default function MembersDirectory({ onTab, ...d }: RosterData & { onTab: (tab: 'records' | 'lately') => void }) {
  const { players, stats, week, viewer, ranks, rankOrder, hiscores } = d;
  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const byName = useMemo(() => new Map(players.map((p) => [p.rsn, p])), [players]);
  const mine = useMemo(() => new Set(players.filter((p) => p.mine).map((p) => p.id)), [players]);
  const me = useMemo(() => players.find((p) => p.mine && p.altOf == null) ?? players.find((p) => p.mine) ?? null, [players]);
  const titles = useMemo(() => weekTitles(players.filter((p) => d.countGuests || !p.isGuest), week), [players, week, d.countGuests]);
  const held = useMemo(() => titlesHeld(titles), [titles]);
  const heads = useMemo(() => headcounts(players), [players]);
  const firstSort: SortKey = useMemo(() => defaultSort(players, stats), [players, stats]);

  // Who each filter keeps. Null is everyone.
  const keepers = useMemo((): Record<RosterFilter, ((p: RosterPlayer) => boolean) | null> => {
    const alike = me ? playsLike(week, players, me.id) : new Set<number>();
    const near = me ? rivals(titles, me.id) : new Set<number>();
    return {
      all: null,
      online: (p) => !!p.online,
      alike: (p) => alike.has(p.id) && !p.mine,
      rivals: (p) => near.has(p.id) && !p.mine,
      new: (p) => !!p.isNew,
    };
  }, [me, players, titles, week]);
  const counts = useMemo(
    () => Object.fromEntries(Object.entries(keepers).map(([k, f]) => [k, f ? players.filter(f).length : heads.all])) as Record<RosterFilter, number>,
    [keepers, players, heads.all],
  );

  // The search, filters, view, sort, page, folded ranks and title live in the address, so opening
  // somebody and coming back finds the list as it was left, and a filtered list can be sent to someone.
  const params = useSearchParams();
  const who = useSyncExternalStore(followPanel, panelInAddress, () => params.get('who'));
  const pageAt = useRef<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [filter, setFilter] = useState<RosterFilter>(() => VIEWER_FILTERS[viewer].find((f) => f === params.get('show')) ?? 'all');
  const [type, setType] = useState<RosterType | null>(() => (isRosterType(params.get('type')) ? (params.get('type') as RosterType) : null));
  const [did, setDid] = useState<string | null>(() => (week.metrics[params.get('did') ?? ''] ? params.get('did') : null));
  const [title, setTitle] = useState<string | null>(params.get('title'));
  const [view, setView] = useState<View>(params.get('view') === 'rank' ? 'rank' : 'list');
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>(() => {
    const asked = SORT_KEYS.find((k) => k === params.get('sort'));
    const key = asked && (asked !== 'did' || did) ? asked : did ? 'did' : firstSort;
    const dir = params.get('dir');
    return { key, desc: dir === 'asc' ? false : dir === 'desc' ? true : FIRST_DESC[key] };
  });
  const [page, setPage] = useState(() => Number(params.get('page')) || 1);
  const [whole, setWhole] = useState(params.get('all') === '1' || Number(params.get('page')) > 1);
  const [folds, setFolds] = useState<Record<string, Fold>>(() => foldsFromParam(params.get('ranks')));
  const [numbers, setNumbers] = useState(params.get('week') === '1');

  const homeSort: SortKey = did ? 'did' : firstSort;
  useEffect(() => {
    pageAt.current ??= window.location.pathname;
    const t = setTimeout(() => {
      // A click may have left the page before this ran: never write the list's state on another one.
      if (window.location.pathname !== pageAt.current) return;
      const url = new URL(window.location.href);
      const put = (name: string, value: string | null) => (value ? url.searchParams.set(name, value) : url.searchParams.delete(name));
      put('q', query.trim() || null);
      put('show', filter === 'all' ? null : filter);
      put('type', type);
      put('did', did);
      put('title', title);
      put('sort', sort.key === homeSort ? null : sort.key);
      put('dir', sort.desc === FIRST_DESC[sort.key] ? null : sort.desc ? 'desc' : 'asc');
      put('view', view === 'rank' ? 'rank' : null);
      put('page', view === 'list' && whole && page > 1 ? String(page) : null);
      put('all', view === 'list' && whole ? '1' : null);
      put('ranks', view === 'rank' ? foldsToParam(folds) : null);
      put('week', numbers ? '1' : null);
      url.searchParams.delete('rows');
      if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
      rememberList(url);
    }, 200);
    return () => clearTimeout(t);
    // `who` too: closing the panel steps back to an address that may be older than the list.
  }, [query, filter, type, did, title, view, sort, page, whole, folds, numbers, homeSort, who]);

  // Anybody opens in a side panel with its own address (?who=), so Back closes it.
  const picked = useMemo(() => (who ? (players.find((x) => x.rsn.toLowerCase() === who.toLowerCase()) ?? null) : null), [who, players]);
  const openPanel = (p: RosterPlayer) => {
    const url = new URL(window.location.href);
    url.searchParams.set('who', p.rsn);
    if (picked) window.history.replaceState(window.history.state, '', url);
    // Marked, so closing it steps back over the entry it added (and a panel opened from a link doesn't).
    else window.history.pushState({ [PANEL_ENTRY]: true }, '', url);
    panelMoved();
  };
  const closePanel = () => {
    if ((window.history.state as Record<string, unknown> | null)?.[PANEL_ENTRY]) {
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('who');
    window.history.replaceState(null, '', url);
    panelMoved();
  };

  const keep = keepers[filter];
  const amountOf = useMemo(() => new Map(did ? players.flatMap((p) => (week.acts[p.id] ?? []).filter(([k]) => k === did).map(([, v]) => [p.id, v] as const)) : []), [did, players, week]);
  const units = useMemo(() => {
    const strict = keep || type || did;
    const found = rosterUnits(players, strict ? (p) => (!keep || keep(p)) && (!type || p.type === type) && (!did || amountOf.has(p.id)) : null, query);
    if (sort.key !== 'did') return sortUnits(found, { key: sort.key, desc: sort.desc }, stats, rankOrder);
    const v = (u: RosterUnit) => amountOf.get(u.player.id) ?? 0;
    return [...found].sort((a, b) => (sort.desc ? v(b) - v(a) : v(a) - v(b)) || a.player.rsn.localeCompare(b.player.rsn));
  }, [players, keep, type, did, amountOf, query, sort, stats, rankOrder]);

  // By the whole roster and not by search, so a column does not come and go with each letter typed.
  const allColumns = useMemo(() => statColumns(players, stats), [players, stats]);
  const cut = view === 'list' && !whole && units.length > CUT_FROM;
  // The short list is this week's news; the all-time hours join it once the whole list is open.
  const columns = cut ? allColumns.filter((c) => c === sort.key || (c !== 'ehp' && c !== 'ehb')) : allColumns;
  const paged = pageOf(units, page);

  const restart = () => {
    setPage(1);
    setWhole(false);
  };
  const pickDid = (metric: string | null) => {
    setDid(metric);
    setSort(metric ? { key: 'did', desc: true } : { key: firstSort, desc: FIRST_DESC[firstSort] });
    restart();
  };
  const seeAll = (metric: string) => {
    setFilter('all');
    setType(null);
    setQuery('');
    setView('list');
    pickDid(metric);
    top.current?.scrollIntoView({ block: 'start' });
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
    setFilter('all');
    setType(null);
    pickDid(null);
  };

  // A row is a link to the profile that opens the panel instead, so a new tab still works. A name not on
  // Anvil has no profile worth opening: a button.
  const open: RowProps['open'] = (p, className, children) =>
    p.notOnAnvil && !p.mine ? (
      <button key={p.id} type="button" className={className} onClick={() => openPanel(p)}>
        {children}
      </button>
    ) : (
      <ClanLink
        key={p.id}
        href={`/members/${encodeURIComponent(p.rsn)}`}
        prefetch={false}
        className={className}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          openPanel(p);
        }}
      >
        {children}
      </ClanLink>
    );
  const row: RowProps = { open, looks: d.supporterLooks, boosters: d.boosters, ranks, stats, week, held, did };

  // A filter with nobody behind it is not offered, unless an address already picked it.
  const filters = VIEWER_FILTERS[viewer].filter(
    (f) => f === 'all' || f === filter || (counts[f] > 0 && !(f === 'new' && counts.new > heads.all * NEW_AT_MOST)),
  );
  const types = useMemo(() => {
    const n = new Map<RosterType, number>();
    for (const p of players) if (p.type && p.altOf == null) n.set(p.type, (n.get(p.type) ?? 0) + 1);
    return ROSTER_TYPES.filter((t) => n.has(t)).map((t) => ({ t, n: n.get(t)! }));
  }, [players]);
  // Worth asking only where there is more than one kind to tell apart.
  const askType = type != null || types.some((x) => x.t !== 'normal');

  const played = (u: RosterUnit[]) => u.filter((x) => statOf(x.player, 'week', stats) != null).length;
  const strict = filter !== 'all' || !!type || !!did || !!query.trim();
  const groups: TableGroup[] =
    view === 'rank'
      ? rankGroups(units, rankOrder).map((g) => {
          const key = g.kind === 'guests' ? 'guests*' : g.kind === 'none' ? 'none*' : g.key;
          const isOpen = folds[key] !== 'shut';
          const n = played(g.units);
          const shown = folds[key] === 'full' ? g.units : g.units.slice(0, RANK_CHUNK);
          return {
            key,
            heading: {
              title: g.kind === 'guests' ? 'Guests' : g.kind === 'none' ? 'No rank yet' : (ranks[g.key]?.title ?? g.key),
              icon: g.kind === 'guests' ? GUEST_ICON : g.kind === 'none' ? itemAssetUrl(HAMMER) : (ranks[g.key]?.icon ?? null),
              note: `${n ? n.toLocaleString('en-US') : 'none'} played ${week.over ? 'last week' : 'this week'}`,
              count: g.units.length,
              isOpen,
              onFold: () => setFolds((was) => ({ ...was, [key]: isOpen ? 'shut' : 'open' })),
            },
            units: shown,
            more: g.units.length > shown.length ? { label: `Show all ${g.units.length.toLocaleString('en-US')}`, onClick: () => setFolds((was) => ({ ...was, [key]: 'full' })) } : undefined,
          };
        })
      : [
          {
            key: 'all',
            // Cut short, the list still ends on the viewer, wherever they are.
            units: cut ? withViewer(units, strict ? null : me) : paged.rows,
            more: cut ? { label: `Show all ${units.length.toLocaleString('en-US')}`, onClick: () => setWhole(true) } : undefined,
          },
        ];

  const didMetric = did ? week.metrics[did] : null;
  const say = didMetric
    ? `${units.length.toLocaleString('en-US')} did ${didMetric.label} ${week.over ? 'last week' : 'this week'}, most first.`
    : filter === 'online'
      ? 'Playing right now, as the Anvil plugin tells it.'
      : filter === 'alike'
        ? `${week.over ? 'Last week' : 'This week'} they did what you did. Good people to ask along.`
        : filter === 'rivals'
          ? `The players just above and below you on hours ${week.over ? 'last week' : 'this week'}.`
          : filter === 'new'
            ? 'Joined in the last 30 days. Say hello.'
            : `${me ? 'Pick anyone to see how you compare.' : 'Pick anyone to see their week.'}${held.size ? ` Gold numbers lead ${d.unlisted > 0 ? 'those on Anvil' : 'the clan'}.` : ''}${
                d.unlisted > 0 ? ` ${d.unlisted.toLocaleString('en-US')} ${d.unlisted === 1 ? 'is' : 'are'} shown only to the clan.` : ''
              }`;

  return (
    <div className="@container">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_318px]">
        <WeekRace
          titles={titles}
          week={week}
          players={byId}
          viewer={viewer}
          partial={d.unlisted > 0}
          mine={mine}
          picked={title}
          onPick={setTitle}
          onSee={seeAll}
          onRecords={() => onTab('records')}
          onOpen={openPanel}
          hallHref={d.hallHref}
          ask={d.ask}
        />
        <WeekSide
          happened={d.happened}
          left={d.left}
          analytics={d.analytics}
          byName={byName}
          week={week}
          onOpen={openPanel}
          onLately={() => onTab('lately')}
          more={numbers}
          onMore={() => setNumbers((v) => !v)}
        />
      </div>
      {numbers && (
        <section id="clan-week" aria-label="The clan’s numbers" className="mt-4 rounded-[14px] border border-card-border bg-card-bg p-4 sm:p-[18px]">
          <ClanPulse analytics={d.analytics} rosterLog={d.rosterLog} tracked={d.tracked} supporterLooks={d.supporterLooks} heat={heatOf(players, stats.streaks)}>
            {hiscores && <RosterSources counts={hiscores.counts} />}
          </ClanPulse>
        </section>
      )}

      <div ref={top} className="mt-8 flex scroll-mt-20 flex-wrap items-center gap-x-3.5 gap-y-2.5">
        <h2 className="display text-[26px] font-semibold">
          {(heads.all + d.unlisted).toLocaleString('en-US')} {heads.guests > 0 ? 'players' : heads.all + d.unlisted === 1 ? 'member' : 'members'}
        </h2>
        <ViewSwitch
          label="How to lay out the list"
          value={view}
          onChange={setView}
          options={[
            { key: 'list', label: 'List' },
            { key: 'rank', label: 'By rank' },
          ]}
        />
        {askType && (
          <Select
            value={type ?? ''}
            onChange={(v) => {
              setType(isRosterType(v) ? v : null);
              restart();
            }}
            ariaLabel="Account type"
            className="w-full sm:ml-auto sm:w-[270px] [&>button]:min-h-11"
            options={[
              { value: '', label: 'Any account type' },
              ...types.map(({ t, n }) => {
                const file = rosterTypeBadgeFile(t);
                return { value: t, label: `${rosterTypeLabel(t)}, ${n.toLocaleString('en-US')}`, icon: file ? wikiImageUrl(file) : undefined };
              }),
            ]}
          />
        )}
        <div className={`w-full sm:w-[240px] ${askType ? '' : 'sm:ml-auto'}`}>
          <Input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              restart();
            }}
            placeholder="Find a player"
            aria-label="Search by name"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="h-11 rounded-lg bg-card-bg"
          />
        </div>
      </div>

      {(filters.length > 1 || didMetric) && (
        <div role="group" aria-label="Who to show" className="mt-3 flex gap-2 overflow-x-auto p-0.5 [scrollbar-width:none]">
          {filters.length > 1 &&
            filters.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => {
                  setFilter(f);
                  restart();
                }}
                className={`${chip} ${filter === f ? chipOn : chipOff}`}
              >
                {f === 'online' && <span aria-hidden className="size-[9px] rounded-full bg-accent-green-light" />}
                {FILTER_LABEL[f]} <span className="tabular-nums text-text-muted">{counts[f].toLocaleString('en-US')}</span>
              </button>
            ))}
          {didMetric && (
            <button type="button" onClick={() => pickDid(null)} aria-label={`Stop showing only ${didMetric.label}`} className={`${chip} ${chipOn}`}>
              <MetricIcon icon={didMetric.icon} className="size-5" />
              {didMetric.label}
              <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden className="size-2.5">
                <path d="m2 2 8 8M10 2l-8 8" />
              </svg>
            </button>
          )}
        </div>
      )}
      <p className="mb-2.5 mt-3 text-[15px] text-text-muted">{say}</p>

      {units.length === 0 ? (
        <div className="rounded-[14px] border border-card-border px-5 py-9 text-center text-sm text-text-muted">
          {players.length === 0 ? (
            d.unlisted > 0 ? 'Nobody here is on Anvil yet, so only the clan sees who they are.' : 'No members yet. A clan admin loads the list from the Anvil plugin.'
          ) : (
            <>
              No player matches.{' '}
              <button type="button" onClick={clear} className="font-semibold text-gold-light hover:underline max-sm:min-h-11">
                Clear search and filters
              </button>
            </>
          )}
        </div>
      ) : (
        <RosterTable groups={groups} columns={columns} sort={sort} onSort={pickSort} row={row} />
      )}
      {view === 'list' && !cut && units.length > CUT_FROM && (
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 text-sm text-text-muted">
          <span>
            {paged.from} to {paged.to} of {paged.total.toLocaleString('en-US')}
          </span>
          <Pager page={paged.page} pages={paged.pages} onPage={(n) => turn(n, true)} />
          <button
            type="button"
            onClick={() => {
              restart();
              top.current?.scrollIntoView({ block: 'start' });
            }}
            className="min-h-11 font-semibold text-gold-light hover:underline"
          >
            Show fewer
          </button>
        </div>
      )}
      {allColumns.length > 0 && (
        <p className="mt-3 text-xs text-text-muted">
          Weeks run Monday to Sunday, UTC. Numbers come from the latest hiscores check, and only players who have one show one. An arrow is places moved since last week.
        </p>
      )}

      {picked && (
        <PlayerSheet
          key={picked.id}
          player={picked}
          me={viewer === 'outsider' ? null : me}
          rankTitle={picked.isGuest ? null : (ranks[normalizeRank(picked.rank) ?? '']?.title ?? null)}
          week={week}
          stats={stats}
          held={held.get(picked.id) ?? []}
          among={d.unlisted > 0 ? 'of those on Anvil' : 'in the clan'}
          hiscores={hiscores}
          look={d.supporterLooks[picked.rsn]}
          onClose={closePanel}
        />
      )}
    </div>
  );
}

const chip = 'inline-flex min-h-11 shrink-0 items-center gap-[7px] whitespace-nowrap rounded-lg border px-3 text-sm transition-colors sm:min-h-[42px]';
const chipOn = 'border-gold bg-[#33280f] text-gold-light';
const chipOff = 'border-card-border hover:border-gold/50';

const HAMMER = 2347;
const GUEST_ICON = `${WIKI_ASSET_PREFIX}Clan_icon_-_Guest.png`;

/** The first few, and the viewer's own entry after them when it is not already there. */
function withViewer(units: RosterUnit[], me: RosterPlayer | null): RosterUnit[] {
  const first = units.slice(0, FIRST_ROWS);
  const own = me && units.find((u) => u.player.id === me.id);
  return own && !first.includes(own) ? [...first, own] : first;
}

/** Clan heat from the streaks the page already has: the share of members (not guests) on a weekly streak. */
function heatOf(players: RosterPlayer[], streaks: Record<string, number>): number {
  const members = players.filter((p) => !p.isGuest && p.altOf == null);
  const on = members.filter((p) => (streaks[p.rsn] ?? 0) > 0).length;
  return members.length ? Math.round((on / members.length) * 100) : 0;
}
