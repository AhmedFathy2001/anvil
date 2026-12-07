'use client';

// Territory war's board (rules.territory, lib/gameModes/territory): the map, the team's gold bar,
// the region panel, standings, area bonuses and the war feed. Fetches its own state for the viewer
// (GET /api/events/:id/territory) and polls while the tab is visible. Spectators see the map and
// the standings the curtain allows; staff get holder and home controls in the region panel.

import { useCallback, useEffect, useMemo, useState } from 'react';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import type { TerritoryRegionView, TerritoryView } from '@/lib/gameModes/territoryView';
import { BORDERS, MAP_ISLETS, MAP_VIEWBOX, REGIONS, type RegionKey, neighbours, regionName } from '@/lib/gameModes/territoryMap';

const UNCLAIMED = '#8f8170';
const POLL_MS = 30_000;

function timeLeft(fromMs: number, toIso: string | null): string | null {
  if (!toIso) return null;
  let mins = Math.max(0, Math.round((Date.parse(toIso) - fromMs) / 60_000));
  const days = Math.floor(mins / 1440);
  mins -= days * 1440;
  const hours = Math.floor(mins / 60);
  mins -= hours * 60;
  const parts = [days ? `${days} day${days === 1 ? '' : 's'}` : '', hours ? `${hours} hour${hours === 1 ? '' : 's'}` : '', !days && mins ? `${mins} minute${mins === 1 ? '' : 's'}` : ''].filter(Boolean);
  return parts.length ? parts.slice(0, 2).join(' ') : 'moments';
}

function ago(iso: string, nowMs: number): string {
  const m = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <span className="h-5 w-1 rounded bg-gold" aria-hidden />
      <h3 className="text-xs font-semibold uppercase tracking-[0.1em] text-text-muted">{children}</h3>
    </div>
  );
}

export default function TerritoryBoard({ eventId }: { eventId: number }) {
  const [view, setView] = useState<TerritoryView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<RegionKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ type: 'error' | 'ok'; text: string } | null>(null);
  const [staffTeam, setStaffTeam] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await clanFetch(`/api/events/${eventId}/territory`, { cache: 'no-store' });
      if (!res.ok) {
        if (res.status !== 404) setError('Could not load the war map.');
        return;
      }
      setView(await res.json());
      setError(null);
    } catch {
      setError('Could not load the war map.');
    }
  }, [eventId]);

  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer == null) timer = setInterval(() => void load(), POLL_MS);
    };
    const stop = () => {
      if (timer != null) clearInterval(timer);
      timer = null;
    };
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void load();
        start();
      } else stop();
    };
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [load]);

  const teamOf = useMemo(() => new Map((view?.teams ?? []).map((t) => [t.id, t])), [view]);
  const myTeam = view?.viewer.teamId != null ? teamOf.get(view.viewer.teamId) ?? null : null;
  const regionOf = useMemo(() => new Map((view?.regions ?? []).map((r) => [r.key, r])), [view]);

  // The region panel opens on the team's focus, else its home, else the first region.
  const selected: TerritoryRegionView | null = useMemo(() => {
    if (!view) return null;
    const key = sel ?? view.focus?.region ?? myTeam?.home ?? null;
    return (key && regionOf.get(key)) || null;
  }, [view, sel, myTeam, regionOf]);

  async function act(body: Record<string, unknown>, ok?: string) {
    setBusy(true);
    setNote(null);
    try {
      const res = await clanFetch(`/api/events/${eventId}/territory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setNote({ type: 'error', text: data.error || 'That did not work.' });
      else if (ok) setNote({ type: 'ok', text: ok });
      await load();
    } catch {
      setNote({ type: 'error', text: 'That did not work.' });
    } finally {
      setBusy(false);
    }
  }

  if (!view) {
    return error ? <div className="rounded-xl border border-card-border bg-card-bg p-4 text-sm text-text-muted">{error}</div> : null;
  }

  const nowMs = Date.parse(view.now);
  const colorOf = (id: number | null) => (id != null ? teamOf.get(id)?.color ?? UNCLAIMED : UNCLAIMED);
  const nameOf = (id: number | null) => (id != null ? teamOf.get(id)?.name ?? 'A team' : 'Unclaimed');
  const live = view.phase === 'live';
  const setup = view.phase === 'setup';
  const mineHeld = view.regions.filter((r) => myTeam && r.holderTeamId === myTeam.id);
  const focusRegion = view.focus?.region ? regionOf.get(view.focus.region) ?? null : null;
  const voice = view.viewer;

  // The marching attack line: from the focus's nearest held neighbour to the focus.
  const attackFrom = focusRegion && myTeam && focusRegion.holderTeamId !== myTeam.id
    ? neighbours(focusRegion.key).find((n) => regionOf.get(n)?.holderTeamId === myTeam.id) ?? null
    : null;

  function goldLine(): string | null {
    if (!myTeam) return null;
    if (setup) {
      const home = myTeam.home ? `Your home: ${regionName(myTeam.home)}.` : view!.rules.homes === 'captains' ? 'Your captain picks your home before the start.' : view!.rules.homes === 'host' ? 'The host assigns your home before the start.' : 'Your home is dealt once teams are set.';
      return home;
    }
    const n = mineHeld.length;
    let line = `Your team holds ${n} region${n === 1 ? '' : 's'}, +${myTeam.income ?? 0} an hour.`;
    if (focusRegion) {
      const held = focusRegion.holderTeamId === myTeam.id;
      const best = focusRegion.best;
      if (held) line += ` Focus: ${focusRegion.name}, keep your ${focusRegion.mine?.words ?? 'result'} ahead to hold it.`;
      else if (best && !focusRegion.hidden) line += ` Focus: ${focusRegion.name}, beat ${best.words} to take it.`;
      else line += ` Focus: ${focusRegion.name}, any result takes it.`;
    } else if (live) line += ' No focus yet: back a region below.';
    return line;
  }

  const sortedTeams = [...view.teams].sort((a, b) => (b.points ?? -1) - (a.points ?? -1) || (b.regions ?? -1) - (a.regions ?? -1) || a.name.localeCompare(b.name));
  const W = MAP_VIEWBOX;
  const left = timeLeft(nowMs, setup ? view.startAt : view.endAt);
  const linkKey = (a: string, b: string) => [a, b].sort().join('|');
  const attackKey = attackFrom && focusRegion ? linkKey(attackFrom, focusRegion.key) : null;

  return (
    <section className="space-y-4" aria-label="Territory war">
      <style>{`
        @keyframes terr-drift { to { transform: translate(-120px, 30px); } }
        @keyframes terr-march { to { stroke-dashoffset: -24; } }
        @keyframes terr-pulse { 0%,100% { opacity: .9 } 50% { opacity: .45 } }
        .terr-waves { animation: terr-drift 22s linear infinite; }
        .terr-march { animation: terr-march 1s linear infinite; }
        .terr-pulse { animation: terr-pulse 1.4s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .terr-waves, .terr-march, .terr-pulse { animation: none; } }
      `}</style>

      {/* Heading */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-5 w-1 rounded bg-gold" aria-hidden />
            <span className="text-xs font-semibold uppercase tracking-[0.1em] text-text-muted">Territory war, {view.teams.length} team{view.teams.length === 1 ? '' : 's'}</span>
          </div>
          <h2 className="mt-1 font-serif text-2xl font-bold">War for Gielinor</h2>
          <p className="mt-1 text-sm text-text-muted">
            {view.howTo}{' '}
            {setup && left ? `Starts in ${left}.` : live && left ? `${left} left.` : view.phase === 'ended' ? 'The war is over.' : ''}
          </p>
        </div>
        {myTeam && !setup && (
          <div className="flex gap-2">
            <Stat label="Regions held" value={`${myTeam.regions ?? 0} of ${view.regions.length}`} />
            <Stat label="Income" value={`+${myTeam.income ?? 0} an hour`} gold />
            <Stat label="Points" value={String(myTeam.points ?? 0)} />
          </div>
        )}
      </div>

      {/* Gold bar */}
      {myTeam && (
        <div className="flex items-start gap-3 rounded-xl border border-gold/40 bg-gold/10 px-4 py-3 text-sm">
          <span className="mt-1 h-3 w-3 shrink-0 rounded-sm" style={{ background: myTeam.color }} aria-hidden />
          <p className="min-w-0">
            <span className="font-semibold text-gold">{myTeam.name}.</span> {goldLine()}
          </p>
        </div>
      )}
      {view.curtain && <p className="rounded-xl border border-card-border bg-card-bg px-4 py-2 text-xs text-text-muted">{view.curtain} You can see your own team&apos;s regions and results.</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-2">
          {/* The map */}
          <div className="relative overflow-hidden rounded-xl border border-[#5a4526] bg-[#1d2a3a] shadow-[0_0_0_3px_#231c15]">
            <svg viewBox={`${W.x} ${W.y} ${W.w} ${W.h}`} className="block h-auto w-full" role="group" aria-label="Map of Gielinor">
              <defs>
                <radialGradient id="terr-sea" cx="50%" cy="45%" r="75%">
                  <stop offset="0%" stopColor="#2b3f56" />
                  <stop offset="100%" stopColor="#15202d" />
                </radialGradient>
                <linearGradient id="terr-land" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#5d5038" />
                  <stop offset="100%" stopColor="#3f3526" />
                </linearGradient>
                <pattern id="terr-wave" width="120" height="30" patternUnits="userSpaceOnUse">
                  <path d="M8 15 q12 -6 24 0 t24 0" fill="none" stroke="rgba(210,230,255,.10)" strokeWidth="2" />
                  <path d="M68 5 q10 -5 20 0" fill="none" stroke="rgba(210,230,255,.07)" strokeWidth="2" />
                </pattern>
              </defs>
              <rect x={W.x} y={W.y} width={W.w} height={W.h} fill="url(#terr-sea)" />
              <rect x={W.x - 240} y={W.y - 60} width={W.w + 480} height={W.h + 120} fill="url(#terr-wave)" className="terr-waves" />
              {MAP_ISLETS.map((d, i) => (
                <path key={i} d={d} fill="#4a4030" stroke="#2a2219" strokeWidth={2} opacity={0.8} />
              ))}
              {/* Land, tinted by holder */}
              {REGIONS.map((r) => {
                const v = regionOf.get(r.key);
                const holder = v?.holderTeamId ?? null;
                return (
                  <g key={r.key}>
                    <path d={r.path} fill="url(#terr-land)" stroke="#231c15" strokeWidth={3} strokeLinejoin="round" />
                    {holder != null && <path d={r.path} fill={colorOf(holder)} opacity={0.5} className={focusRegion?.key === r.key && !setup ? 'terr-pulse' : undefined} />}
                    {selected?.key === r.key && <path d={r.path} fill="none" stroke="#ffd35c" strokeWidth={4} strokeLinejoin="round" />}
                  </g>
                );
              })}
              {/* Borders */}
              {BORDERS.map(({ a, b, sea }) => {
                const A = REGIONS.find((r) => r.key === a)!.at;
                const B = REGIONS.find((r) => r.key === b)!.at;
                const k = linkKey(a, b);
                const attack = k === attackKey;
                return (
                  <line
                    key={k}
                    x1={A[0]} y1={A[1]} x2={B[0]} y2={B[1]}
                    stroke={attack ? '#ffd35c' : 'rgba(20,16,16,.6)'}
                    strokeWidth={attack ? 6 : 3}
                    strokeDasharray={attack ? '12 12' : sea ? '3 9' : '8 8'}
                    strokeLinecap="round"
                    className={attack ? 'terr-march' : undefined}
                  />
                );
              })}
              {/* Badges */}
              {REGIONS.map((r) => {
                const v = regionOf.get(r.key);
                const holder = v?.holderTeamId ?? null;
                const c = v?.hidden ? '#5c5347' : colorOf(holder);
                const isSel = selected?.key === r.key;
                const home = v?.homeTeamId != null && v.homeTeamId === holder;
                const sub = setup
                  ? v?.homeTeamId != null ? `${nameOf(v.homeTeamId)} home` : 'Open'
                  : v?.hidden ? 'Hidden' : holder != null ? `${nameOf(holder)}${home ? ', home' : ''}` : 'Unclaimed';
                const [x, y] = r.at;
                return (
                  <g
                    key={r.key}
                    role="button"
                    tabIndex={0}
                    aria-label={`${r.name}, ${sub}`}
                    aria-pressed={isSel}
                    onClick={() => setSel(r.key)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSel(r.key);
                      }
                    }}
                    className="cursor-pointer outline-none [&:focus-visible>rect:first-child]:stroke-[#ffd35c]"
                  >
                    <rect x={x - 48} y={y - 24} width={96} height={48} rx={9} fill="#1c1714" stroke={isSel ? '#ffd35c' : c} strokeWidth={isSel ? 4 : 2.5} />
                    <rect x={x - 46.5} y={y - 22.5} width={93} height={6} rx={3} fill={setup && v?.homeTeamId != null ? colorOf(v.homeTeamId) : c} />
                    <text x={x} y={y + 2} textAnchor="middle" fontSize={15} fontWeight={800} fill="#f0e7d6">{r.name}</text>
                    <text x={x} y={y + 17} textAnchor="middle" fontSize={11} fontWeight={600} fill={holder != null && !v?.hidden ? c : '#b3a48c'}>
                      {sub.length > 16 ? `${sub.slice(0, 15)}…` : sub}
                    </text>
                  </g>
                );
              })}
            </svg>
            <div className="pointer-events-none absolute bottom-2 right-2 hidden flex-wrap gap-2 rounded-lg bg-[#141010]/85 px-3 py-1.5 text-[11px] sm:flex">
              {view.teams.map((t) => (
                <span key={t.id} className="flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: t.color }} aria-hidden />
                  {t.name}
                </span>
              ))}
              <span className="flex items-center gap-1 text-text-muted">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: UNCLAIMED }} aria-hidden />
                Unclaimed
              </span>
            </div>
          </div>
          <p className="text-xs text-text-muted">
            Tap a region for its challenge. Dashed lines are borders you can attack across{view.rules.attack === 'any' ? ', though on this board any region can be attacked' : ''}.
            {attackFrom ? ' The marching gold line is your team’s focus.' : ''}
            {view.rules.flip === 'hourly' ? ' Regions change hands on the hour.' : ''}
          </p>
          {/* Region buttons: big tap targets on small screens */}
          <div className="flex gap-2 overflow-x-auto pb-1 sm:hidden">
            {view.regions.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setSel(r.key)}
                className={`min-h-11 shrink-0 rounded-lg border px-3 text-sm ${selected?.key === r.key ? 'border-gold text-gold' : 'border-card-border text-foreground'}`}
              >
                <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: r.hidden ? '#5c5347' : colorOf(r.holderTeamId) }} aria-hidden />
                {r.name}
              </button>
            ))}
          </div>
        </div>

        {/* Region panel */}
        {selected && (
          <RegionPanel
            r={selected}
            view={view}
            colorOf={colorOf}
            nameOf={nameOf}
            busy={busy}
            act={act}
            staffTeam={staffTeam}
            setStaffTeam={setStaffTeam}
          />
        )}
      </div>
      {note && <p role="status" className={`text-sm ${note.type === 'error' ? 'text-red-400' : 'text-accent-green-light'}`}>{note.text}</p>}

      {/* Focus suggestions */}
      {myTeam && view.focus && !setup && view.phase !== 'ended' && (
        <div className="rounded-xl border border-card-border bg-card-bg p-4">
          <SectionTitle>Where next</SectionTitle>
          {view.focus.suggestions.length === 0 ? (
            <p className="text-sm text-text-muted">Nobody has suggested a region yet. Open a region on the map and back it.</p>
          ) : (
            <ul className="space-y-2">
              {view.focus.suggestions.map((s) => (
                <li key={s.subject} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>
                    <span className="font-medium">{regionName(s.subject)}</span>{' '}
                    <span className="text-text-muted">{s.backers} backing{view.focus?.region === s.subject ? ', the focus' : ''}</span>
                  </span>
                  <span className="flex gap-2">
                    <SmallButton onClick={() => act({ action: 'suggest-focus', teamId: myTeam.id, region: s.subject })} disabled={busy}>
                      {s.mine ? 'Unback' : 'Back'}
                    </SmallButton>
                    {voice.decider && view.focus?.region !== s.subject && (
                      <SmallButton gold onClick={() => act({ action: 'set-focus', teamId: myTeam.id, region: s.subject }, `Focus set: ${regionName(s.subject)}.`)} disabled={busy}>
                        Make it the focus
                      </SmallButton>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Homes before the start */}
      {setup && (
        <div className="rounded-xl border border-card-border bg-card-bg p-4">
          <SectionTitle>Home regions</SectionTitle>
          <p className="mb-3 text-sm text-text-muted">
            {view.rules.homes === 'random'
              ? 'Homes are dealt at random, spread apart, and re-dealt if the teams change. Each team starts holding its home.'
              : view.rules.homes === 'captains'
                ? 'Back a home on the map; your captain picks. Any team without a pick by the start gets its most-backed home, or one dealt at random.'
                : 'The host assigns homes. Any team without one by the start is dealt one at random.'}
          </p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {view.teams.map((t) => (
              <li key={t.id} className="flex items-center gap-2 text-sm">
                <span className="h-3 w-3 rounded-sm" style={{ background: t.color }} aria-hidden />
                <span className="font-medium">{t.name}</span>
                <span className="text-text-muted">{t.home ? regionName(t.home) : 'not set yet'}</span>
              </li>
            ))}
          </ul>
          {view.homeSuggestions && view.homeSuggestions.length > 0 && (
            <p className="mt-3 text-xs text-text-muted">
              Your team backs: {view.homeSuggestions.map((s) => `${regionName(s.subject)} (${s.backers})`).join(', ')}.
            </p>
          )}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {/* Standings */}
        <div className="rounded-xl border border-card-border bg-card-bg p-4">
          <SectionTitle>Standings</SectionTitle>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-text-muted">
                <th className="pb-2 font-medium">Team</th>
                <th className="pb-2 text-right font-medium">Regions</th>
                <th className="pb-2 text-right font-medium">An hour</th>
                <th className="pb-2 text-right font-medium">Points</th>
              </tr>
            </thead>
            <tbody>
              {sortedTeams.map((t) => (
                <tr key={t.id} className={`border-t border-card-border/60 ${t.id === myTeam?.id ? 'text-gold' : ''}`}>
                  <td className="py-2">
                    <span className="mr-2 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: t.color }} aria-hidden />
                    {t.name}
                  </td>
                  <td className="py-2 text-right tabular-nums">{t.regions ?? 'Hidden'}</td>
                  <td className="py-2 text-right tabular-nums">{t.income != null ? `+${t.income}` : ''}</td>
                  <td className="py-2 text-right font-semibold tabular-nums">{t.points ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-text-muted">
            Each region held earns {view.rules.pointsPerHour} point{view.rules.pointsPerHour === 1 ? '' : 's'} an hour.
            {view.rules.areaBonus > 0 ? ` A whole area adds ${view.rules.areaBonus} more an hour.` : ''}
          </p>
        </div>

        {/* Areas */}
        <div className="rounded-xl border border-card-border bg-card-bg p-4">
          <SectionTitle>Area bonuses</SectionTitle>
          {view.rules.areaBonus === 0 ? (
            <p className="text-sm text-text-muted">No area bonus on this board.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {view.areas.map((a) => {
                const need = myTeam ? a.regions.filter((k) => regionOf.get(k)?.holderTeamId !== myTeam.id) : [];
                return (
                  <li key={a.key}>
                    <span className="font-semibold">{a.name}</span>{' '}
                    <span className="text-text-muted">
                      Hold {listWords(a.regions.map(regionName))}: +{view.rules.areaBonus} an hour.{' '}
                      {a.holderTeamId != null
                        ? a.holderTeamId === myTeam?.id ? 'You have it.' : `${nameOf(a.holderTeamId)} have it.`
                        : myTeam && need.length < a.regions.length ? `You need ${listWords(need.map(regionName))}.` : 'Nobody yet.'}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* War feed */}
      <div className="rounded-xl border border-card-border bg-card-bg p-4">
        <SectionTitle>War feed</SectionTitle>
        {view.feed.length === 0 ? (
          <p className="text-sm text-text-muted">{setup ? 'The war feed starts with the war.' : 'No captures yet. The first result on a region takes it.'}</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {view.feed.map((e) => (
              <li key={e.id} className="flex items-start justify-between gap-3">
                <span className="flex min-w-0 items-start gap-2">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: colorOf(e.teamId) }} aria-hidden />
                  <span>{e.text}</span>
                </span>
                <span className="shrink-0 text-xs text-text-muted">{ago(e.at, nowMs)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function listWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function Stat({ label, value, gold = false }: { label: string; value: string; gold?: boolean }) {
  return (
    <div className="rounded-xl border border-card-border bg-card-bg px-3 py-2">
      <div className="text-[11px] text-text-muted">{label}</div>
      <div className={`text-base font-bold ${gold ? 'text-gold-light' : ''}`}>{value}</div>
    </div>
  );
}

function SmallButton({ children, onClick, disabled, gold = false }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; gold?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`min-h-11 rounded-lg border px-3 text-sm font-medium transition-colors disabled:opacity-50 ${
        gold ? 'border-gold bg-gold text-brown-dark hover:bg-gold-light' : 'border-card-border text-foreground hover:border-gold/50'
      }`}
    >
      {children}
    </button>
  );
}

function RegionPanel({
  r,
  view,
  colorOf,
  nameOf,
  busy,
  act,
  staffTeam,
  setStaffTeam,
}: {
  r: TerritoryRegionView;
  view: TerritoryView;
  colorOf: (id: number | null) => string;
  nameOf: (id: number | null) => string;
  busy: boolean;
  act: (body: Record<string, unknown>, ok?: string) => Promise<void>;
  staffTeam: string;
  setStaffTeam: (v: string) => void;
}) {
  const v = view.viewer;
  const my = v.teamId;
  const setup = view.phase === 'setup';
  const live = view.phase === 'live';
  const held = r.holderTeamId != null && r.holderTeamId === my;
  const isFocus = view.focus?.region === r.key;
  const backed = view.focus?.suggestions.find((s) => s.subject === r.key);
  const homeBacked = view.homeSuggestions?.find((s) => s.subject === r.key);
  const c = r.hidden ? '#5c5347' : colorOf(r.holderTeamId);
  const holderLine = setup
    ? r.homeTeamId != null ? `Home of ${nameOf(r.homeTeamId)}.` : 'Nobody’s home yet.'
    : r.hidden ? 'Held by another team. Standings are hidden for now.'
      : r.holderTeamId != null ? `Held by ${nameOf(r.holderTeamId)}${r.homeTeamId === r.holderTeamId ? ', their home' : ''}.` : 'Unclaimed. The first eligible result takes it.';
  const yours = !my
    ? null
    : held ? `Yours${r.mine ? ` with ${r.mine.words}${r.mine.by ? ` by ${r.mine.by}` : ''}` : ''}. Keep the best result to hold it.`
      : r.mine ? `Your best: ${r.mine.words}${r.mine.by ? ` by ${r.mine.by}` : ''}.`
        : live ? (r.canAttack ? 'On your border. Any teammate can attack.' : 'Take a bordering region first.') : null;
  const myHome = view.teams.find((t) => t.id === my)?.home ?? null;
  const takenHome = r.homeTeamId != null && r.homeTeamId !== my;
  const area = view.areas.find((a) => a.regions.includes(r.key));

  return (
    <aside className="flex flex-col gap-3 rounded-xl border border-card-border bg-card-bg p-4" aria-label={`${r.name} details`}>
      <div className="flex items-start gap-3">
        <span className="mt-1 h-4 w-4 shrink-0 rounded" style={{ background: c }} aria-hidden />
        <div className="min-w-0">
          <h3 className="font-serif text-xl font-bold">{r.name}</h3>
          <p className="text-sm" style={{ color: r.holderTeamId != null && !r.hidden ? c : undefined }}>{holderLine}</p>
        </div>
      </div>
      <p className="text-xs text-text-muted">{r.content}</p>
      <div className="rounded-lg border border-card-border bg-brown-dark/60 p-3 text-sm">
        <div className="text-[11px] uppercase tracking-[0.08em] text-text-muted">Hold challenge</div>
        <div className="mt-1 font-medium">{r.tileLabel ?? 'No tile yet: the host maps one in the settings.'}</div>
        {!setup && (
          <div className="mt-2">
            {r.best ? (
              <>
                Best to beat: <span className="font-semibold text-gold">{r.best.words}</span>
                {r.best.by ? ` by ${r.best.by}` : ''}
                {r.best.teamId !== r.holderTeamId && !r.hidden ? <span className="text-text-muted"> ({nameOf(r.best.teamId)}, not on its border yet)</span> : null}
              </>
            ) : r.hidden ? (
              <span className="text-text-muted">Other teams&apos; results are hidden for now.</span>
            ) : (
              <span className="text-text-muted">No results yet. Any result takes it.</span>
            )}
          </div>
        )}
        {yours && <div className="mt-1 text-text-muted">{yours}</div>}
      </div>
      <p className="text-xs text-text-muted">
        Worth +{view.rules.pointsPerHour} an hour{area && view.rules.areaBonus > 0 ? `, part of ${area.name} (+${view.rules.areaBonus} an hour for the whole area)` : ''}.
        {live && r.attackers.length > 0 ? ` Can be taken by ${listWords(r.attackers.filter((t) => t !== r.holderTeamId).map(nameOf)) || 'nobody else right now'}.` : ''}
      </p>

      {/* Team actions */}
      {my != null && live && (v.member || v.decider) && (
        <div className="flex flex-wrap gap-2">
          {!isFocus && (
            <SmallButton onClick={() => act({ action: 'suggest-focus', teamId: my, region: r.key })} disabled={busy}>
              {backed?.mine ? 'Unback' : 'Back as next target'}
              {backed ? ` (${backed.backers})` : ''}
            </SmallButton>
          )}
          {v.decider && !isFocus && (
            <SmallButton gold onClick={() => act({ action: 'set-focus', teamId: my, region: r.key }, `Focus set: ${r.name}.`)} disabled={busy}>
              Make it the focus
            </SmallButton>
          )}
          {v.decider && isFocus && (
            <SmallButton onClick={() => act({ action: 'set-focus', teamId: my, region: null }, 'Focus cleared.')} disabled={busy}>
              Clear focus
            </SmallButton>
          )}
          {isFocus && !v.decider && <span className="text-sm text-gold">Your team&apos;s focus.</span>}
        </div>
      )}
      {my != null && setup && view.rules.homes === 'captains' && (v.member || v.decider) && !takenHome && (
        <div className="flex flex-wrap gap-2">
          <SmallButton onClick={() => act({ action: 'suggest-home', teamId: my, region: r.key })} disabled={busy}>
            {homeBacked?.mine ? 'Unback as home' : 'Back as home'}
            {homeBacked ? ` (${homeBacked.backers})` : ''}
          </SmallButton>
          {v.decider && myHome !== r.key && (
            <SmallButton gold onClick={() => act({ action: 'pick-home', teamId: my, region: r.key }, `${r.name} is your home.`)} disabled={busy}>
              Pick as home
            </SmallButton>
          )}
        </div>
      )}
      {my != null && setup && takenHome && <p className="text-xs text-text-muted">Another team&apos;s home.</p>}

      {/* Staff */}
      {v.staff && view.phase !== 'ended' && view.teams.length > 0 && (
        <div className="space-y-2 border-t border-card-border pt-3">
          <div className="text-[11px] uppercase tracking-[0.08em] text-text-muted">Staff</div>
          <Select
            value={staffTeam}
            onChange={setStaffTeam}
            ariaLabel="Team"
            placeholder="Pick a team"
            options={[{ value: 'none', label: setup ? 'No home here' : 'Nobody (unclaimed)' }, ...view.teams.map((t) => ({ value: String(t.id), label: t.name, dot: t.color }))]}
          />
          <div className="flex flex-wrap gap-2">
            {live && (
              <SmallButton
                disabled={busy || !staffTeam}
                onClick={() => act({ action: 'set-holder', region: r.key, teamId: staffTeam === 'none' ? null : Number(staffTeam) }, 'Holder set. Logged in the war feed.')}
              >
                Set holder
              </SmallButton>
            )}
            {setup && (
              <SmallButton
                disabled={busy || !staffTeam}
                onClick={() =>
                  staffTeam === 'none'
                    ? r.homeTeamId != null && act({ action: 'assign-home', teamId: r.homeTeamId, region: null }, 'Home cleared.')
                    : act({ action: 'assign-home', teamId: Number(staffTeam), region: r.key }, `${r.name} assigned.`)
                }
              >
                Assign as home
              </SmallButton>
            )}
          </div>
          {live && <p className="text-[11px] text-text-muted">For fixing mistakes: the next check hands the region to the best eligible result again.</p>}
        </div>
      )}
    </aside>
  );
}
