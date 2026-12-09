'use client';

// The shortcuts and skulls board (rules.snakes, lib/gameModes/snakes): the road of tiles winding
// across the board, the jump squares (diamonds: not tiles, they only move you), each team's flag,
// the viewer's tile with Roll and Swap, the teams, the rules in players' words, and the feed.
//
// Everything comes from GET /api/events/:id/snakes, which already left out what this viewer may not
// see (rival teams behind the standings curtain). A new move plays out on the road: the flag walks
// the roll, rides or teleports up a shortcut, or is knocked back down the road by a skull.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import ThingIcon from '@/components/ThingIcon';
import { clanFetch } from '@/lib/clanFetch';
import { openBoardTile } from '@/hooks/useUrlTile';
import { RING_ART, snakesRuleLines } from '@/lib/gameModes/snakes';
import { jumpArc, roadLayout, slotsPerRow } from '@/lib/gameModes/snakesLayout';
import type { SnakesView } from '@/lib/gameModes/snakesDb';

const POLL_MS = 20_000;
const GREEN = '#7be08a';
const RED = '#ff6a52';
const GOLD = '#ffd35c';
const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

type Pt = [number, number];
interface Playing {
  teamId: number;
  frames: Pt[];
  at: number;
  tone: 'walk' | 'up' | 'down';
  float: { text: string; color: string; pt: Pt } | null;
  arc: string | null;
}

function SectionTitle({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div className="flex items-center gap-2">
        <div className="w-1 h-5 bg-gold rounded" />
        <h3 className="font-semibold text-foreground">{children}</h3>
      </div>
      {aside && <span className="text-xs text-text-muted">{aside}</span>}
    </div>
  );
}

function Die({ value, rolling }: { value: number | null; rolling: boolean }) {
  const on = value ? PIPS[value] ?? [] : [];
  return (
    <div
      aria-label={value ? `The die shows ${value}` : 'The die'}
      className={`grid h-14 w-14 shrink-0 grid-cols-3 grid-rows-3 gap-1 rounded-xl border-2 border-[#5fb6e8]/60 bg-[#10202a] p-2 shadow-[0_0_18px_rgba(95,182,232,.25)] ${rolling ? 'snk-roll' : ''}`}
    >
      {Array.from({ length: 9 }, (_, k) => (
        <span key={k} className="rounded-full" style={{ background: on.includes(k) ? '#7ef0ff' : 'transparent', boxShadow: on.includes(k) ? '0 0 6px #3fd8ff' : 'none' }} />
      ))}
    </div>
  );
}

function when(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function SnakesBoard({ eventId }: { eventId: number }) {
  const [view, setView] = useState<SnakesView | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [width, setWidth] = useState(1000);
  const [hover, setHover] = useState<number | null>(null);
  const [playing, setPlaying] = useState<Playing[]>([]);
  const [jolt, setJolt] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const seen = useRef<Map<number, string>>(new Map());
  const firstLoad = useRef(true);

  const load = useCallback(async () => {
    try {
      const r = await clanFetch(`/api/events/${eventId}/snakes`, { cache: 'no-store' });
      if (!r.ok) {
        setFailed(true);
        return;
      }
      setView((await r.json()) as SnakesView);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [eventId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the board's own state, fetched on mount
    void load();
  }, [load]);

  // Poll while the road is open; pause while the tab is hidden and catch up when it comes back.
  const running = view != null && !view.ended;
  useEffect(() => {
    if (!running) return;
    let id: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (id == null) id = setInterval(() => void load(), POLL_MS);
    };
    const stop = () => {
      if (id != null) clearInterval(id);
      id = null;
    };
    const onVis = () => {
      if (document.hidden) stop();
      else {
        void load();
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [running, load]);

  // The road re-flows to the board's width: fewer steps a row on a phone.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width || 1000));
    ro.observe(el);
    return () => ro.disconnect();
  }, [view != null]); // eslint-disable-line react-hooks/exhaustive-deps

  const layout = useMemo(() => roadLayout(view?.steps ?? 20, slotsPerRow(width)), [view?.steps, width]);
  const u = width / layout.w;
  const at = useCallback((slot: number): Pt => layout.pts[Math.max(0, Math.min(layout.pts.length - 1, slot))], [layout]);

  // A new move plays out: walk the roll, then the shortcut or the skull.
  useEffect(() => {
    if (!view) return;
    const fresh: Playing[] = [];
    for (const t of view.teams) {
      if (!t.last) continue;
      const before = seen.current.get(t.id);
      seen.current.set(t.id, t.last.at);
      if (before === t.last.at) continue;
      // On first load only a move from the last two minutes plays; older ones just stand.
      if (firstLoad.current && view.nowMs - Date.parse(t.last.at) > 120_000) continue;
      const from = t.last.from ?? t.step;
      const landed = t.last.landed ?? t.step;
      const frames: Pt[] = [];
      const dir = landed >= from ? 1 : -1;
      for (let s = from; s !== landed; s += dir) frames.push(at(s + dir));
      let tone: Playing['tone'] = 'walk';
      let arc: string | null = null;
      let float: Playing['float'] = null;
      const end = t.place != null ? view.steps + 1 : t.step;
      if (t.last.jumpFrom != null && end !== landed) {
        if (end > landed) {
          tone = 'up';
          const a = jumpArc(at(landed), at(end), true);
          arc = a.d;
          frames.push(...a.points.slice(1));
          float = { text: `+${end - landed}`, color: GREEN, pt: at(end) };
        } else {
          tone = 'down';
          for (let s = landed - 1; s >= end; s--) frames.push(at(s));
          float = { text: `-${landed - end}`, color: RED, pt: at(end) };
        }
      } else if (t.last.roll != null) {
        float = { text: t.place != null ? 'Finish!' : `+${t.last.roll}`, color: t.place != null ? GOLD : '#f2e6cf', pt: at(end) };
      }
      if (frames.length) fresh.push({ teamId: t.id, frames, at: 0, tone, float, arc });
    }
    firstLoad.current = false;
    if (!fresh.length) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start the animation for the moves just fetched
    setPlaying((p) => [...p.filter((x) => !fresh.some((f) => f.teamId === x.teamId)), ...fresh]);
    if (fresh.some((f) => f.tone === 'down')) {
      setJolt(true);
      setTimeout(() => setJolt(false), 500);
    }
  }, [view, at]);

  // Step the animations along.
  useEffect(() => {
    if (!playing.length) return;
    const id = setTimeout(() => {
      setPlaying((p) => p.map((x) => ({ ...x, at: x.at + 1 })).filter((x) => x.at < x.frames.length + 6));
    }, 170);
    return () => clearTimeout(id);
  }, [playing]);

  async function act(action: string, teamId: number, extra: Record<string, unknown> = {}) {
    setBusy(action + teamId);
    setNote(null);
    try {
      const r = await clanFetch(`/api/events/${eventId}/snakes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, teamId, ...extra }),
      });
      const d = await r.json().catch(() => ({}));
      setNote(r.ok ? (d.message ? { ok: true, text: d.message } : null) : { ok: false, text: d.error || 'That did not work. Try again.' });
      await load();
    } finally {
      setBusy(null);
    }
  }

  if (!view) {
    return failed ? null : <section className="mb-6 rounded-xl border border-card-border bg-card-bg p-5 text-sm text-text-muted">Loading the road…</section>;
  }

  const v = view;
  const me = v.viewer;
  const myTeam = me ? v.teams.find((t) => t.id === me.teamId) ?? null : null;
  const reachFrom = me && !me.finished && v.started && !v.ended ? me.step : null;
  const inReach = (s: number) => reachFrom != null && s > reachFrom && s <= reachFrom + 6;
  const myTile = me && me.step > 0 && !me.finished ? v.road[me.step - 1] ?? null : null;
  const rolling = busy === `roll${me?.teamId}`;
  const lastRoll = myTeam?.last?.roll ?? v.teams.find((t) => t.last?.roll != null)?.last?.roll ?? null;
  const ordered = [...v.teams].sort((a, b) => (a.place ?? Infinity) - (b.place ?? Infinity) || b.step - a.step);
  const animating = new Set(playing.filter((p) => p.at < p.frames.length).map((p) => p.teamId));
  const liveArcs = playing.filter((p) => p.arc && p.at < p.frames.length + 4);
  const floats = playing.filter((p) => p.float && p.at >= p.frames.length && p.at < p.frames.length + 6);

  // Pins: where each team's flag stands now (mid-move while a move plays), fanned out when they share a step.
  const share = new Map<number, number>();
  const pins = v.teams.map((t) => {
    const slot = t.place != null ? v.steps + 1 : t.step;
    const n = share.get(slot) ?? 0;
    share.set(slot, n + 1);
    const p = playing.find((x) => x.teamId === t.id && x.at < x.frames.length);
    const pt = p ? p.frames[Math.min(p.at, p.frames.length - 1)] : at(slot);
    return { t, pt, fan: n, tone: p?.tone ?? null };
  });

  // Routes: a jump in reach of your next roll, one you point at, or the one a move is using.
  const routes = v.road
    .filter((s) => s.jump && s.jump.state !== 'gone' && (inReach(s.step) || hover === s.step))
    .map((s) => ({ step: s.step, up: s.jump!.up, d: jumpArc(at(s.step), at(s.jump!.to), s.jump!.up).d, dim: s.jump!.state === 'closed' }));

  const status = !v.started
    ? v.startMs ? `The road opens ${when(v.startMs)}. Every team starts before step 1.` : 'The road opens when the event starts.'
    : v.ended
      ? `${ordered[0]?.name ?? 'The winner'} ${ordered[0]?.place === 1 ? 'crossed the finish first' : 'got furthest'}.`
      : `${v.steps} steps. First team over the line wins.`;

  let myLine: string | null = null;
  if (me && v.started && !v.ended) {
    if (me.finished) myLine = 'Your team is over the line.';
    else if (me.step === 0) myLine = v.rules.roll === 'auto' ? 'Your first roll is on its way.' : 'Roll to step onto the road.';
    else if (me.tileDone) myLine = v.rules.roll === 'auto' ? 'Tile done. The die is rolling for you.' : me.decider ? 'Tile done. Roll!' : 'Tile done. Your captain rolls.';
    else myLine = 'Finish this tile and the die rolls you on.';
  }

  // Road positions in units (s); sizes grow with the spacing, so a phone's fewer, wider-spaced steps get bigger stones (z).
  const s = (n: number) => n * u;
  const k = layout.k;
  const z = (n: number) => n * u * k;

  return (
    <section className="mb-6 space-y-4" aria-labelledby="snakes-title">
      <style>{`
        @keyframes snk-pulse{0%,100%{box-shadow:0 0 0 2px #ffd35c,0 0 10px 2px rgba(255,211,92,.35)}50%{box-shadow:0 0 0 2px #ffd35c,0 0 22px 6px rgba(255,211,92,.6)}}
        .snk-mine{animation:snk-pulse 1.6s ease-in-out infinite}
        @keyframes snk-halo{0%,100%{opacity:.5;transform:rotate(45deg) scale(1)}50%{opacity:.95;transform:rotate(45deg) scale(1.1)}}
        .snk-halo{animation:snk-halo 1.8s ease-in-out infinite}
        @keyframes snk-march{to{stroke-dashoffset:-32}}
        .snk-march{animation:snk-march .8s linear infinite}
        @keyframes snk-jolt{0%,100%{transform:translate(0,0)}20%{transform:translate(-5px,2px)}40%{transform:translate(5px,-2px)}60%{transform:translate(-3px,1px)}80%{transform:translate(3px,0)}}
        .snk-jolt{animation:snk-jolt .45s ease-in-out}
        @keyframes snk-float{0%{transform:translate(-50%,0);opacity:0}15%{opacity:1}100%{transform:translate(-50%,-46px);opacity:0}}
        .snk-float{animation:snk-float 1.1s ease-out forwards}
        @keyframes snk-roll{0%{transform:rotate(0)}25%{transform:rotate(90deg) scale(.9)}50%{transform:rotate(180deg)}75%{transform:rotate(270deg) scale(.9)}100%{transform:rotate(360deg)}}
        .snk-roll{animation:snk-roll .5s linear infinite}
        @media (prefers-reduced-motion: reduce){.snk-mine,.snk-halo,.snk-march,.snk-jolt,.snk-float,.snk-roll{animation:none}}
      `}</style>

      <div className="rounded-xl border border-card-border bg-card-bg p-4 sm:p-5">
        <SectionTitle aside={status}>
          <span id="snakes-title">The road</span>
        </SectionTitle>

        {me && v.started && !v.ended && (
          <div className="mt-4 flex flex-wrap items-center gap-4 rounded-xl border border-gold/30 bg-brown-dark/60 p-3 sm:p-4">
            <Die value={lastRoll} rolling={rolling} />
            <div className="min-w-0 flex-[1_1_16rem]">
              <div className="text-xs uppercase tracking-wide text-text-muted">{myTeam?.name ?? 'Your team'}{me.step > 0 && !me.finished ? `, step ${me.step} of ${v.steps}` : ''}</div>
              {myTile ? (
                <button type="button" onClick={() => openBoardTile(myTile.tileId)} className="mt-1 flex min-h-11 items-center gap-2 text-left font-semibold text-foreground hover:text-gold">
                  <ThingIcon src={myTile.icon} alt="" size={28} />
                  <span className="truncate">{myTile.label}</span>
                </button>
              ) : null}
              <p className="text-sm text-text-muted">{myLine}</p>
              {me.autoRollAtMs != null && me.tileDone && <p className="text-xs text-text-muted">It rolls by itself at {when(me.autoRollAtMs)}.</p>}
              {me.swapAtMs != null && !me.canSwap && <p className="text-xs text-text-muted">Stuck? The tile can be swapped from {when(me.swapAtMs)}.</p>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {me.rings > 0 && (
                <span className="flex items-center gap-1.5 rounded-lg border border-gold/40 px-2.5 py-1.5 text-xs text-gold" title="Each Ring of life saves your team from one skull">
                  <ThingIcon src={RING_ART} alt="" size={18} /> {me.rings} Ring{me.rings === 1 ? '' : 's'} of life
                </span>
              )}
              {me.canRoll && v.rules.roll === 'captain' && (
                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => void act('roll', me.teamId)}
                  className="min-h-11 rounded-lg bg-gold px-5 text-sm font-bold text-[#141010] hover:brightness-110 disabled:opacity-60"
                >
                  {rolling ? 'Rolling…' : 'Roll'}
                </button>
              )}
              {me.canSwap && (
                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => void act('swap', me.teamId)}
                  className="min-h-11 rounded-lg border border-card-border px-4 text-sm text-foreground hover:border-gold/50 disabled:opacity-60"
                >
                  Swap this tile
                </button>
              )}
            </div>
            {note && <p className={`w-full text-xs ${note.ok ? 'text-accent-green-light' : 'text-red-400'}`}>{note.text}</p>}
          </div>
        )}

        <div
          ref={boxRef}
          className={`relative mt-4 w-full overflow-hidden rounded-xl border border-[#332a22] bg-[#120e0c] ${jolt ? 'snk-jolt' : ''}`}
          style={{ height: layout.h * u }}
        >
          {/* Each shortcut and skull brings its place with it, faintly, behind its stretch of road. */}
          {v.road.filter((x) => x.jump).map((x) => {
            const [px, py] = at(x.step);
            const gone = x.jump!.state === 'gone';
            return (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={`scene${x.step}`}
                src={x.jump!.scene}
                alt=""
                aria-hidden
                loading="lazy"
                className="pointer-events-none absolute object-cover"
                style={{
                  left: s(px) - z(150), top: s(py) - z(95), width: z(300), height: z(190),
                  opacity: gone ? 0.12 : 0.32, filter: gone ? 'grayscale(1)' : 'none',
                  maskImage: 'radial-gradient(ellipse at center,#000 30%,transparent 70%)', WebkitMaskImage: 'radial-gradient(ellipse at center,#000 30%,transparent 70%)',
                }}
              />
            );
          })}

          <svg className="absolute inset-0" width="100%" height="100%" viewBox={`0 0 ${layout.w} ${layout.h}`} aria-hidden>
            <defs>
              <marker id="snkG" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill={GREEN} /></marker>
              <marker id="snkR" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill={RED} /></marker>
            </defs>
            <path d={layout.d} stroke="#0c0909" strokeWidth={34} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={0.55} />
            <path d={layout.d} stroke="#6a5130" strokeWidth={26} strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d={layout.d} stroke="#7d6139" strokeWidth={15} strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d={layout.d} stroke="#94764a" strokeWidth={2} strokeDasharray="3 9" strokeLinecap="round" fill="none" />
            {routes.map((r) => (
              <g key={`route${r.step}`} opacity={r.dim ? 0.4 : 1}>
                <path d={r.d} stroke="#0c0909" strokeWidth={8} strokeLinecap="round" fill="none" opacity={0.75} />
                <path className="snk-march" d={r.d} stroke={r.up ? GREEN : RED} strokeWidth={4} strokeDasharray="10 6" strokeLinecap="round" fill="none" markerEnd={`url(#${r.up ? 'snkG' : 'snkR'})`} />
              </g>
            ))}
            {liveArcs.map((p) => (
              <path key={`arc${p.teamId}`} d={p.arc!} stroke={GREEN} strokeWidth={6} strokeLinecap="round" fill="none" opacity={0.85} />
            ))}
          </svg>

          {/* The start and the finish. */}
          {(() => {
            const [sx, sy] = at(0);
            const [fx, fy] = at(v.steps + 1);
            return (
              <>
                <div className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#8f8170] bg-[#1d1814] text-center font-bold text-[#d8cbb4]" style={{ left: s(sx), top: s(sy), width: z(54), height: z(54), fontSize: Math.max(9, z(13)), lineHeight: `${z(50)}px` }}>Start</div>
                <div className="pointer-events-none absolute" style={{ left: s(fx), top: s(fy) - z(64) }}>
                  <div style={{ width: 3, height: z(56), background: 'linear-gradient(#f2e6cf,#8f8170)' }} />
                  <div className="absolute left-[3px] top-0" style={{ width: z(40), height: z(26), background: 'repeating-conic-gradient(#141010 0 25%,#f2e6cf 0 50%) 0 0/' + z(13.4) + 'px ' + z(13) + 'px' }} />
                  <div className="absolute font-bold" style={{ left: -z(14), top: -z(22), color: GOLD, fontSize: Math.max(10, z(15)), textShadow: '0 2px 4px #000' }}>Finish</div>
                </div>
              </>
            );
          })()}

          {/* The steps: round stones are tiles; diamonds are shortcuts and skulls, which only move you. */}
          {v.road.map((x) => {
            const [px, py] = at(x.step);
            const mine = me?.step === x.step && !me.finished;
            const reach = inReach(x.step);
            const j = x.jump;
            if (j && j.state !== 'gone') {
              const edge = j.up ? GREEN : RED;
              const closed = j.state === 'closed';
              const title = closed
                ? `Step ${x.step}: ${j.short}. It no longer works for your team, so it is just a step: ${x.label}.`
                : j.up
                  ? `Step ${x.step} is not a tile. Roll onto it and ${j.name} jumps you up to ${j.to}.`
                  : `Step ${x.step} is not a tile. Roll onto it and ${j.name} knocks you back to ${j.to}.`;
              return (
                <button
                  key={x.step}
                  type="button"
                  title={title}
                  aria-label={title}
                  onMouseEnter={() => setHover(x.step)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(x.step)}
                  onBlur={() => setHover(null)}
                  onClick={() => (mine || closed ? openBoardTile(x.tileId) : setHover(hover === x.step ? null : x.step))}
                  className="absolute -translate-x-1/2 -translate-y-1/2"
                  style={{ left: s(px), top: s(py), width: z(50), height: z(50), opacity: closed ? 0.55 : 1, zIndex: 2 }}
                >
                  {!closed && <span className="snk-halo pointer-events-none absolute -inset-1 rounded-lg" style={{ boxShadow: `0 0 ${z(reach ? 22 : 12)}px ${z(reach ? 6 : 3)}px ${j.up ? 'rgba(123,224,138,.55)' : 'rgba(255,80,60,.55)'}` }} />}
                  <span
                    className={`absolute inset-0 rounded-lg ${mine ? 'snk-mine' : ''}`}
                    style={{ transform: 'rotate(45deg)', border: `${Math.max(2, z(3))}px solid ${closed ? '#8f8170' : edge}`, background: j.up ? 'radial-gradient(circle at 50% 40%,#2f6a3a,#12301a)' : 'radial-gradient(circle at 50% 40%,#6a2418,#2a0d08)' }}
                  />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={j.art} alt="" className="pointer-events-none absolute inset-[8%] h-[84%] w-[84%] object-contain drop-shadow-[0_2px_2px_#000]" style={{ imageRendering: j.pixel ? 'pixelated' : 'auto', filter: closed ? 'grayscale(1)' : 'none' }} />
                  <span
                    className="absolute flex items-center justify-center rounded-full font-black text-[#141010]"
                    style={{ right: -z(10), top: -z(10), width: z(20), height: z(20), background: closed ? '#8f8170' : edge, fontSize: Math.max(9, z(13)), border: '2px solid #141010' }}
                  >
                    {j.up ? '↑' : '↓'}
                  </span>
                  <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md border bg-[#141010] px-1 font-extrabold" style={{ top: z(44), borderColor: closed ? '#8f8170' : edge, color: closed ? '#8f8170' : edge, fontSize: Math.max(8, z(10)), lineHeight: 1.3 }}>
                    {x.step}{closed ? '' : `, ${j.up ? `up to ${j.to}` : `back to ${j.to}`}`}
                  </span>
                </button>
              );
            }
            return (
              <button
                key={x.step}
                type="button"
                title={`Step ${x.step}: ${x.label}${j ? ` (${j.short} was here, used up by ${j.usedBy ?? 'a team'})` : ''}${x.ring ? '. Finish it for a Ring of life.' : ''}`}
                onClick={() => openBoardTile(x.tileId)}
                className="absolute -translate-x-1/2 -translate-y-1/2"
                style={{ left: s(px), top: s(py), width: z(44), height: z(44), zIndex: 1 }}
              >
                <span
                  className={`absolute inset-0 flex items-center justify-center rounded-full ${mine ? 'snk-mine' : ''}`}
                  style={{
                    background: mine ? '#4a3a1c' : reach ? '#3a2f22' : '#211a15',
                    border: `${Math.max(1.5, z(2))}px solid ${mine ? GOLD : reach ? '#d8cbb4' : '#5a4526'}`,
                    boxShadow: reach ? '0 0 10px rgba(255,230,180,.35)' : '0 2px 4px rgba(0,0,0,.6)',
                    opacity: me && x.step < me.step && !mine ? 0.6 : 1,
                  }}
                >
                  <ThingIcon src={x.icon} alt="" size={Math.max(12, Math.round(z(30)))} />
                </span>
                <span className="absolute left-1/2 -translate-x-1/2 rounded-md px-1 font-extrabold tabular-nums" style={{ top: z(34), background: mine ? GOLD : '#141010', color: mine ? '#141010' : '#d8cbb4', fontSize: Math.max(8, z(10)), lineHeight: 1.3 }}>
                  {x.step}
                </span>
                {x.ring && (
                  <span className="absolute" style={{ left: -z(8), top: -z(8) }} title="Finish this tile for a Ring of life">
                    <ThingIcon src={RING_ART} alt="Ring of life" size={Math.max(10, Math.round(z(18)))} />
                  </span>
                )}
                {j && <span className="absolute rounded-full bg-[#141010] px-1 text-[#8f8170]" style={{ right: -z(14), top: -z(10), fontSize: Math.max(7, z(9)) }}>{j.up ? 'Closed' : 'Gone'}</span>}
              </button>
            );
          })}

          {/* The flags. */}
          {pins.map(({ t, pt, fan, tone }) => (
            <div
              key={`pin${t.id}`}
              title={`${t.name}${t.place != null ? `, finished ${t.place === 1 ? 'first' : `#${t.place}`}` : t.step === 0 ? ', at the start' : `, step ${t.step}`}`}
              className="pointer-events-none absolute"
              style={{
                left: s(pt[0]) + z([-6, 10, -18, 22, -28, 32][fan % 6]),
                top: s(pt[1]) - z(46 - fan * 3),
                zIndex: t.mine ? 6 : 5,
                transition: 'left .16s linear, top .16s linear',
                filter: tone === 'down' && animating.has(t.id) ? 'drop-shadow(0 0 6px #ff4a2a)' : tone === 'up' && animating.has(t.id) ? 'drop-shadow(0 0 6px #7be08a)' : 'none',
              }}
            >
              <div style={{ width: 2, height: z(t.mine ? 36 : 30), background: '#e8dcc4' }} />
              <div
                className="absolute left-[2px] top-0 flex items-center justify-center font-black text-white"
                style={{ width: z(t.mine ? 26 : 22), height: z(t.mine ? 18 : 15), background: t.color ?? '#8f8170', clipPath: 'polygon(0 0,100% 0,82% 50%,100% 100%,0 100%)', fontSize: Math.max(7, z(t.mine ? 10 : 9)), textShadow: '0 1px 1px #000' }}
              >
                {t.name.slice(0, 1).toUpperCase()}
              </div>
            </div>
          ))}

          {floats.map((p) => (
            <div key={`float${p.teamId}`} className="snk-float pointer-events-none absolute font-black" style={{ left: s(p.float!.pt[0]), top: s(p.float!.pt[1]) - z(30), color: p.float!.color, fontSize: Math.max(14, z(24)), textShadow: '0 2px 4px #000', zIndex: 7 }}>
              {p.float!.text}
            </div>
          ))}
        </div>

        <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-muted">
          <span className="inline-block h-2.5 w-2.5 rotate-45 rounded-[2px] border-2 border-[#d8cbb4]" aria-hidden />
          Diamonds are not tiles, they only move you:
          <span style={{ color: GREEN }} className="font-bold">shortcuts</span> jump you ahead,
          <span style={{ color: RED }} className="font-bold">skulls</span> knock you back. Arrows show the ones your next roll can reach; point at any other to see where it goes.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-card-border bg-card-bg p-4 sm:p-5">
          <SectionTitle aside={v.hiddenTeams > 0 ? `${v.hiddenTeams} team${v.hiddenTeams === 1 ? '' : 's'} hidden until the standings open` : undefined}>Teams</SectionTitle>
          <ol className="mt-3 space-y-2">
            {ordered.map((t) => (
              <li key={t.id} className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${t.mine ? 'border-gold/50 bg-gold/5' : 'border-card-border'}`}>
                <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: t.color ?? '#8f8170' }} aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{t.name}</span>
                {t.rings > 0 && <span className="flex items-center gap-1 text-xs text-gold" title="Rings of life"><ThingIcon src={RING_ART} alt="" size={14} />{t.rings}</span>}
                <span className="text-sm tabular-nums text-text-muted">{t.place != null ? (t.place === 1 ? 'Finished first' : `Finished #${t.place}`) : t.step === 0 ? 'Start' : `Step ${t.step}`}</span>
                {v.staff && v.started && (
                  <span className="flex gap-1">
                    <button type="button" disabled={busy != null || t.step <= 0} onClick={() => void act('place', t.id, { step: t.step - 1 })} className="min-h-11 min-w-11 rounded-md border border-card-border text-xs hover:border-gold/50 disabled:opacity-40" aria-label={`Move ${t.name} back one step`}>−1</button>
                    <button type="button" disabled={busy != null || t.step >= v.steps} onClick={() => void act('place', t.id, { step: t.step + 1 })} className="min-h-11 min-w-11 rounded-md border border-card-border text-xs hover:border-gold/50 disabled:opacity-40" aria-label={`Move ${t.name} on one step`}>+1</button>
                  </span>
                )}
              </li>
            ))}
          </ol>
          {v.staff && v.started && <p className="mt-2 text-xs text-text-muted">Staff: move a team by hand to fix a mistake. No shortcut or skull fires on a hand move, and it is logged.</p>}
          <div className="mt-4">
            <SectionTitle>How it plays</SectionTitle>
            <ul className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-text-muted">
              {snakesRuleLines(v.rules).map((l) => <li key={l.key}>{l.text}</li>)}
            </ul>
          </div>
        </div>
        <div className="rounded-xl border border-card-border bg-card-bg p-4 sm:p-5">
          <SectionTitle>On the road</SectionTitle>
          {v.feed.length === 0 ? (
            <p className="mt-3 text-sm text-text-muted">Nothing yet. Rolls, shortcuts and skulls show up here.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {v.feed.slice(0, 15).map((f) => (
                <li key={f.id} className="flex gap-3 text-sm">
                  <span
                    className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                    style={{ background: f.kind === 'shortcut' ? GREEN : f.kind === 'knocked' ? RED : f.kind === 'saved' || f.kind === 'ring' || f.kind === 'finish' ? GOLD : '#8f8170' }}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">{f.text}</span>
                  <span className="shrink-0 text-xs text-text-muted">{new Date(f.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
