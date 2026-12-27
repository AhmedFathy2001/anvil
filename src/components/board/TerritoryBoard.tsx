'use client';

// Territory war's board (rules.territory, lib/gameModes/territory): the map, the team's gold bar,
// the region panel, standings, area bonuses and the war feed, laid out like the approved mockup
// (map on the left with the area bonuses under it; the picked region, standings and feed beside it).
// Fetches its own state for the viewer (GET /api/events/:id/territory) and polls while the tab is
// visible. Spectators see the map and the standings the curtain allows; staff get a setup checklist
// and holder and home controls in the region panel.

import { useTileNavBoard } from '@/hooks/useTileNav';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ClanLink from '@/components/ClanLink';
import CrowdList from '@/components/eventFrame/CrowdList';
import FeedList from '@/components/eventFrame/FeedList';
import SectionTitle from '@/components/eventFrame/FrameCardTitle';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import { usePollWhileVisible } from '@/hooks/usePollWhileVisible';
import { openBoardTile } from '@/hooks/useUrlTile';
import type { TerritoryRegionView, TerritoryTeamView, TerritoryView } from '@/lib/gameModes/territoryView';
import { BORDERS, MAP_VIEWBOX, REGIONS, type RegionKey, neighbours, regionName } from '@/lib/gameModes/territoryMap';
import { REGION_BOXES } from '@/lib/gameModes/territoryShapes';
import { WORLD_MAP_URL } from '@/lib/assetUrls';
import { joinNames } from '@/lib/gameModes/elimination';
import { CROWD_MIN } from '@/lib/standingsWindow';

/** The map frame the regions are drawn in: the whole world map at an eighth of its size. */
const MAP_FRAME = { w: 1152, h: 816 };
/** A region's badge on the map, in map units: centred on the region's `at`. */
const BADGE = { w: 116, h: 80 };

const UNCLAIMED = '#8f8170';
const HIDDEN = '#5c5347';
const ATTACKED = '#ff9a85';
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

/** "7h 12m" to a moment: the rotation timer. */
function shortLeft(fromMs: number, toIso: string | null): string | null {
  if (!toIso) return null;
  const mins = Math.max(0, Math.round((Date.parse(toIso) - fromMs) / 60_000));
  const h = Math.floor(mins / 60);
  return h ? `${h}h ${mins % 60}m` : `${mins}m`;
}

/** A pool tile's label without its region's name in front ("Kourend: fastest Hydra" → "fastest Hydra"). */
function tileShort(label: string | null, region: string): string | null {
  if (!label) return null;
  const name = regionName(region);
  return label.startsWith(`${name}: `) ? label.slice(name.length + 2) : label;
}

function ago(iso: string, nowMs: number): string {
  const m = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${s}`;
}

function perHour(n: number): string {
  return `+${n} ${n === 1 ? 'point' : 'points'} an hour`;
}

function listWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** A feed line split into its headline (bold, in the team's colour) and the detail after it. */
function feedParts(text: string): [string, string] {
  const i = text.indexOf(': ');
  if (i > 0) return [`${text.slice(0, i)}.`, text.slice(i + 2)];
  const j = text.indexOf('. ');
  if (j > 0) return [text.slice(0, j + 1), text.slice(j + 2)];
  return [text, ''];
}

/**
 * The camera over the map: the regions in play (those with a tile), the crop that frames them, and
 * the view box after the player's zoom and pan. A smaller board crops to its regions and greys out
 * the rest of the world.
 */
function cameraFor(regions: TerritoryRegionView[], cam: { z: number; cx: number | null; cy: number | null }) {
  const W = MAP_VIEWBOX;
  const playing = new Set(regions.filter((r) => r.tileId != null).map((r) => r.key));
  const base = (() => {
    if (playing.size === 0 || playing.size === REGIONS.length) return W;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const k of playing) {
      const b = REGION_BOXES[k];
      x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
    }
    const pad = 40;
    x0 = Math.max(W.x, x0 - pad); y0 = Math.max(W.y, y0 - pad);
    x1 = Math.min(W.x + W.w, x1 + pad); y1 = Math.min(W.y + W.h, y1 + pad);
    // Never narrower than 16:9-ish, so a two-region board isn't a tall sliver.
    const minW = (y1 - y0) * 1.5;
    if (x1 - x0 < minW) {
      const c = (x0 + x1) / 2;
      x0 = Math.max(W.x, c - minW / 2); x1 = Math.min(W.x + W.w, c + minW / 2);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  })();
  const minZ = Math.min(1, base.w / W.w);
  const z = Math.min(4, Math.max(minZ, cam.z));
  const w = base.w / z;
  const h = base.h / z;
  const cx = cam.cx ?? base.x + base.w / 2;
  const cy = cam.cy ?? base.y + base.h / 2;
  const fit = (c: number, size: number, lo: number, span: number) => (size >= span ? lo + (span - size) / 2 : Math.min(lo + span - size, Math.max(lo, c - size / 2)));
  return { playing, VB: { x: fit(cx, w, W.x, W.w), y: fit(cy, h, W.y, W.h), w, h }, z, minZ };
}

/** The region's challenge icon in a dark round frame; the region's first letter when it has none. */
function RegionIcon({ r, size }: { r: TerritoryRegionView; size: number }) {
  if (r.icon) {
    // eslint-disable-next-line @next/next/no-img-element -- a small sprite from our image cache
    return <img src={r.icon} alt="" width={size} height={size} className="object-contain [image-rendering:pixelated]" style={{ width: size, height: size }} />;
  }
  return <span className="font-serif font-bold text-text-muted" style={{ fontSize: size * 0.6 }} aria-hidden>{r.name[0]}</span>;
}

/**
 * `initial` + `preview`: the map alone, read-only and never fetched or polled, from a view the
 * caller already has (the landing's format card, which reads a public board or draws a sample).
 */
export default function TerritoryBoard({ eventId, initial, preview = false }: { eventId: number; initial?: TerritoryView; preview?: boolean }) {
  const [view, setView] = useState<TerritoryView | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<RegionKey | null>(null);
  const [hover, setHover] = useState<RegionKey | null>(null);
  // The map's camera: zoom (1 = the event's regions fill the frame) and the centre, in map units.
  const [cam, setCam] = useState<{ z: number; cx: number | null; cy: number | null }>({ z: 1, cx: null, cy: null });
  const svgRef = useRef<SVGSVGElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const vbRef = useRef({ x: 0, y: 0, w: 1, h: 1, z: 1, minZ: 1 });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const dragFrom = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const pinchFrom = useRef<number | null>(null);
  const moved = useRef(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ type: 'error' | 'ok'; text: string } | null>(null);
  const [staffTeam, setStaffTeam] = useState('');
  // Rotating regions: the map shows today's tiles, or tomorrow's.
  const [day, setDay] = useState<'today' | 'tomorrow'>('today');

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
    if (preview) return;
    void load();
  }, [load, preview]);
  usePollWhileVisible(load, !preview, POLL_MS);

  const teamOf = useMemo(() => new Map((view?.teams ?? []).map((t) => [t.id, t])), [view]);
  const myTeam = view?.viewer.teamId != null ? teamOf.get(view.viewer.teamId) ?? null : null;
  const regionOf = useMemo(() => new Map((view?.regions ?? []).map((r) => [r.key, r])), [view]);

  // The region panel opens on the team's focus, else its home, else the first region in play.
  const selected: TerritoryRegionView | null = useMemo(() => {
    if (!view || preview) return null;
    const key = sel ?? view.focus?.region ?? myTeam?.home ?? view.regions.find((r) => r.tileId != null)?.key ?? null;
    return (key && regionOf.get(key)) || null;
  }, [view, sel, myTeam, regionOf, preview]);

  // The tile dialog's Left / Right go region by region, over the ones with a challenge to open.
  const nav = useTileNavBoard(view ? view.regions.filter((r) => r.tileId != null && r.tileLabel).map((r) => r.tileId!) : []);

  const playingKey = view ? view.regions.filter((r) => r.tileId != null).map((r) => r.key).join(',') : '';
  useEffect(() => {
    setCam({ z: 1, cx: null, cy: null });
  }, [playingKey]);

  const zoomAt = useCallback((factor: number, at?: { x: number; y: number }) => {
    const v = vbRef.current;
    const nz = Math.min(4, Math.max(v.minZ, v.z * factor));
    const cx = v.x + v.w / 2;
    const cy = v.y + v.h / 2;
    const k = v.z / nz;
    setCam({ z: nz, cx: at ? at.x - (at.x - cx) * k : cx, cy: at ? at.y - (at.y - cy) * k : cy });
  }, []);
  const toMap = (clientX: number, clientY: number) => {
    const el = svgRef.current;
    const v = vbRef.current;
    if (!el) return { x: v.x + v.w / 2, y: v.y + v.h / 2 };
    const r = el.getBoundingClientRect();
    return { x: v.x + ((clientX - r.left) / r.width) * v.w, y: v.y + ((clientY - r.top) / r.height) * v.h };
  };
  const hasMap = !!view;
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // Plain wheel scrolls the page; ctrl/cmd + wheel (and a trackpad pinch) zooms the map.
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const v = vbRef.current;
      zoomAt(Math.exp(-e.deltaY * 0.0025), { x: v.x + ((e.clientX - r.left) / r.width) * v.w, y: v.y + ((e.clientY - r.top) / r.height) * v.h });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [hasMap, zoomAt]);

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

  // The handlers (zoom buttons, wheel, pinch) read the current view through vbRef; it is written
  // after render so render itself stays pure.
  const camNow = view ? cameraFor(view.regions, cam) : null;
  useEffect(() => {
    if (camNow) vbRef.current = { ...camNow.VB, z: camNow.z, minZ: camNow.minZ };
  });

  if (!view) {
    return error ? <div className="rounded-xl border border-card-border bg-card-bg p-4 text-sm text-text-muted">{error}</div> : null;
  }

  const nowMs = Date.parse(view.now);
  const colorOf = (id: number | null) => (id != null ? teamOf.get(id)?.color ?? UNCLAIMED : UNCLAIMED);
  const nameOf = (id: number | null) => (id != null ? teamOf.get(id)?.name ?? 'A team' : 'Unclaimed');
  const live = view.phase === 'live';
  const setup = view.phase === 'setup';
  const ended = view.phase === 'ended';
  const rot = view.rotation;
  const tom = !!rot && day === 'tomorrow';
  // 'open' rotation: tomorrow, every region on a new tile starts unheld.
  const opensTomorrow = (r: TerritoryRegionView | undefined) => tom && rot?.onRotate === 'open' && !!r?.tomorrow && r.tomorrow.tileId !== r.tileId;
  const focusRegion = view.focus?.region ? regionOf.get(view.focus.region) ?? null : null;
  const voice = view.viewer;

  /** Pick a region and, on a phone, bring its panel into view. */
  const pick = (key: RegionKey) => {
    setSel(key);
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches) {
      requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  };

  // The marching attack line: from the focus's nearest held neighbour to the focus.
  const attackFrom = focusRegion && myTeam && focusRegion.holderTeamId !== myTeam.id && !setup
    ? neighbours(focusRegion.key).find((n) => regionOf.get(n)?.holderTeamId === myTeam.id) ?? null
    : null;
  // Regions under attack, as the viewer's team sees it: the one it is attacking (its focus), and its
  // own regions with a rival pressing.
  const attacked = new Set<RegionKey>();
  if (live && myTeam) {
    if (focusRegion && focusRegion.holderTeamId !== myTeam.id) attacked.add(focusRegion.key);
    for (const r of view.regions) if (r.holderTeamId === myTeam.id && r.challenger) attacked.add(r.key);
  }

  // Standings: points, then regions; the rank the viewer's team sits at.
  const sortedTeams = [...view.teams].sort((a, b) => (b.points ?? -1) - (a.points ?? -1) || (b.regions ?? -1) - (a.regions ?? -1) || a.name.localeCompare(b.name));
  const rankOf = (t: TerritoryTeamView) => (t.points == null ? null : sortedTeams.filter((o) => o.points != null && o.points > (t.points ?? 0)).length + 1);
  const myRank = myTeam ? rankOf(myTeam) : null;

  const W = MAP_VIEWBOX;
  const { playing, VB, z, minZ } = camNow!;
  const inPlay = (k: RegionKey) => playing.size === 0 || playing.has(k);
  const regionsInPlay = view.regions.filter((r) => inPlay(r.key));
  const zoomed = z !== 1 || cam.cx != null;
  // Hovering (or picking) a region draws arrows to where its holder can move next.
  const active = hover ?? sel;
  const activeView = active ? regionOf.get(active) ?? null : null;
  const arrows = active && inPlay(active) && view.rules.attack !== 'any'
    ? neighbours(active).filter((n) => inPlay(n)).map((n) => {
        const holder = activeView?.hidden ? null : activeView?.holderTeamId ?? null;
        const target = regionOf.get(n);
        const own = holder != null && !target?.hidden && target?.holderTeamId === holder;
        return { to: n, own, color: holder != null ? colorOf(holder) : '#f0e7d6' };
      })
    : [];
  const left = timeLeft(nowMs, setup ? view.startAt : view.endAt);
  const days = view.startAt && view.endAt ? Math.max(1, Math.round((Date.parse(view.endAt) - Date.parse(view.startAt)) / 86_400_000)) : null;
  const linkKey = (a: string, b: string) => [a, b].sort().join('|');
  const attackKey = attackFrom && focusRegion ? linkKey(attackFrom, focusRegion.key) : null;
  const raidWorth = regionsInPlay.some((r) => r.worth !== view.rules.pointsPerHour);

  // The subline under the title: who you are in this war and how long is left.
  const subline = [
    myTeam ? (voice.decider && !voice.staff ? `You lead ${myTeam.name}.` : `You play for ${myTeam.name}.`) : null,
    myTeam?.home ? `Home: ${regionName(myTeam.home)}.` : null,
    setup && left ? `Starts in ${left}.` : live && left ? `${left} left.` : ended ? 'The war is over.' : null,
  ].filter(Boolean).join(' ');

  const styleEl = (
    <style>{`
      @keyframes terr-drift { to { transform: translate(-120px, 30px); } }
      @keyframes terr-march { to { stroke-dashoffset: -24; } }
      @keyframes terr-pulse { 0%,100% { opacity: .62 } 50% { opacity: .3 } }
      @keyframes terr-contest { 0%,100% { transform: scale(1); } 50% { transform: scale(1.06); } }
      .terr-waves { animation: terr-drift 22s linear infinite; }
      .terr-march { animation: terr-march 1s linear infinite; }
      .terr-pulse { animation: terr-pulse 1.4s ease-in-out infinite; }
      .terr-contest { transform-box: fill-box; transform-origin: center; animation: terr-contest 1.2s ease-in-out infinite; }
      @keyframes terr-arrow-in { from { opacity: 0; } to { opacity: 1; } }
      .terr-arrow { animation: terr-arrow-in .18s ease-out; }
      @keyframes terr-chip-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
      .terr-chip { animation: terr-chip-in .25s ease-out both; }
      @media (prefers-reduced-motion: reduce) { .terr-waves, .terr-march, .terr-pulse, .terr-contest, .terr-arrow, .terr-chip { animation: none; } }
    `}</style>
  );
  const mapEl = (
    <div className="relative overflow-hidden rounded-xl border border-[#5a4526] bg-[#1d2a3a] shadow-[0_0_0_3px_#231c15]">
      <svg
        ref={svgRef}
        viewBox={`${VB.x} ${VB.y} ${VB.w} ${VB.h}`}
        className={`block h-auto w-full select-none ${z > minZ + 0.001 || zoomed ? 'cursor-grab active:cursor-grabbing' : ''}`}
        style={{ touchAction: z > 1.001 ? 'none' : 'pan-y' }}
        role="group"
        aria-label="Map of Gielinor"
        onMouseLeave={() => setHover(null)}
        onPointerDown={(e) => {
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          moved.current = false;
          const v = vbRef.current;
          dragFrom.current = { x: e.clientX, y: e.clientY, cx: v.x + v.w / 2, cy: v.y + v.h / 2 };
          if (pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()];
            pinchFrom.current = Math.hypot(a.x - b.x, a.y - b.y);
          }
        }}
        onPointerMove={(e) => {
          if (!pointers.current.has(e.pointerId)) return;
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (pointers.current.size === 2 && pinchFrom.current) {
            const [a, b] = [...pointers.current.values()];
            const d = Math.hypot(a.x - b.x, a.y - b.y);
            moved.current = true;
            zoomAt(d / pinchFrom.current, toMap((a.x + b.x) / 2, (a.y + b.y) / 2));
            pinchFrom.current = d;
            return;
          }
          const f = dragFrom.current;
          const el = svgRef.current;
          if (!f || !el) return;
          const dx = e.clientX - f.x;
          const dy = e.clientY - f.y;
          if (!moved.current && Math.hypot(dx, dy) < 5) return;
          if (!moved.current) {
            moved.current = true;
            el.setPointerCapture(e.pointerId);
          }
          const v = vbRef.current;
          const k = v.w / el.getBoundingClientRect().width;
          setCam({ z: v.z, cx: f.cx - dx * k, cy: f.cy - dy * k });
        }}
        onPointerUp={(e) => {
          pointers.current.delete(e.pointerId);
          pinchFrom.current = null;
          dragFrom.current = null;
        }}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId);
          pinchFrom.current = null;
          dragFrom.current = null;
        }}
      >
        <defs>
          <filter id="terr-soft" x="-10%" y="-10%" width="120%" height="120%">
            <feGaussianBlur stdDeviation="7" />
          </filter>
          {/* Glints on the water, drifting: one tile of the pattern is exactly one loop of the drift. */}
          <pattern id="terr-wave" width="120" height="30" patternUnits="userSpaceOnUse">
            <ellipse cx="30" cy="8" rx="22" ry="2" fill="rgba(220,240,255,.16)" />
            <ellipse cx="90" cy="23" rx="30" ry="2.4" fill="rgba(200,230,255,.11)" />
          </pattern>
          {REGIONS.map((r) => (
            <clipPath key={r.key} id={`terr-icon-${r.key}`}>
              <circle cx={r.at[0]} cy={r.at[1] - 15} r={17} />
            </clipPath>
          ))}
        </defs>
        {/* The world map itself; regions are tinted over it in their holder's colour. */}
        {/* eslint-disable-next-line clan-scope/clan-prefix -- an svg picture from our image cache, not a link */}
        <image href={WORLD_MAP_URL} x={0} y={0} width={MAP_FRAME.w} height={MAP_FRAME.h} preserveAspectRatio="none" />
        <rect x={W.x} y={W.y} width={W.w} height={W.h} fill="rgba(10,8,8,.18)" />
        {REGIONS.map((r) => {
          const v = regionOf.get(r.key);
          const holder = v?.hidden ? null : v?.holderTeamId ?? null;
          if (!inPlay(r.key)) return <path key={r.key} d={r.path} fill="rgba(12,10,10,.62)" />;
          return (
            <g key={r.key}>
              {holder != null && !opensTomorrow(v) && (
                <path
                  d={r.path}
                  fill={colorOf(holder)}
                  opacity={0.62}
                  filter="url(#terr-soft)"
                  style={{ mixBlendMode: 'color' }}
                  className={attacked.has(r.key) ? 'terr-pulse' : undefined}
                />
              )}
              {holder != null && !opensTomorrow(v) && <path d={r.path} fill={colorOf(holder)} opacity={0.14} filter="url(#terr-soft)" />}
              {selected?.key === r.key && (
                <>
                  <path d={r.path} fill="rgba(255,211,92,.10)" stroke="#ffd35c" strokeWidth={7} strokeOpacity={0.55} strokeLinejoin="round" filter="url(#terr-soft)" />
                  <path d={r.path} fill="none" stroke="#ffe08a" strokeWidth={1.6} strokeLinejoin="round" />
                </>
              )}
            </g>
          );
        })}
        <rect x={W.x - 240} y={W.y - 60} width={W.w + 480} height={W.h + 120} fill="url(#terr-wave)" className="terr-waves" style={{ mixBlendMode: 'screen' }} pointerEvents="none" />
        {/* Borders */}
        {BORDERS.map(({ a, b, sea }) => {
          if (!inPlay(a) || !inPlay(b)) return null;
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
              opacity={active && !attack ? 0.35 : 1}
            />
          );
        })}
        {/* Arrows from the hovered or picked region to where it can move */}
        {active && arrows.map(({ to, own, color }) => {
          const A = REGIONS.find((r) => r.key === active)!.at;
          const B = REGIONS.find((r) => r.key === to)!.at;
          const dx = B[0] - A[0];
          const dy = B[1] - A[1];
          const len = Math.hypot(dx, dy) || 1;
          const hw = BADGE.w / 2;
          const hh = BADGE.h / 2;
          // Leave each badge before the line starts, and stop short of the next.
          const edge = (pad: number) => Math.min((hw + pad) / Math.abs(dx || 1e-6), (hh + pad) / Math.abs(dy || 1e-6)) * len;
          const s0 = edge(4);
          const s1 = edge(8);
          let path: string;
          let head: string;
          if (len - s0 - s1 >= 24) {
            const ux = dx / len;
            const uy = dy / len;
            const x1 = A[0] + ux * s0;
            const y1 = A[1] + uy * s0;
            const x2 = B[0] - ux * s1;
            const y2 = B[1] - uy * s1;
            const hx = x2 - ux * 16;
            const hy = y2 - uy * 16;
            path = `M${x1} ${y1}L${hx} ${hy}`;
            head = `${x2},${y2} ${hx - uy * 9},${hy + ux * 9} ${hx + uy * 9},${hy - ux * 9}`;
          } else {
            // Badges side by side: hop over them, top edge to top edge.
            const x1 = A[0] + Math.sign(dx) * 20;
            const y1 = A[1] - hh - 2;
            const x2 = B[0] - Math.sign(dx) * 20;
            const y2 = B[1] - hh - 4;
            const cx = (x1 + x2) / 2;
            const cy = Math.min(y1, y2) - 46;
            const tx = x2 - cx;
            const ty = y2 - cy;
            const tl = Math.hypot(tx, ty) || 1;
            const ux = tx / tl;
            const uy = ty / tl;
            const hx = x2 - ux * 16;
            const hy = y2 - uy * 16;
            path = `M${x1} ${y1}Q${cx} ${cy} ${hx} ${hy}`;
            head = `${x2},${y2} ${hx - uy * 9},${hy + ux * 9} ${hx + uy * 9},${hy - ux * 9}`;
          }
          const stroke = own ? 'rgba(240,231,214,.55)' : color;
          return (
            <g key={`arrow-${active}-${to}`} className="terr-arrow" pointerEvents="none">
              <path d={path} fill="none" stroke="rgba(10,8,8,.75)" strokeWidth={9} strokeLinecap="round" />
              <path d={path} fill="none" stroke={stroke} strokeWidth={5} strokeDasharray="12 10" strokeLinecap="round" className="terr-march" />
              <polygon points={head} fill={stroke} stroke="rgba(10,8,8,.75)" strokeWidth={2} strokeLinejoin="round" />
            </g>
          );
        })}
        {/* Badges: holder strip, the challenge's icon, the region, who holds it */}
        {REGIONS.map((r) => {
          if (!inPlay(r.key)) return null;
          const v = regionOf.get(r.key);
          const holder = v?.hidden ? null : v?.holderTeamId ?? null;
          const c = v?.hidden ? HIDDEN : colorOf(holder);
          const isSel = selected?.key === r.key;
          const underAttack = attacked.has(r.key) && !isSel;
          const home = v?.homeTeamId != null && v.homeTeamId === holder;
          const holderSub = setup
            ? v?.homeTeamId != null ? `${nameOf(v.homeTeamId)} home` : 'Open'
            : v?.hidden ? 'Hidden' : holder != null ? `${nameOf(holder)}${home ? ', home' : ''}` : 'Unclaimed';
          // Rotating: the badge names the tile it is fought on (today's, or tomorrow's).
          const shownTile = rot && v ? (tom ? v.tomorrow : v.tileId != null ? { tileId: v.tileId, label: v.tileLabel, icon: v.icon } : null) : null;
          const sub = rot ? tileShort(shownTile?.label ?? null, r.key) ?? holderSub : holderSub;
          const opens = opensTomorrow(v);
          const badgeIcon = rot ? shownTile?.icon ?? null : v?.icon ?? null;
          const strip = setup && v?.homeTeamId != null ? colorOf(v.homeTeamId) : holder == null && !v?.hidden ? 'rgba(143,129,112,.45)' : c;
          const [x, y] = r.at;
          const bx = x - BADGE.w / 2;
          const by = y - BADGE.h / 2;
          // The landing's card draws the map a third this size, where a badge's words are specks: the
          // challenge's picture in the holder's colour instead, and the key under the map names the teams.
          if (preview) {
            return (
              <g key={r.key}>
                <circle cx={x} cy={y} r={42} fill="#1c1714" stroke={holder == null ? UNCLAIMED : c} strokeWidth={8} strokeDasharray={holder == null ? '14 10' : undefined} />
                {badgeIcon ? (
                  // eslint-disable-next-line clan-scope/clan-prefix -- an svg picture from our image cache, not a link
                  <image href={badgeIcon} x={x - 28} y={y - 28} width={56} height={56} preserveAspectRatio="xMidYMid meet" style={{ imageRendering: 'pixelated' }} />
                ) : (
                  <text x={x} y={y + 13} textAnchor="middle" fontSize={36} fontWeight={700} fill="#b3a48c">{r.name[0]}</text>
                )}
              </g>
            );
          }
          return (
            <g
              key={r.key}
              role="button"
              tabIndex={0}
              aria-label={`${r.name}, ${rot ? `${sub}, ${holderSub}` : sub}${opens ? ', opens up' : ''}${underAttack ? ', under attack' : ''}`}
              aria-pressed={isSel}
              onClick={() => {
                if (!moved.current) setSel(r.key);
              }}
              onMouseEnter={() => setHover(r.key)}
              onFocus={() => setHover(r.key)}
              onBlur={() => setHover(null)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSel(r.key);
                }
              }}
              className="cursor-pointer outline-none [&:focus-visible>g>rect:first-child]:stroke-[#ffd35c]"
            >
              <g className={underAttack ? 'terr-contest' : undefined}>
                <rect
                  x={bx} y={by} width={BADGE.w} height={BADGE.h} rx={10}
                  fill="#1c1714"
                  stroke={isSel ? '#ffd35c' : underAttack ? ATTACKED : opens ? '#d8cbb3' : holder == null && !v?.hidden ? UNCLAIMED : c}
                  strokeWidth={isSel ? 4 : 2.5}
                  strokeDasharray={underAttack || opens || (holder == null && !v?.hidden && !setup) ? '7 5' : undefined}
                  style={{ filter: 'drop-shadow(0 6px 10px rgba(0,0,0,.55))' }}
                />
                <rect x={bx + 1.5} y={by + 1.5} width={BADGE.w - 3} height={6} rx={3} fill={underAttack ? ATTACKED : opens ? '#5a4526' : strip} />
                <circle cx={x} cy={y - 15} r={18} fill="#141010" stroke="#332a22" strokeWidth={1.5} />
                {badgeIcon ? (
                  // eslint-disable-next-line clan-scope/clan-prefix -- an svg picture from our image cache, not a link
                  <image href={badgeIcon} x={x - 13} y={y - 28} width={26} height={26} preserveAspectRatio="xMidYMid meet" clipPath={`url(#terr-icon-${r.key})`} style={{ imageRendering: 'pixelated' }} />
                ) : (
                  <text x={x} y={y - 9} textAnchor="middle" fontSize={16} fontWeight={700} fill="#b3a48c">{r.name[0]}</text>
                )}
                <text x={x} y={y + 18} textAnchor="middle" fontSize={14} fontWeight={800} fill="#f0e7d6">{r.name}</text>
                <text x={x} y={y + 33} textAnchor="middle" fontSize={rot ? 10 : 11} fontWeight={600} fill={rot ? (tom ? '#ffd35c' : '#d8cbb3') : holder != null && !v?.hidden ? c : '#b3a48c'}>
                  {rot ? (sub.length > 21 ? `${sub.slice(0, 20)}…` : sub) : sub.length > 20 ? `${sub.slice(0, 19)}…` : sub}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
      {!preview && <div className="absolute left-2 top-2 flex flex-col gap-1.5">
        {[
          { label: 'Zoom in', text: '+', factor: 1.4, off: z >= 4 },
          { label: 'Zoom out', text: '−', factor: 1 / 1.4, off: z <= minZ + 0.001 },
        ].map((b) => (
          <button
            key={b.label}
            type="button"
            aria-label={b.label}
            title={b.label}
            disabled={b.off}
            onClick={() => zoomAt(b.factor)}
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#5a4526] bg-[#141010]/85 text-xl font-bold text-foreground hover:border-gold/70 disabled:opacity-40"
          >
            {b.text}
          </button>
        ))}
        {zoomed && (
          <button
            type="button"
            onClick={() => setCam({ z: 1, cx: null, cy: null })}
            className="h-11 rounded-lg border border-[#5a4526] bg-[#141010]/85 px-2 text-xs font-semibold text-foreground hover:border-gold/70"
          >
            Fit
          </button>
        )}
      </div>}
      {!preview && <Legend view={view} opens={tom && rot?.onRotate === 'open'} className="pointer-events-none absolute bottom-2 right-2 hidden sm:flex" />}
    </div>
  );
  // The landing's card: the map alone, fitted to the board's regions, nothing to press.
  if (preview) {
    return (
      <section inert aria-label="Territory war map" className="pointer-events-none">
        {styleEl}
        {mapEl}
        {/* Under the map, not over it: at this size the key would cover a third of the regions. */}
        <Legend view={view} className="mt-2 flex justify-center" />
      </section>
    );
  }

  return (
    <section {...nav} className="space-y-4" aria-label="Territory war">
      {styleEl}

      {/* Heading */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-5 w-1 rounded bg-gold" aria-hidden />
            <span className="text-xs font-semibold uppercase tracking-[0.1em] text-text-muted">
              Territory war, {view.teams.length} team{view.teams.length === 1 ? '' : 's'}{days ? `, ${days} day${days === 1 ? '' : 's'}` : ''}
            </span>
          </div>
          <h2 className="mt-1 font-serif text-2xl font-bold sm:text-3xl">War for Gielinor</h2>
          {subline && <p className="mt-1 text-sm text-text-muted">{subline}</p>}
        </div>
        {rot && (
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
            <div className="rounded-xl border border-[#5a4526] bg-[#2a2117] px-3 py-2">
              <div className="text-[11px] text-[#d8cbb3]">Next rotation in</div>
              <div className="text-base font-bold text-gold-light sm:text-lg">{shortLeft(nowMs, rot.nextAt) ?? 'No more rotations'}</div>
            </div>
            {days && <Stat label="War day" value={`${setup ? 0 : Math.min(rot.day, days)} of ${days}`} />}
          </div>
        )}
        {myTeam && !setup && (
          <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto">
            <Stat label="Regions held" value={`${myTeam.regions ?? 0} of ${regionsInPlay.length}`} />
            <Stat label="Income" value={`+${myTeam.income ?? 0} an hour`} gold />
            <Stat label="Score" value={`${myTeam.points ?? 0}${myRank ? `, ${ordinal(myRank)}` : ''}`} />
          </div>
        )}
      </div>

      {voice.staff && !ended && <HostChecklist view={view} nameOf={nameOf} />}

      {/* The gold "Your war" bar */}
      {myTeam && <GoldBar view={view} myTeam={myTeam} rank={myRank} regionOf={regionOf} nameOf={nameOf} pick={pick} />}

      {ended && view.awards && <Recap view={view} nameOf={nameOf} colorOf={colorOf} />}

      {/* How you score: always on the page, in three steps */}
      {!ended && (
        <ol className="grid gap-2 sm:grid-cols-3" aria-label="How you score">
          {[
            {
              title: 'Win a region',
              body: rot
                ? `Every region fights on one challenge at a time, like "${view.regions.find((r) => r.tileLabel)?.tileLabel ?? 'Fastest Vorkath kill'}", and moves to its next one every ${rot.hours} hours. The best result on today's tile holds it. Your home region is yours from the start.${view.rules.flip === 'hourly' ? ' Regions change hands on the hour.' : ''}`
                : `Every region has one challenge, like "${view.regions.find((r) => r.tileLabel)?.tileLabel ?? 'Fastest Vorkath kill'}". The team with the best result holds it. Your home region is yours from the start.${view.rules.flip === 'hourly' ? ' Regions change hands on the hour.' : ''}`,
            },
            {
              title: 'Hold it to score',
              body: `Every region you hold earns ${view.rules.pointsPerHour} point${view.rules.pointsPerHour === 1 ? '' : 's'} an hour until the end${raidWorth ? ', some more (see each region)' : ''}.${view.rules.areaBonus > 0 ? ` Hold a whole area, like Kourend and Varlamore, for ${view.rules.areaBonus} more an hour.` : ''} Most points at the end wins.`,
            },
            {
              title: view.rules.attack === 'any' ? 'Take any region' : 'Push from your borders',
              body: view.rules.attack === 'any'
                ? 'Any region can be taken: beat the best result on its challenge.'
                : 'You can only take regions next to ones you hold. Beat the holder’s best result and it’s yours.',
            },
          ].map((step, i) => (
            <li key={step.title} className="flex gap-3 rounded-xl border border-card-border bg-card-bg p-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gold text-sm font-black text-brown-dark" aria-hidden>{i + 1}</span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-foreground">{step.title}</div>
                <p className="text-xs text-text-muted">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
      {view.curtain && <p className="rounded-xl border border-card-border bg-card-bg px-4 py-2 text-xs text-text-muted">{view.curtain} You can see your own team&apos;s regions and results.</p>}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr]">
        {/* The map */}
        <div className="min-w-0 space-y-2 lg:col-start-1 lg:row-start-1">
          {rot && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="radiogroup" aria-label="Which tiles the map shows" className="flex gap-1 rounded-xl border border-card-border bg-card-bg p-1">
                {(['today', 'tomorrow'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    role="radio"
                    aria-checked={day === d}
                    onClick={() => setDay(d)}
                    className={`min-h-11 rounded-lg px-4 text-sm font-bold ${day === d ? 'bg-gold text-brown-dark' : 'text-[#d8cbb3] hover:text-foreground'}`}
                  >
                    {d === 'today' ? 'Today' : 'Tomorrow'}
                  </button>
                ))}
              </div>
              <span className="text-[13px] text-text-muted">
                {tom
                  ? rot.tomorrowAt
                    ? `Tomorrow from ${new Date(rot.tomorrowAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}. ${rot.onRotate === 'open' ? 'Every region on a new tile opens up at the switch.' : 'Holders keep their regions until beaten.'}`
                    : 'No switch before tomorrow: the tiles stay the same.'
                  : `${setup ? 'Day 1' : `Day ${rot.day}`}. Pick a region to see its pool.`}
              </span>
            </div>
          )}
          {mapEl}
          <Legend view={view} opens={tom && rot?.onRotate === 'open'} className="flex sm:hidden" />
          {/* Region buttons: big tap targets on small screens */}
          <div className="flex gap-2 overflow-x-auto pb-1 sm:hidden" aria-label="Regions">
            {regionsInPlay.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => pick(r.key)}
                aria-pressed={selected?.key === r.key}
                className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm ${selected?.key === r.key ? 'border-gold text-gold' : attacked.has(r.key) ? 'border-dashed border-[#ff9a85] text-foreground' : 'border-card-border text-foreground'}`}
              >
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: r.hidden ? HIDDEN : colorOf(r.holderTeamId) }} aria-hidden />
                {r.name}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
            <span>Tap a region for its challenge. Drag to look around, pinch or ctrl and scroll to zoom.</span>
            <span>{view.rules.attack === 'any' ? 'Dashed lines are borders, though on this board any region can be attacked.' : 'Dashed lines are borders you can attack across.'}</span>
            {attackFrom && <span><strong className="text-gold-light">Marching gold line</strong>: your attack in progress.</span>}
            {attacked.size > 0 && <span><strong className="text-[#ff9a85]">Pulsing dashed badge</strong>: a region under attack.</span>}
            {view.rules.flip === 'hourly' && <span>Regions change hands on the hour.</span>}
          </div>
        </div>

        {/* Beside the map: the picked region, standings and the war feed */}
        <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          {selected && (
            <RegionPanel
              ref={panelRef}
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
          {note && <p role="status" className={`text-sm ${note.type === 'error' ? 'text-red-400' : 'text-accent-green-light'}`}>{note.text}</p>}

          {/* Standings */}
          <div className="rounded-xl border border-card-border bg-card-bg p-4">
            <SectionTitle className="mb-3">Standings</SectionTitle>
            <CrowdList rows={sortedTeams} noun="teams" namesOf={(t) => t.name} isMine={(t) => t.id === myTeam?.id} render={(list) => (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-text-muted">
                  <th className="pb-2 font-medium">Team</th>
                  <th className="pb-2 text-right font-medium">Regions</th>
                  <th className="pb-2 text-right font-medium">An hour</th>
                  <th className="pb-2 text-right font-medium">Score</th>
                </tr>
              </thead>
              <tbody>
                {list.map((t) => (
                  <tr key={t.id} className={`border-t border-card-border/60 ${t.id === myTeam?.id ? 'font-semibold text-gold' : ''}`}>
                    <td className="py-2">
                      <span className="mr-2 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: t.color }} aria-hidden />
                      {t.name}
                    </td>
                    <td className="py-2 text-right tabular-nums">{t.regions ?? 'Hidden'}</td>
                    <td className="py-2 text-right tabular-nums">{t.income != null ? `+${t.income}` : ''}</td>
                    <td className={`py-2 text-right font-bold tabular-nums ${t.id === myTeam?.id ? 'text-gold-light' : ''}`}>{t.points ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            )} />
            {view.teams.length === 0 ? (
              <p className="mt-2 text-xs text-text-muted">No teams yet.</p>
            ) : (
              <p className="mt-2 text-xs text-text-muted">Points build up every hour from the regions a team holds, so a team earning more an hour can still catch the leader.</p>
            )}
          </div>

          {/* War feed */}
          <div className="rounded-xl border border-card-border bg-card-bg p-4">
            <SectionTitle className="mb-3">War feed</SectionTitle>
            {view.feed.length === 0 ? (
              <p className="text-sm text-text-muted">{setup ? 'The war feed starts with the war.' : 'No captures yet. The first result on a region takes it.'}</p>
            ) : (
              <FeedList
                compact
                className="max-h-[28rem] overflow-y-auto pr-1"
                lines={view.feed.map((e) => {
                  const [head, rest] = feedParts(e.text);
                  const mine = e.teamId != null && e.teamId === myTeam?.id;
                  return { key: e.id, who: mine ? head.replace(myTeam!.name, 'You') : head, whoColor: e.teamId != null ? colorOf(e.teamId) : undefined, text: rest, when: ago(e.at, nowMs) };
                })}
              />
            )}
          </div>
        </div>

        {/* Under the map: area bonuses, where next, homes */}
        <div className="min-w-0 space-y-4 self-start lg:col-start-1 lg:row-start-2">
          {view.rules.areaBonus > 0 && (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" aria-label="Area bonuses">
              {view.areas.filter((a) => a.regions.every((k) => inPlay(k))).map((a) => {
                const need = myTeam ? a.regions.filter((k) => regionOf.get(k)?.holderTeamId !== myTeam.id) : [];
                const status = a.holderTeamId != null
                  ? a.holderTeamId === myTeam?.id ? 'You have it.' : `${nameOf(a.holderTeamId)} have it.`
                  : myTeam && need.length < a.regions.length ? `You need ${listWords(need.map(regionName))}.` : 'Nobody yet.';
                return (
                  <div key={a.key} className={`rounded-xl border bg-card-bg px-3.5 py-3 text-sm ${a.holderTeamId != null && a.holderTeamId === myTeam?.id ? 'border-gold/60' : 'border-card-border'}`}>
                    <div className="mb-1 flex items-center gap-2 font-bold">
                      {a.holderTeamId != null && <span className="h-2.5 w-2.5 rounded-sm" style={{ background: colorOf(a.holderTeamId) }} aria-hidden />}
                      {a.name} bonus
                    </div>
                    <p className="text-text-muted">Hold {listWords(a.regions.map(regionName))}: +{view.rules.areaBonus} an hour. {status}</p>
                  </div>
                );
              })}
            </div>
          )}

          {/* Where next: the team's suggestions */}
          {myTeam && view.focus && live && (
            <div className="rounded-xl border border-card-border bg-card-bg p-4">
              <SectionTitle className="mb-3">Where next</SectionTitle>
              <p className="mb-3 text-xs text-text-muted">
                Anyone on the team can back the next region to attack. {voice.decider ? 'You set the team focus; the gold bar leads with it.' : 'Your captain sets the team focus; the gold bar leads with it.'}
              </p>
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
          {setup && <HomesCard view={view} />}
        </div>
      </div>
    </section>
  );
}

/** The teams worth a key: all of a few, or with a crowd only those holding a region, and your own. */
function onTheMap(view: TerritoryView): TerritoryTeamView[] {
  if (view.teams.length <= CROWD_MIN) return view.teams;
  const holders = new Set(view.regions.map((r) => r.holderTeamId));
  return view.teams.filter((t) => holders.has(t.id) || t.id === view.viewer.teamId);
}

function Legend({ view, className, opens = false }: { view: TerritoryView; className: string; opens?: boolean }) {
  return (
    <div className={`${className} flex-wrap gap-x-3 gap-y-1 rounded-lg bg-[#141010]/85 px-3 py-1.5 text-[11px]`}>
      {onTheMap(view).map((t) => (
        <span key={t.id} className="flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: t.color }} aria-hidden />
          {t.name}
        </span>
      ))}
      <span className="flex items-center gap-1 text-text-muted">
        <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-text-muted" aria-hidden />
        {opens ? 'Opens up' : 'Unclaimed'}
      </span>
    </div>
  );
}

function Stat({ label, value, gold = false }: { label: string; value: string; gold?: boolean }) {
  return (
    <div className="min-w-0 rounded-xl border border-card-border bg-card-bg px-3 py-2">
      <div className="text-[11px] text-text-muted">{label}</div>
      <div className={`truncate text-base font-bold sm:text-lg ${gold ? 'text-gold-light' : ''}`}>{value}</div>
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

/**
 * The gold "Your war" bar: the team's regions and income, then what to do next as chips, the team's
 * focus first: regions to defend (a rival is pressing), to attack (beat this), and open ones nobody
 * holds. Each chip opens its region.
 */
function GoldBar({
  view,
  myTeam,
  rank,
  regionOf,
  nameOf,
  pick,
}: {
  view: TerritoryView;
  myTeam: TerritoryTeamView;
  rank: number | null;
  regionOf: Map<RegionKey, TerritoryRegionView>;
  nameOf: (id: number | null) => string;
  pick: (key: RegionKey) => void;
}) {
  const setup = view.phase === 'setup';
  const live = view.phase === 'live';
  if (setup) {
    const home = myTeam.home ? regionOf.get(myTeam.home) : null;
    const how = view.rules.homes === 'random'
      ? 'Dealt at random, spread apart from the other teams.'
      : view.rules.homes === 'captains'
        ? myTeam.home ? 'Picked by your captain.' : 'Back a home on the map; your captain picks before the start.'
        : myTeam.home ? 'Assigned by the host.' : 'The host assigns your home before the start.';
    return (
      <div className="flex flex-col gap-1 rounded-xl border border-gold bg-[#2a2117] px-4 py-3">
        <div className="text-[15px] font-extrabold">{home ? `Your home: ${home.name}` : 'Your home is not set yet'}</div>
        <p className="text-sm text-[#d8cbb3]">{how} Every team starts the war holding its home, and a home can be lost like any region.</p>
        {home && (
          <button type="button" onClick={() => pick(home.key)} className="mt-1 min-h-11 self-start rounded-lg border border-[#5a4526] bg-[#141010] px-3 text-sm hover:border-gold/60">
            See {home.name}&apos;s challenge
          </button>
        )}
      </div>
    );
  }

  const focus = view.focus?.region ? regionOf.get(view.focus.region) ?? null : null;
  const backers = focus ? view.focus?.suggestions.find((s) => s.subject === focus.key)?.backers ?? 0 : 0;
  type Chip = { key: RegionKey; tone: 'defend' | 'attack' | 'open' | 'focus'; body: React.ReactNode };
  const chips: Chip[] = [];
  const seen = new Set<RegionKey>();
  if (live && focus) {
    const held = focus.holderTeamId === myTeam.id;
    chips.push({
      key: focus.key,
      tone: 'focus',
      body: (
        <>
          Team focus: <strong>{focus.name}</strong>
          {held ? ', keep it' : focus.best && !focus.hidden ? `, beat ${focus.best.words}` : ', any result takes it'}
          {backers ? `, backed by ${backers}` : ''}
        </>
      ),
    });
    seen.add(focus.key);
  }
  if (live) {
    for (const r of view.regions) {
      if (seen.has(r.key) || r.holderTeamId !== myTeam.id || !r.challenger) continue;
      chips.push({
        key: r.key,
        tone: 'defend',
        body: (
          <>
            Defend <strong>{r.name}</strong>: {nameOf(r.challenger.teamId)} {r.challenger.behind ? `${r.challenger.behind} behind` : `on ${r.challenger.words}`}
          </>
        ),
      });
      seen.add(r.key);
    }
    const attackable = view.regions.filter((r) => !seen.has(r.key) && r.canAttack && r.holderTeamId !== myTeam.id && r.tileId != null);
    for (const r of attackable.filter((x) => x.holderTeamId != null || x.hidden).slice(0, 2)) {
      chips.push({
        key: r.key,
        tone: 'attack',
        body: (
          <>
            Attack <strong>{r.name}</strong>: {r.best && !r.hidden ? `beat ${r.best.words}` : 'beat the holder'}
            {r.mine ? `, your best ${r.mine.words}` : ''}
          </>
        ),
      });
      seen.add(r.key);
    }
    for (const r of attackable.filter((x) => x.holderTeamId == null && !x.hidden).slice(0, 2)) {
      chips.push({ key: r.key, tone: 'open', body: <>Open: <strong>{r.name}</strong>, nobody holds it</> });
      seen.add(r.key);
    }
  }
  const toneClass: Record<Chip['tone'], string> = {
    defend: 'border-[#b7442c] bg-[#2b1a14]',
    attack: 'border-[#5a4526] bg-[#141010]',
    open: 'border-dashed border-[#5a4526] text-text-muted',
    focus: 'border-dashed border-gold text-gold-light',
  };
  const n = myTeam.regions ?? 0;
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-gold bg-[#2a2117] px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-[15px] font-extrabold">
          <span className="mr-2 inline-block h-3 w-3 rounded-sm align-baseline" style={{ background: myTeam.color }} aria-hidden />
          {view.phase === 'ended' ? `Your war is over: ${n} region${n === 1 ? '' : 's'} held at the end` : `Your war: ${n} region${n === 1 ? '' : 's'}, +${myTeam.income ?? 0} an hour`}
        </span>
        <span className="font-bold text-gold-light">{rank ? `${ordinal(rank)}, ` : ''}{myTeam.points ?? 0}</span>
      </div>
      {chips.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {chips.map((c, i) => (
            <button
              key={c.key}
              type="button"
              onClick={() => pick(c.key)}
              className={`terr-chip min-h-11 rounded-lg border px-3 py-1.5 text-left text-sm hover:border-gold/70 ${toneClass[c.tone]}`}
              style={{ animationDelay: `${i * 40}ms` }}
            >
              {c.body}
            </button>
          ))}
        </div>
      ) : live ? (
        <p className="text-sm text-[#d8cbb3]">Nothing on your borders to take right now. Keep your results ahead to hold what you have.</p>
      ) : null}
      {live && !focus && <p className="text-xs text-text-muted">No team focus yet. Open a region and back it; {view.viewer.decider ? 'you' : 'your captain'} can make it the focus.</p>}
    </div>
  );
}

/** Before the start: where every team begins, and how homes are given out. */
function HomesCard({ view }: { view: TerritoryView }) {
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4">
      <SectionTitle className="mb-3">Home regions</SectionTitle>
      <p className="mb-3 text-sm text-text-muted">
        {view.rules.homes === 'random'
          ? 'Homes are dealt at random, spread apart, and dealt again if the teams change.'
          : view.rules.homes === 'captains'
            ? 'Teammates back a home on the map and the captain picks. A team without a pick at the start gets its most-backed home, or one dealt at random.'
            : 'The host assigns homes. A team without one at the start is dealt one at random.'}{' '}
        Homes count like any region and can be lost.
      </p>
      {view.teams.length === 0 ? (
        <p className="text-sm text-text-muted">No teams yet. Homes are given out once there are teams.</p>
      ) : (
        <CrowdList rows={view.teams} noun="teams" namesOf={(t) => t.name} isMine={(t) => t.id === view.viewer.teamId} render={(list) => (
        <ul className="grid gap-2 sm:grid-cols-2">
          {list.map((t) => (
            <li key={t.id} className="flex items-center gap-2 text-sm">
              <span className="h-3 w-3 rounded-sm" style={{ background: t.color }} aria-hidden />
              <span className="font-medium">{t.name}</span>
              <span className="text-text-muted">{t.home ? `start in ${regionName(t.home)}` : 'no home yet'}</span>
            </li>
          ))}
        </ul>
        )} />
      )}
      {view.homeSuggestions && view.homeSuggestions.length > 0 && (
        <p className="mt-2 text-xs text-text-muted">
          Your team backs: {view.homeSuggestions.map((s) => `${regionName(s.subject)} (${s.backers})`).join(', ')}.
        </p>
      )}
    </div>
  );
}

/** For staff: what the war still needs before it can start, and where to change it. */
function HostChecklist({ view, nameOf }: { view: TerritoryView; nameOf: (id: number | null) => string }) {
  const setup = view.phase === 'setup';
  const mapped = view.regions.filter((r) => r.tileId != null).length;
  const teams = view.teams.length;
  const homes = view.teams.filter((t) => t.home).length;
  const days = view.startAt && view.endAt ? (Date.parse(view.endAt) - Date.parse(view.startAt)) / 86_400_000 : null;
  const settings = `/admin/events/${view.eventId}/tiles?rules=1#game-mode`;
  const items: { done: boolean; title: string; body: string; href?: string; cta?: string }[] = [
    {
      done: mapped === view.regions.length,
      title: `${mapped} of ${view.regions.length} regions have a challenge`,
      body: mapped === view.regions.length ? 'Each region is won by its challenge tile. Change any of them on the Tiles tab.' : 'A region without a challenge tile sits out of the war. Add tiles, then map them in the war settings.',
      href: `/admin/events/${view.eventId}/tiles`,
      cta: 'Regions and challenges',
    },
    {
      done: teams >= 2,
      title: teams >= 2 ? `${teams} teams` : 'Add at least two teams',
      body: 'A clan v clan war is one team per clan; invite clans as co-hosts. Two to six teams fit the map well.',
      href: `/admin/events/${view.eventId}/teams`,
      cta: 'Teams',
    },
    {
      done: teams > 0 && homes >= teams,
      title: teams === 0 ? 'Homes are given out once there are teams' : `${homes} of ${teams} teams have a home`,
      body: view.rules.homes === 'random'
        ? 'Dealt at random, spread apart. Nothing to do.'
        : view.rules.homes === 'captains'
          ? 'Captains pick on this board. Anyone without a pick at the start gets one dealt.'
          : 'You assign homes: open a region below and use Assign as home. Anyone left without one is dealt one at the start.',
    },
    {
      done: !!view.startAt && !!view.endAt,
      title: view.startAt && view.endAt ? `Runs ${Math.round(days ?? 0)} day${Math.round(days ?? 0) === 1 ? '' : 's'}` : 'Set a start and an end',
      body: days != null && (days < 3 || days > 7) ? 'Three to seven days plays best: long enough for fronts to move, short enough to stay tense.' : 'Points build up every hour between the start and the end.',
      href: `/admin/events/${view.eventId}/settings#schedule`,
      cta: 'Dates',
    },
  ];
  const rulesLine = [
    view.rules.homes === 'random' ? 'Homes dealt at random.' : view.rules.homes === 'captains' ? 'Captains pick homes.' : 'You assign homes.',
    view.rules.attack === 'adjacent' ? 'Teams take regions on their border.' : 'Any team can take any region.',
    view.rules.flip === 'instant' ? 'A region changes hands the moment its best is beaten.' : 'Regions change hands on the hour.',
    `${view.rules.pointsPerHour} point${view.rules.pointsPerHour === 1 ? '' : 's'} an hour a region${view.rules.areaBonus > 0 ? `, +${view.rules.areaBonus} for a whole area` : ''}.`,
  ].join(' ');
  const left = items.filter((i) => !i.done).length;
  return (
    <details open={setup && left > 0} className="group rounded-xl border border-card-border bg-card-bg">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
        <span className="flex items-center gap-2">
          <span className="h-5 w-1 rounded bg-gold" aria-hidden />
          <span className="text-sm font-bold">{setup ? 'Host checklist' : 'Host tools'}</span>
          <span className="text-xs text-text-muted">
            {setup ? (left === 0 ? 'Ready to start.' : `${left} thing${left === 1 ? '' : 's'} to check.`) : 'Open a region to set its holder by hand. Every change is logged in the war feed.'}
          </span>
        </span>
        <span className="text-xs text-text-muted transition-transform group-open:rotate-180" aria-hidden>▾</span>
      </summary>
      <div className="space-y-3 border-t border-card-border/70 px-4 py-3">
        {setup && (
          <ol className="grid gap-2 md:grid-cols-2">
            {items.map((it, i) => (
              <li key={it.title} className={`flex gap-3 rounded-lg border p-3 ${it.done ? 'border-card-border' : 'border-gold/50 bg-gold/5'}`}>
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-black ${it.done ? 'bg-accent-green/80 text-brown-dark' : 'bg-gold text-brown-dark'}`}
                  aria-label={it.done ? 'Done' : 'To do'}
                >
                  {i + 1}
                </span>
                <div className="min-w-0 text-sm">
                  <div className="font-semibold">{it.title}</div>
                  <p className="text-xs text-text-muted">{it.body}</p>
                  {it.href && (
                    <ClanLink href={it.href} className="mt-1 inline-flex min-h-11 items-center text-xs font-semibold text-gold hover:underline">
                      {it.cta}
                    </ClanLink>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
        <p className="text-xs text-text-muted">
          War rules: {rulesLine}{' '}
          <ClanLink href={settings} className="inline-flex min-h-11 items-center font-semibold text-gold hover:underline">Change the war rules</ClanLink>
        </p>
        {!setup && view.teams.length > 0 && (
          <p className="text-xs text-text-muted">Teams: {onTheMap(view).map((t) => `${nameOf(t.id)} ${t.regions ?? 0}`).join(', ')} regions.</p>
        )}
      </div>
    </details>
  );
}

/** After the end: the final standings' story, from the hold history. */
function Recap({ view, nameOf, colorOf }: { view: TerritoryView; nameOf: (id: number | null) => string; colorOf: (id: number | null) => string }) {
  const a = view.awards!;
  const winner = [...view.teams].sort((x, y) => (y.points ?? -1) - (x.points ?? -1))[0];
  const cards = [
    a.longestHold && { title: 'Longest hold', team: a.longestHold.teamId, body: `${regionName(a.longestHold.region)} for ${a.longestHold.hours >= 48 ? `${Math.round(a.longestHold.hours / 24)} days` : `${Math.round(a.longestHold.hours)} hours`}` },
    a.mostCaptures && { title: 'Most captures', team: a.mostCaptures.teamId, body: `${a.mostCaptures.count} region${a.mostCaptures.count === 1 ? '' : 's'} taken` },
    a.lastSteal && { title: 'Last-minute steal', team: a.lastSteal.teamId, body: `${regionName(a.lastSteal.region)}, ${a.lastSteal.minutesLeft} minute${a.lastSteal.minutesLeft === 1 ? '' : 's'} before the end` },
  ].filter((c): c is { title: string; team: number; body: string } => !!c);
  return (
    <div className="rounded-xl border border-gold/60 bg-card-bg p-4">
      <SectionTitle className="mb-3">War recap</SectionTitle>
      {winner && winner.points != null && (
        <p className="mb-3 text-sm">
          <strong style={{ color: winner.color }}>{winner.name}</strong> won with {winner.points} points from the hours they held. The map below is how the war ended.
        </p>
      )}
      {cards.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-3">
          {cards.map((c) => (
            <div key={c.title} className="rounded-lg border border-card-border bg-brown-dark/60 p-3 text-sm">
              <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted">{c.title}</div>
              <div className="mt-1 font-bold" style={{ color: colorOf(c.team) }}>{nameOf(c.team)}</div>
              <div className="text-text-muted">{c.body}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RegionPanel({
  ref,
  r,
  view,
  colorOf,
  nameOf,
  busy,
  act,
  staffTeam,
  setStaffTeam,
}: {
  ref: React.Ref<HTMLElement>;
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
  const c = r.hidden ? HIDDEN : colorOf(r.holderTeamId);
  const holderLine = setup
    ? r.homeTeamId != null ? `Home of ${nameOf(r.homeTeamId)}.` : 'Nobody’s home yet.'
    : r.hidden ? 'Held by another team. Standings are hidden for now.'
      : r.holderTeamId != null ? `Held by ${nameOf(r.holderTeamId)}${r.homeTeamId === r.holderTeamId ? ', their home' : ''}.` : 'Unclaimed. The first eligible result takes it.';
  const yours = !my
    ? null
    : held ? (r.homeTeamId === my ? `Your home${r.mine ? `, held with ${r.mine.words}${r.mine.by ? ` by ${r.mine.by}` : ''}` : ''}. It can be taken like any other.` : `Yours${r.mine ? ` with ${r.mine.words}${r.mine.by ? ` by ${r.mine.by}` : ''}` : ''}. Defend it by keeping the best result.`)
      : r.mine ? `Your best: ${r.mine.words}${r.mine.by ? ` by ${r.mine.by}` : ''}.${backed ? ` ${backed.backers} teammate${backed.backers === 1 ? '' : 's'} backing it.` : ''}`
        : live ? (r.canAttack ? 'On your border. Any teammate can attack.' : 'Take a bordering region first.') : null;
  const myHome = view.teams.find((t) => t.id === my)?.home ?? null;
  const takenHome = r.homeTeamId != null && r.homeTeamId !== my;
  const area = view.areas.find((a) => a.regions.includes(r.key));
  const canAct = my != null && (v.member || v.decider);

  // The one big button, as the mockup has it: what this region means for your team right now.
  let primary: { label: string; tone: 'gold' | 'quiet' | 'progress'; onClick?: () => void } | null = null;
  if (my != null && live) {
    if (held) primary = { label: 'You hold this', tone: 'quiet' };
    else if (!r.canAttack) primary = { label: 'Not on your border yet', tone: 'quiet' };
    else if (isFocus) primary = { label: 'Attack in progress', tone: 'progress' };
    else if (v.decider) primary = { label: `Attack ${r.name}`, tone: 'gold', onClick: () => void act({ action: 'set-focus', teamId: my, region: r.key }, `${r.name} is your team’s focus. It leads your gold bar.`) };
    else if (canAct) primary = { label: backed?.mine ? `You back attacking ${r.name}` : `Back attacking ${r.name}`, tone: backed?.mine ? 'progress' : 'gold', onClick: () => void act({ action: 'suggest-focus', teamId: my, region: r.key }) };
  }

  return (
    <aside ref={ref} className="flex scroll-mt-4 flex-col gap-3 rounded-xl border border-card-border bg-card-bg p-4" aria-label={`${r.name} details`}>
      <div className="flex items-center gap-3">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border-2 bg-[#141010]" style={{ borderColor: r.holderTeamId == null && !r.hidden ? UNCLAIMED : c }}>
          <RegionIcon r={r} size={40} />
        </div>
        <div className="min-w-0">
          <h3 className="font-serif text-xl font-bold">{r.name}</h3>
          <p className="text-sm" style={{ color: r.holderTeamId != null && !r.hidden ? c : undefined }}>{holderLine}</p>
        </div>
      </div>
      <p className="text-xs text-text-muted">{r.content}</p>
      <div className="flex flex-col gap-1 rounded-lg border border-[#5a4526] bg-[#141010] p-3 text-sm">
        <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-text-muted">{view.rotation ? 'Today’s tile' : 'Hold challenge'}</div>
        <div className="font-bold">{r.tileLabel ?? (r.tileId == null ? 'No challenge yet: the host maps one in the settings.' : 'Shown when the board is revealed.')}</div>
        {!setup && (
          <div>
            {r.best ? (
              <>
                Best to beat: <strong className="text-gold-light">{r.best.words}</strong>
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
        {live && r.challenger && (
          <div className="text-xs">
            <span style={{ color: colorOf(r.challenger.teamId) }}>{nameOf(r.challenger.teamId)}</span>{' '}
            {r.challenger.behind ? `are ${r.challenger.behind} behind` : `are on ${r.challenger.words}`}
            {r.challenger.by ? ` (${r.challenger.by})` : ''}.
          </div>
        )}
        {yours && <div className="text-xs text-text-muted">{yours}</div>}
        {r.tileId != null && r.tileLabel && (
          <button
            type="button"
            onClick={() => openBoardTile(r.tileId!)}
            className="mt-1 min-h-11 self-start rounded-lg border border-card-border px-3 text-sm font-semibold text-foreground hover:border-gold/60"
          >
            Challenge details and proof
          </button>
        )}
      </div>
      {view.rotation && r.pool && r.pool.length > 0 && <PoolList r={r} view={view} nameOf={nameOf} />}
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-text-muted">Worth</span>
        <strong>{perHour(r.worth)}</strong>
      </div>
      {area && view.rules.areaBonus > 0 && (
        <p className="-mt-2 text-xs text-text-muted">Part of {area.name}: hold {listWords(area.regions.map(regionName))} for +{view.rules.areaBonus} more an hour.</p>
      )}
      {live && r.attackers.length > 0 && view.rules.attack !== 'any' && (
        <p className="-mt-1 text-xs text-text-muted">Can be taken by {joinNames(r.attackers.filter((t) => t !== r.holderTeamId).map(nameOf)) || 'nobody else right now'}.</p>
      )}

      {primary && (
        <button
          type="button"
          disabled={busy || !primary.onClick}
          onClick={primary.onClick}
          className={`min-h-11 rounded-lg border px-4 text-sm font-bold transition-colors ${
            primary.tone === 'gold'
              ? 'border-gold bg-gold text-brown-dark hover:bg-gold-light disabled:opacity-60'
              : primary.tone === 'progress'
                ? 'border-dashed border-gold bg-gold/10 text-gold-light'
                : 'border-card-border bg-transparent text-text-muted'
          }`}
        >
          {primary.label}
        </button>
      )}
      {/* Secondary team actions: back it, clear the focus */}
      {my != null && live && canAct && !held && r.canAttack && (
        <div className="flex flex-wrap gap-2">
          {v.decider && !isFocus && (
            <SmallButton onClick={() => act({ action: 'suggest-focus', teamId: my, region: r.key })} disabled={busy}>
              {backed?.mine ? 'Unback' : 'Back as next target'}
              {backed ? ` (${backed.backers})` : ''}
            </SmallButton>
          )}
          {!v.decider && backed?.mine && (
            <SmallButton onClick={() => act({ action: 'suggest-focus', teamId: my, region: r.key })} disabled={busy}>
              Unback
            </SmallButton>
          )}
          {v.decider && isFocus && (
            <SmallButton onClick={() => act({ action: 'set-focus', teamId: my, region: null }, 'Focus cleared.')} disabled={busy}>
              Clear focus
            </SmallButton>
          )}
        </div>
      )}
      {my != null && setup && view.rules.homes === 'captains' && canAct && !takenHome && (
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
          {setup && <p className="text-[11px] text-text-muted">Pick a team, then assign this region as its home. Works whichever way homes are given out.</p>}
        </div>
      )}
    </aside>
  );
}

/** Rotating regions: the region's pool in the order it plays, today's tile and tomorrow's marked. */
function PoolList({ r, view, nameOf }: { r: TerritoryRegionView; view: TerritoryView; nameOf: (id: number | null) => string }) {
  const rot = view.rotation!;
  const pool = r.pool ?? [];
  const cur = r.poolIndex ?? 0;
  const SHOW = 7;
  const nextIdx = pool.length > 1 && r.tomorrow ? pool.findIndex((p, i) => i !== cur && p.tileId === r.tomorrow!.tileId) : -1;
  const next = r.tomorrow?.label ? tileShort(r.tomorrow.label, r.key) : null;
  const changes = !!r.tomorrow && r.tomorrow.tileId !== r.tileId;
  const holder = r.hidden ? null : r.holderTeamId;
  const rule = !changes
    ? 'Tomorrow it stays on the same tile.'
    : rot.onRotate === 'open'
      ? `${r.name} opens up at the switch. The best result on ${next ?? 'the new tile'} takes it.`
      : holder != null
        ? `At the switch ${nameOf(holder)} keep ${r.name} until a team beats their result on ${next ?? 'the new tile'}.`
        : `Still open. The first result on ${next ?? 'the new tile'} takes it.`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-xs text-text-muted">The pool, in order</div>
      <ol className="flex flex-col gap-1.5">
        {pool.slice(0, SHOW).map((p, i) => {
          const isCur = i === cur;
          const isNext = i === nextIdx;
          return (
            <li key={p.tileId} className={`flex items-center gap-2 rounded-lg border px-2 py-1.5 ${isCur ? 'border-gold bg-[#2a2117]' : 'border-[#332a22] bg-[#141010]'}`}>
              {p.icon ? (
                // eslint-disable-next-line @next/next/no-img-element -- a small sprite from our image cache
                <img src={p.icon} alt="" width={22} height={22} className="h-[22px] w-[22px] shrink-0 object-contain [image-rendering:pixelated]" />
              ) : (
                <span className="h-[22px] w-[22px] shrink-0" aria-hidden />
              )}
              <span className={`min-w-0 flex-1 text-[13px] ${isCur ? 'font-extrabold' : 'font-medium'}`}>{tileShort(p.label, r.key) ?? 'Shown when the board is revealed'}</span>
              {(isCur || isNext) && <span className={`text-[11px] font-bold ${isCur ? 'text-gold-light' : 'text-[#d8cbb3]'}`}>{isCur ? 'Today' : 'Tomorrow'}</span>}
            </li>
          );
        })}
        {pool.length > SHOW && <li className="px-2 text-xs text-text-muted">and {pool.length - SHOW} more</li>}
      </ol>
      <p className="text-xs leading-relaxed text-text-muted">{rule}</p>
    </div>
  );
}
