'use client';

// Point Hunt region unlocks on the event page (rules.regionUnlocks, lib/regionUnlocks): the team's
// regions across the top (open ones drawn, locked ones padlocked with when they open), the tiles under
// them filtered by region or by Scoring / Locked, and, when the team has earned a region, the
// captain's pick. Teammates see that the captain is picking. Everything comes from
// GET /api/events/:id/regions; a row opens the tile's dialog on the scoreboard below.

import { useCallback, useEffect, useMemo, useState } from 'react';

import ThingIcon from '@/components/ThingIcon';
import RegionArt, { Padlock } from '@/components/board/RegionArt';
import { openBoardTile } from '@/hooks/useUrlTile';
import { clanFetch } from '@/lib/clanFetch';
import type { RegionBoardView } from '@/lib/regionUnlocksDb';
import { ANYWHERE, TILE_REGIONS, joinAnd, tileRegionName, type TileRegion } from '@/lib/regionUnlocks';

const POLL_MS = 30_000;
type Filter = 'all' | 'open' | 'locked' | TileRegion;

export default function RegionUnlocksBoard({ eventId }: { eventId: number }) {
  const [view, setView] = useState<RegionBoardView | null>(null);
  const [filter, setFilter] = useState<Filter>('all');

  const load = useCallback(async () => {
    try {
      const res = await clanFetch(`/api/events/${eventId}/regions`, { cache: 'no-store' });
      if (res.ok) setView(await res.json());
    } catch {
      // Keep what's on screen; the next poll tries again.
    }
  }, [eventId]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const t = setInterval(() => void load(), POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  if (!view) return null;
  return <Board view={view} filter={filter} setFilter={setFilter} eventId={eventId} reload={load} />;
}

function Board({ view, filter, setFilter, eventId, reload }: { view: RegionBoardView; filter: Filter; setFilter: (f: Filter) => void; eventId: number; reload: () => Promise<void> }) {
  const team = view.team;
  const held = useMemo(() => new Map((team?.held ?? []).map((h) => [h.region as string, h])), [team]);
  const isOpen = useCallback((r: TileRegion) => !team || r === ANYWHERE || held.has(r), [team, held]);
  const p = team?.progress ?? null;
  const pending = !!p && p.pending > 0 && !view.ended;

  // Every team's regions: staff always, and anyone not on a team when the standings show every team.
  const showTeams = !!view.teams?.length && (view.staff || !team);
  const lockedSub = pending ? 'Pick waiting' : p?.next != null ? `Unlocks at ${p.next} pts` : 'Region limit reached';
  // What the team holds first (in the order it opened them), then Anywhere, then the locked regions.
  const order: TileRegion[] = team
    ? [...team.held.map((h) => h.region as TileRegion), ANYWHERE, ...TILE_REGIONS.filter((r) => r !== ANYWHERE && !held.has(r))]
    : [...TILE_REGIONS];
  const chips = order.map((r) => {
    const card = view.regions.find((c) => c.key === r);
    const open = isOpen(r);
    const h = held.get(r);
    let sub: string;
    if (!team) sub = r === ANYWHERE ? `${view.anywhere.tiles} tiles` : `${card?.tiles ?? 0} tiles, ${card?.points ?? 0} pts`;
    else if (r === ANYWHERE) sub = 'Always open';
    else if (h) sub = `${h.at === 'start' ? 'Start' : `Opened at ${h.at}`}, ${card?.done ?? 0} of ${card?.tiles ?? 0} done`;
    else sub = lockedSub;
    return { r, open, sub };
  });

  const tiles = view.tiles.filter((t) =>
    filter === 'all' ? true : filter === 'open' ? isOpen(t.region) : filter === 'locked' ? !isOpen(t.region) : t.region === filter,
  );
  const listTitle = filter === 'all' ? 'All tiles' : filter === 'open' ? 'Tiles that score now' : filter === 'locked' ? 'Locked tiles' : `${tileRegionName(filter)} tiles`;

  let nextLine: string | null = null;
  let fill = 0;
  if (team && p) {
    if (pending) nextLine = team.startPick ? 'Pick your starting region' : `You passed ${p.reached ?? 0} pts: a pick is waiting`;
    else if (p.next != null) nextLine = `Next pick at ${p.next} pts, ${p.toGo} to go`;
    else nextLine = `All ${view.rules.max} regions picked`;
    fill = pending || p.next == null ? 100 : Math.max(0, Math.min(100, Math.round((team.points / p.next) * 100)));
  }

  return (
    <section className="mb-6 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]" aria-label="Regions">
      <div className="flex min-w-0 flex-col gap-4 rounded-xl border border-card-border bg-card-bg p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="h-5 w-1 rounded bg-gold" />
            <h2 className="font-semibold text-foreground">{team ? 'Your regions' : 'Regions'}</h2>
            {team && <span className="text-sm text-text-muted">{team.held.length} of {view.rules.max}, {team.points} pts</span>}
          </div>
          {nextLine ? (
            <div className="flex items-center gap-2.5 text-[13px] text-foreground/85">
              <span>{nextLine}</span>
              <span className="h-2 w-28 overflow-hidden rounded-full bg-card-border sm:w-40" aria-hidden>
                <span className="block h-full rounded-full bg-gold" style={{ width: `${fill}%` }} />
              </span>
            </div>
          ) : (
            <span className="text-[13px] text-text-muted">{view.rules.plan}</span>
          )}
        </div>
        <p className="-mt-2 text-[13px] text-text-muted">
          Every tile belongs to a region. Only tiles in your team&apos;s regions, and Anywhere tiles, earn points.
        </p>

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
          {chips.map(({ r, open, sub }) => {
            const sel = filter === r;
            return (
              <button
                key={r}
                type="button"
                onClick={() => setFilter(sel ? 'all' : r)}
                aria-pressed={sel}
                aria-label={`${tileRegionName(r)}, ${open ? 'unlocked' : 'locked'}`}
                className={`flex min-h-16 items-center gap-2 rounded-lg p-2 text-left transition-colors ${
                  open ? 'border border-gold/35 bg-card-bg-hover' : 'border border-dashed border-card-border bg-brown-dark opacity-75'
                } ${sel ? 'ring-2 ring-gold/60' : ''}`}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brown-dark">
                  {open ? <RegionArt region={r} size={24} /> : <Padlock size={16} />}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-xs font-bold">{tileRegionName(r)}</span>
                  <span className={`text-[11px] leading-tight ${open ? 'text-gold' : 'text-text-muted'}`}>{sub}</span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-card-border/70 pt-4">
          <h3 className="text-[15px] font-bold">{listTitle}</h3>
          {team && (
            <div role="radiogroup" aria-label="Show tiles" className="flex gap-1 rounded-lg border border-card-border bg-brown-dark p-1">
              {([['all', 'All'], ['open', 'Scoring'], ['locked', 'Locked']] as const).map(([v, l]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={filter === v}
                  onClick={() => setFilter(v)}
                  className={`min-h-9 rounded-md px-3 text-[13px] font-semibold max-sm:min-h-11 ${filter === v ? 'bg-gold text-brown-dark' : 'text-foreground/80 hover:text-foreground'}`}
                >
                  {l}
                </button>
              ))}
            </div>
          )}
        </div>
        <ul className="flex flex-col gap-1.5">
          {tiles.length === 0 && <li className="py-3 text-sm text-text-muted">No tiles here.</li>}
          {tiles.map((t) => {
            const open = isOpen(t.region);
            return (
              <li key={t.id}>
                <button
                  type="button"
                  onClick={() => openBoardTile(t.id)}
                  className={`grid min-h-11 w-full grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 rounded-lg border px-3 py-2 text-left sm:grid-cols-[2.25rem_minmax(0,1fr)_7rem_4rem_12rem] ${
                    open ? 'border-card-border bg-brown-dark hover:border-gold/40' : 'border-card-border/60 bg-brown-dark/60 opacity-60'
                  }`}
                >
                  <span className={`flex h-9 w-9 items-center justify-center rounded-md border border-card-border bg-brown-dark ${open ? '' : 'grayscale'}`}>
                    <ThingIcon src={t.icon} alt="" size={24} />
                  </span>
                  <span className="truncate font-semibold">{t.label}</span>
                  <span className={`text-right text-sm font-extrabold sm:order-last sm:hidden ${open ? 'text-gold' : 'text-text-muted'}`}>{t.points} pts</span>
                  <span className={`col-start-2 text-xs sm:col-start-auto ${open ? 'text-gold' : 'text-text-muted'}`}>{tileRegionName(t.region)}</span>
                  <span className={`hidden text-right text-sm font-extrabold sm:block ${open ? 'text-gold' : 'text-text-muted'}`}>{t.points} pts</span>
                  <span className={`col-span-2 col-start-2 flex items-center gap-1.5 text-xs sm:col-span-1 sm:col-start-auto ${open ? (t.done ? 'text-green-400' : 'text-foreground/80') : 'text-text-muted'}`}>
                    {!open && <Padlock size={12} color="currentColor" />}
                    {!team ? '' : open ? (t.done ? 'Done' : 'Open') : `Unlock ${tileRegionName(t.region)} to score this`}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {/* On a phone a waiting pick comes first, above the long tile list. */}
      {(team || showTeams) && (
        <div className={`flex flex-col gap-4 ${pending ? 'max-lg:order-first' : ''}`}>
          {team && <PickColumn view={view} eventId={eventId} reload={reload} onPicked={(r) => setFilter(r)} />}
          {showTeams && <TeamsColumn teams={view.teams!} max={view.rules.max} ended={view.ended} />}
        </div>
      )}
    </section>
  );
}

function PickColumn({ view, eventId, reload, onPicked }: { view: RegionBoardView; eventId: number; reload: () => Promise<void>; onPicked: (r: TileRegion) => void }) {
  const team = view.team!;
  const p = team.progress;
  const heldSet = new Set(team.held.map((h) => h.region as string));
  const lockedCards = view.regions.filter((c) => !heldSet.has(c.key)).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
  const [showAll, setShowAll] = useState(false);
  const [choice, setChoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const pending = p.pending > 0 && !view.ended;
  const chosen = choice && lockedCards.some((c) => c.key === choice) ? choice : lockedCards[0]?.key ?? null;
  const shownCards = showAll ? lockedCards : lockedCards.slice(0, 4);

  async function confirm() {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const res = await clanFetch(`/api/events/${eventId}/regions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pick', teamId: team.id, region: chosen }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not unlock that region.');
        return;
      }
      setPicked(chosen);
      onPicked(chosen as TileRegion);
      await reload();
    } catch {
      setError('Could not unlock that region.');
    } finally {
      setBusy(false);
    }
  }

  const doneCard = picked ? view.regions.find((c) => c.key === picked) : null;
  const nextLine = p.next != null ? `Next pick at ${p.next} points, ${p.toGo} to go.${p.held + 1 === view.rules.max ? ' That is your last region.' : ''}` : `All ${view.rules.max} regions are picked.`;

  if (pending && !picked) {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-gold bg-card-bg p-4 shadow-[0_12px_40px_rgba(0,0,0,.5)] sm:p-5">
        <h3 className="font-serif text-xl font-bold leading-tight">
          {team.startPick ? (team.decider ? 'Pick your starting region' : 'Your starting region is being picked') : `${team.decider ? 'You' : 'Your team'} reached ${p.reached} points: ${team.decider ? 'pick your next region' : 'a new region is coming'}`}
        </h3>
        {team.decider ? (
          <>
            <p className="text-[13px] text-text-muted">
              {team.startPick ? 'Your team scores there from the start.' : 'Its tiles start scoring the moment you pick.'} Only the captain can pick, and a pick is for good.
            </p>
            <div role="radiogroup" aria-label="Regions to unlock" className="flex flex-col gap-2">
              {shownCards.map((c) => {
                const sel = c.key === chosen;
                return (
                  <button
                    key={c.key}
                    type="button"
                    role="radio"
                    aria-checked={sel}
                    onClick={() => setChoice(c.key)}
                    className={`flex min-h-11 items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${sel ? 'border-gold bg-card-bg-hover' : 'border-card-border bg-brown-dark hover:border-gold/50'}`}
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-card-border bg-brown-dark">
                      <RegionArt region={c.key} size={34} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex justify-between gap-2">
                        <span className="font-extrabold">{c.name}</span>
                        <span className="font-extrabold text-gold">{c.points} pts</span>
                      </span>
                      <span className="text-xs text-text-muted">{cardLine(c)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {lockedCards.length > 4 && (
              <button type="button" onClick={() => setShowAll(!showAll)} className="min-h-11 self-start text-[13px] font-semibold text-gold hover:underline">
                {showAll ? 'Show fewer' : `Show all ${lockedCards.length} locked regions`}
              </button>
            )}
            {error && <p className="text-[13px] text-red-400">{error}</p>}
            <button
              type="button"
              onClick={() => void confirm()}
              disabled={busy || !chosen}
              className="min-h-12 rounded-lg border border-gold bg-gold text-[15px] font-extrabold text-brown-dark hover:bg-gold/90 disabled:opacity-60"
            >
              {busy ? 'Unlocking…' : chosen ? `Unlock ${view.regions.find((c) => c.key === chosen)?.name ?? ''}` : 'Unlock'}
            </button>
          </>
        ) : (
          <p className="text-[13px] text-text-muted">
            Your captain is picking. {joinAnd(lockedCards.slice(0, 4).map((c) => c.name))} hold the most points.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-gold/35 bg-card-bg-hover p-4 sm:p-5">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl border-2 border-gold bg-brown-dark">
          <RegionArt region={doneCard?.key ?? team.held[team.held.length - 1]?.region ?? ANYWHERE} size={34} />
        </span>
        <h3 className="font-serif text-xl font-bold">{doneCard ? `${doneCard.name} unlocked` : view.ended ? 'The hunt is over' : 'No pick waiting'}</h3>
      </div>
      <p className="text-sm leading-relaxed text-foreground/85">
        {doneCard
          ? `${doneCard.tiles} ${doneCard.tiles === 1 ? 'tile now scores' : 'tiles now score'}.`
          : `You score in ${team.held.length} ${team.held.length === 1 ? 'region' : 'regions'} and on Anywhere tiles.`}
      </p>
      {!view.ended && <p className="text-[13px] text-text-muted">{nextLine}</p>}
    </div>
  );
}

function cardLine(c: RegionBoardView['regions'][number]): string {
  const top = c.top.map((t) => `${t.label} ${t.points}`).join(', ');
  return `${c.tiles} ${c.tiles === 1 ? 'tile' : 'tiles'}${top ? `. Top: ${top}` : ''}`;
}

/** Every team's regions at a glance, most points first: what each holds and whether a pick is waiting. */
function TeamsColumn({ teams, max, ended }: { teams: NonNullable<RegionBoardView['teams']>; max: number; ended: boolean }) {
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4">
      <div className="mb-3 flex items-center gap-2">
        <div className="h-5 w-1 rounded bg-gold" />
        <h3 className="font-semibold">Every team</h3>
      </div>
      <ul className="flex flex-col gap-2">
        {teams.map((t) => (
          <li key={t.id} className="rounded-lg border border-card-border bg-brown-dark px-3 py-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-sm font-bold">{t.name}</span>
              <span className="shrink-0 text-xs text-text-muted">{t.points} pts, {t.held.length} of {max}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {t.held.length === 0 && <span className="text-xs text-text-muted">No region yet</span>}
              {t.held.map((r) => (
                <span key={r} className="flex items-center gap-1 rounded border border-gold/30 px-1.5 py-0.5 text-[11px] text-gold" title={tileRegionName(r)}>
                  <RegionArt region={r} size={14} />
                  {tileRegionName(r)}
                </span>
              ))}
              {t.owed > 0 && !ended && <span className="text-[11px] font-semibold text-amber-300">{t.owed === 1 ? 'A pick is waiting' : `${t.owed} picks waiting`}</span>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
