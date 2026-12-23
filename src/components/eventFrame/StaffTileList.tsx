'use client';

import { useEffect, useMemo, useState } from 'react';

import Input from '@/components/Input';
import ManualOnlyBadge from '@/components/ManualOnlyBadge';
import Select from '@/components/Select';
import ViewSwitch from '@/components/ViewSwitch';
import { useTileNavBoard } from '@/hooks/useTileNav';
import { tileFullPoints } from '@/lib/boardScoring';
import { isManualTile } from '@/lib/clogManual';
import { decayedPoints, type EventRules } from '@/lib/eventRules';
import { deriveTileIcon } from '@/lib/tileIcons';
import type { Tile } from '@/lib/types';

type State = 'open' | 'waiting' | 'closed';
type Tab = 'all' | State | 'nobody' | 'someone';
type Sort = 'board' | 'most' | 'fewest' | 'points';

const PAGE = 30;
/** From here a list is worth searching rather than reading. */
const SEARCH_FROM = 12;
const ORDER: Record<State, number> = { open: 0, waiting: 1, closed: 2 };

function timeLabel(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

function until(iso: string, now: number): string {
  const mins = Math.floor((Date.parse(iso) - now) / 60_000);
  if (!Number.isFinite(mins) || mins < 1) return 'any moment now';
  if (mins < 60) return `in ${mins} min`;
  const hours = Math.floor(mins / 60);
  return hours < 48 ? `in ${hours}h ${String(mins % 60).padStart(2, '0')}m` : `in ${Math.round(hours / 24)} days`;
}

/**
 * Manage's one list of tiles, the same for every event type: what each is, where it stands, how many
 * have it and what it's worth. A board whose tiles open on a clock switches between open, coming up
 * and closed; any other between done by someone and by nobody.
 */
export default function StaffTileList({
  tiles,
  completions,
  entrants,
  noun,
  pointsMode,
  clock = null,
  rules,
  nextRevealAt,
  finished = false,
  notes,
  onTileClick,
}: {
  tiles: Tile[];
  completions: readonly { tileId: number }[];
  /** How many teams (or players) are in. */
  entrants: number;
  noun: 'teams' | 'players';
  pointsMode: boolean;
  /** Tiles open on a timetable, or are drawn as it goes. */
  clock?: 'schedule' | 'drops' | null;
  rules: EventRules;
  nextRevealAt?: string | null;
  finished?: boolean;
  /** A line under a tile's name: a race's step and road. */
  notes?: Map<number, string>;
  onTileClick: (tileId: number) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const ticks = !!clock && !finished;
  useEffect(() => {
    if (!ticks) return;
    const id = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(id);
  }, [ticks]);

  const claims = useMemo(() => {
    const n = new Map<number, number>();
    for (const c of completions) n.set(c.tileId, (n.get(c.tileId) ?? 0) + 1);
    return n;
  }, [completions]);
  const stateOf = (t: Tile): State => (t.closedAt ? 'closed' : t.revealedAt ? 'open' : 'waiting');

  const count = (test: (t: Tile) => boolean) => tiles.filter(test).length;
  const all = { key: 'all' as const, label: 'All tiles', count: tiles.length };
  const tabs: { key: Tab; label: string; count: number }[] = (
    clock
      ? [
          { key: 'open' as const, label: finished ? 'Open at the end' : 'Open now', count: count((t) => stateOf(t) === 'open') },
          { key: 'waiting' as const, label: finished ? 'Never opened' : clock === 'schedule' ? 'Coming up' : 'Not drawn yet', count: count((t) => stateOf(t) === 'waiting') },
          { key: 'closed' as const, label: 'Closed', count: count((t) => stateOf(t) === 'closed') },
          all,
        ]
      : [
          all,
          { key: 'someone' as const, label: 'Done by someone', count: count((t) => claims.has(t.id)) },
          { key: 'nobody' as const, label: 'Nobody yet', count: count((t) => !claims.has(t.id)) },
        ]
  ).filter((t) => t.key === 'all' || t.count > 0);

  const [picked, setPicked] = useState<Tab | null>(null);
  // The chosen view can empty while it's open (the last open tile closes): fall back to the first.
  const tab = tabs.some((t) => t.key === picked) ? picked! : tabs[0].key;
  const [sort, setSort] = useState<Sort>('board');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);

  const q = query.trim().toLowerCase();
  const rows = tiles
    .filter((t) => {
      if (q && !t.label.toLowerCase().includes(q)) return false;
      if (tab === 'all') return true;
      if (tab === 'someone') return claims.has(t.id);
      if (tab === 'nobody') return !claims.has(t.id);
      return stateOf(t) === tab;
    })
    .sort((a, b) => {
      const ca = claims.get(a.id) ?? 0;
      const cb = claims.get(b.id) ?? 0;
      if (sort === 'most' && ca !== cb) return cb - ca;
      if (sort === 'fewest' && ca !== cb) return ca - cb;
      if (sort === 'points') return tileFullPoints(b) - tileFullPoints(a) || a.position - b.position;
      if (clock === 'schedule') return (a.revealedAt ?? a.revealAt ?? '~').localeCompare(b.revealedAt ?? b.revealAt ?? '~') || a.position - b.position;
      if (clock) return ORDER[stateOf(a)] - ORDER[stateOf(b)] || a.position - b.position;
      return a.position - b.position;
    });
  const visible = rows.slice(0, shown);
  const nav = useTileNavBoard(rows.map((t) => t.id));

  const next = !clock || finished
    ? null
    : nextRevealAt
      ? `${rules.revealPolicy === 'rotating' ? 'Next rotation' : 'Next tile'} ${until(nextRevealAt, now)}`
      : rules.revealPolicy === 'bounty'
        ? 'Next tile when this one is claimed'
        : null;

  function whereItStands(t: Tile): string {
    const s = stateOf(t);
    if (s === 'closed') return 'Closed';
    if (clock === 'schedule') {
      const at = t.revealedAt ?? t.revealAt;
      return at ? `${s === 'open' ? 'Since' : 'Opens'} ${timeLabel(at)}` : 'No time set';
    }
    return s === 'open' ? 'Open now' : 'Not drawn yet';
  }

  return (
    <div {...nav}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {tabs.length > 1 && <ViewSwitch label="Which tiles" value={tab} onChange={(t) => { setPicked(t); setShown(PAGE); }} options={tabs} />}
        {next && <span className="px-1 text-sm font-semibold text-gold" suppressHydrationWarning>{next}</span>}
        <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
          {tiles.length > SEARCH_FROM && (
            <Input
              type="search"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }}
              placeholder="Find a tile"
              aria-label="Find a tile"
              className="min-w-0 flex-1 sm:w-48 sm:flex-none"
            />
          )}
          <Select
            value={sort}
            onChange={(v) => setSort(v as Sort)}
            ariaLabel="Sort tiles"
            className="w-44 shrink-0"
            options={[
              { value: 'board', label: clock === 'schedule' ? 'By time' : 'Board order' },
              { value: 'most', label: 'Most done' },
              { value: 'fewest', label: 'Least done' },
              ...(pointsMode ? [{ value: 'points', label: 'Most points' }] : []),
            ]}
          />
        </div>
      </div>

      <ul className="divide-y divide-card-border overflow-hidden rounded-xl border border-card-border bg-card-bg">
        {visible.map((t) => {
          const icon = deriveTileIcon(t);
          const n = claims.get(t.id) ?? 0;
          const state = stateOf(t);
          const dim = !!clock && state !== 'open';
          const face = tileFullPoints(t);
          // A piece-by-piece set doesn't ramp; anything else shows what a claim pays right now.
          const live = clock && state === 'open' && t.points != null && face === t.points ? decayedPoints(t.points, t.revealedAt, rules.decay, now) : face;
          const stands = clock ? whereItStands(t) : null;
          const share = entrants > 0 ? Math.min(100, (n / entrants) * 100) : 0;
          return (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onTileClick(t.id)}
                className={`grid w-full grid-cols-[44px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left transition-colors hover:bg-card-bg-hover sm:gap-x-4 sm:px-4 ${pointsMode ? 'sm:grid-cols-[44px_minmax(0,1.4fr)_minmax(0,1fr)_64px]' : 'sm:grid-cols-[44px_minmax(0,1.4fr)_minmax(0,1fr)]'}`}
              >
                <span className={`row-span-2 grid h-11 w-11 place-items-center rounded-lg border bg-brown-dark/60 sm:row-span-1 ${clock && state === 'open' ? 'border-accent-green/50' : 'border-card-border'}`}>
                  {icon ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={icon} alt="" className={`max-h-8 max-w-8 object-contain ${dim ? 'opacity-60' : ''}`} />
                  ) : (
                    <span className="text-xs tabular-nums text-text-muted">{t.position + 1}</span>
                  )}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-2">
                    <span className={`truncate text-sm font-semibold ${dim ? 'text-text-muted' : 'text-foreground'}`}>{t.label}</span>
                    {isManualTile(t) && <ManualOnlyBadge compact byStaff={!!t.autoTrackDisabled} className="shrink-0" />}
                    {!!t.optional && <span className="shrink-0 rounded-full bg-yellow-500/15 px-1.5 py-0.5 text-[10px] text-yellow-400">Optional</span>}
                  </span>
                  {(stands || notes?.get(t.id)) && (
                    <span className={`block truncate text-xs ${state === 'open' && clock ? 'text-accent-green-light' : 'text-text-muted'}`} suppressHydrationWarning>
                      {stands ?? notes?.get(t.id)}
                    </span>
                  )}
                </span>
                <span className="col-start-2 row-start-2 flex min-w-0 items-center gap-3 sm:col-start-3 sm:row-start-1">
                  <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
                    <span className="block h-full rounded-full bg-accent-green" style={{ width: `${n > 0 ? Math.max(2, share) : 0}%` }} />
                  </span>
                  <span className="shrink-0 text-right text-xs tabular-nums text-text-muted sm:w-32">
                    {n === 0 ? 'Nobody yet' : `${n.toLocaleString()} of ${entrants.toLocaleString()} ${noun}`}
                  </span>
                </span>
                {pointsMode && <span className="col-start-3 row-span-2 row-start-1 text-right sm:col-start-4 sm:row-span-1">
                  {!t.optional && (
                    <>
                      <span className="text-base font-bold tabular-nums text-gold" suppressHydrationWarning>{live.toLocaleString()}</span>
                      <span className="ml-1 text-xs text-text-muted">{live === 1 ? 'pt' : 'pts'}</span>
                      {live !== face && <span className="block text-[11px] text-text-muted">from {face.toLocaleString()}</span>}
                    </>
                  )}
                </span>}
              </button>
            </li>
          );
        })}
        {rows.length === 0 && <li className="px-4 py-6 text-center text-sm text-text-muted">{q ? `No tiles match "${query.trim()}".` : 'No tiles here.'}</li>}
      </ul>
      {rows.length > visible.length && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="mt-3 min-h-11 w-full rounded-lg border border-card-border text-sm text-text-muted transition-colors hover:border-gold/50 hover:text-gold"
        >
          Show {Math.min(PAGE, rows.length - visible.length)} more, {(rows.length - visible.length).toLocaleString()} left
        </button>
      )}
    </div>
  );
}
