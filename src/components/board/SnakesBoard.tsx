'use client';

// The shortcuts and skulls board (rules.snakes, lib/gameModes/snakes): the teams up top, the road
// winding across open ground, the jump squares (diamonds: not tiles, they only move you) each with
// its sign standing beside the road, each team's flag, then the viewer's turn, their step's tile and
// the feed.
//
// Everything comes from GET /api/events/:id/snakes, which already left out what this viewer may not
// see (rival teams behind the standings curtain). A new move plays out on the road: the flag walks
// the roll, then a teleport opens at both ends, a glider or runner carries it up, or the mob lands on
// it and its ghost is dragged back down the road.

import { useTileNavBoard } from '@/hooks/useTileNav';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import CrowdList from '@/components/eventFrame/CrowdList';
import FeedList from '@/components/eventFrame/FeedList';
import SectionTitle from '@/components/eventFrame/FrameCardTitle';
import FrameLoading from '@/components/eventFrame/FrameLoading';
import ThingIcon from '@/components/ThingIcon';
import { clanFetch } from '@/lib/clanFetch';
import { usePollWhileVisible } from '@/hooks/usePollWhileVisible';
import { openBoardTile } from '@/hooks/useUrlTile';
import { RING_ART, snakesRuleLines } from '@/lib/gameModes/snakes';
import { jumpArc, roadLayout, signSpots, slotsPerRow, wideLayout, type RoadLayout } from '@/lib/gameModes/snakesLayout';
import type { SnakesJumpView, SnakesView } from '@/lib/gameModes/snakesDb';
import { CROWD_MIN } from '@/lib/standingsWindow';

const POLL_MS = 20_000;
const STEP_MS = 170;
/** With a crowd on the road, flags drawn on one step; the rest are a count. */
const FLAGS_A_STEP = 3;
const GREEN = '#7be08a';
const RED = '#ff6a52';
const GOLD = '#ffd35c';
/** Below this width the road folds into rows (roadLayout); above it, it winds across open ground. */
const WIDE_MIN = 720;
const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

type Pt = [number, number];
/** One beat of a move: where the flag is, and the step it lights up on the way (a jump's run). */
interface Frame {
  pt: Pt;
  phase: 'walk' | 'jump' | 'hit' | 'back';
  lit: number | null;
}
interface Playing {
  teamId: number;
  mine: boolean;
  frames: Frame[];
  at: number;
  tone: 'walk' | 'up' | 'down';
  jump: SnakesJumpView | null;
  landed: number;
  end: number;
  float: { text: string; color: string; pt: Pt } | null;
}

function Die({ value, rolling, off }: { value: number | null; rolling: boolean; off?: boolean }) {
  // No roll yet: the die still reads as a die, its five pips dark until the road opens.
  const lit = !!value && !rolling;
  const on = rolling ? [] : PIPS[value ?? 5] ?? [];
  return (
    <div
      aria-label={off ? 'The die, not rolling yet' : value ? `The die shows ${value}` : 'The die'}
      role="img"
      className={`grid h-20 w-20 shrink-0 grid-cols-3 grid-rows-3 gap-1 rounded-[14px] border-2 border-[#3d3933] p-[11px] ${rolling ? 'snk-roll' : ''}`}
      style={{ background: 'linear-gradient(145deg,#8d8577,#5f584d)', boxShadow: 'inset 0 -5px 0 rgba(0,0,0,.3),0 4px 10px rgba(0,0,0,.5)', opacity: off ? 0.6 : 1, filter: off ? 'saturate(.4)' : 'none' }}
    >
      {Array.from({ length: 9 }, (_, k) => (
        <span
          key={k}
          className="h-[13px] w-[13px] self-center justify-self-center rounded-full"
          style={{ background: on.includes(k) ? (lit ? '#7ef0ff' : '#3d3933') : 'transparent', boxShadow: on.includes(k) ? (lit ? '0 0 8px #3fd8ff' : 'inset 0 2px 2px rgba(0,0,0,.5)') : 'none' }}
        />
      ))}
    </div>
  );
}

function when(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

function ago(iso: string, nowMs: number): string {
  const m = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 60_000));
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

/** The jump art, drawn the way it was made: pixel icons stay crisp, wiki pictures stay smooth. */
function Art({ jump, className, style }: { jump: Pick<SnakesJumpView, 'art' | 'pixel'>; className?: string; style?: React.CSSProperties }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={jump.art} alt="" aria-hidden className={`pointer-events-none object-contain ${className ?? ''}`} style={{ imageRendering: jump.pixel ? 'pixelated' : 'auto', ...style }} />
  );
}

/**
 * `initial` + `preview`: the road alone, read-only and never fetched or polled, from a view the
 * caller already has (the landing's format card, which reads a public board or draws a sample).
 */
export default function SnakesBoard({ eventId, initial, preview = false }: { eventId: number; initial?: SnakesView; preview?: boolean }) {
  const [view, setView] = useState<SnakesView | null>(initial ?? null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [width, setWidth] = useState(preview ? 340 : 1000);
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
    if (preview) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the board's own state, fetched on mount
    void load();
  }, [load, preview]);

  // Poll while the road is open; pause while the tab is hidden and catch up when it comes back.
  const running = !preview && view != null && !view.ended;
  usePollWhileVisible(load, running, POLL_MS);

  // The road re-flows to the board's width: open ground on a wide screen, rows on a phone.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width || 1000));
    ro.observe(el);
    return () => ro.disconnect();
  }, [view != null]); // eslint-disable-line react-hooks/exhaustive-deps

  const wide = width >= WIDE_MIN;
  const steps = view?.steps ?? 20;
  const layout: RoadLayout = useMemo(() => (wide ? wideLayout(steps) : roadLayout(steps, slotsPerRow(width))), [wide, steps, width]);
  const jumpSteps = useMemo(() => (view?.road ?? []).filter((x) => x.jump).map((x) => x.step).join(','), [view?.road]);
  const signs = useMemo(
    () => (wide && 'dense' in layout ? signSpots(layout as ReturnType<typeof wideLayout>, jumpSteps ? jumpSteps.split(',').map(Number) : []) : new Map<number, Pt>()),
    [wide, layout, jumpSteps],
  );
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
      const frames: Frame[] = [];
      const dir = landed >= from ? 1 : -1;
      for (let s = from; s !== landed; s += dir) frames.push({ pt: at(s + dir), phase: 'walk', lit: null });
      let tone: Playing['tone'] = 'walk';
      let float: Playing['float'] = null;
      const end = t.place != null ? view.steps + 1 : t.step;
      const jump = t.last.jumpFrom != null ? view.road[t.last.jumpFrom - 1]?.jump ?? null : null;
      if (t.last.jumpFrom != null && end !== landed) {
        if (end > landed) {
          tone = 'up';
          if (jump?.how === 'tele') {
            // The ring opens at both ends and a light runs up the road; the flag steps out at the far end.
            frames.push({ pt: at(landed), phase: 'jump', lit: null }, { pt: at(landed), phase: 'jump', lit: null });
            for (let s = landed + 1; s <= end; s++) frames.push({ pt: at(landed), phase: 'jump', lit: s });
          } else {
            // Ridden: the glider or the runner carries the flag over the skipped steps.
            const a = jumpArc(at(landed), at(end), true);
            a.points.slice(1).forEach((p, i, all) => frames.push({ pt: p, phase: 'jump', lit: Math.round(landed + ((end - landed) * (i + 1)) / all.length) }));
          }
          float = { text: `+${end - landed}`, color: GREEN, pt: at(end) };
        } else {
          tone = 'down';
          // The mob lands on the flag, then its ghost is dragged back down the road.
          for (let i = 0; i < 6; i++) frames.push({ pt: at(landed), phase: 'hit', lit: null });
          for (let s = landed - 1; s >= end; s--) frames.push({ pt: at(s), phase: 'back', lit: s + 1 });
          float = { text: `-${landed - end}`, color: RED, pt: at(end) };
        }
      } else if (t.last.roll != null) {
        float = { text: t.place != null ? 'Finish!' : `+${t.last.roll}`, color: t.place != null ? GOLD : '#f2e6cf', pt: at(end) };
      }
      if (frames.length) fresh.push({ teamId: t.id, mine: t.mine, frames, at: 0, tone, jump, landed, end, float });
    }
    firstLoad.current = false;
    if (!fresh.length) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start the animation for the moves just fetched
    setPlaying((p) => [...p.filter((x) => !fresh.some((f) => f.teamId === x.teamId)), ...fresh]);
  }, [view, at]);

  // Step the animations along; the board shakes as a mob lands.
  useEffect(() => {
    if (!playing.length) return;
    if (playing.some((p) => p.frames[p.at]?.phase === 'hit' && p.frames[p.at - 1]?.phase !== 'hit')) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the shake is part of the move playing
      setJolt(true);
      setTimeout(() => setJolt(false), 450);
    }
    const id = setTimeout(() => {
      setPlaying((p) => p.map((x) => ({ ...x, at: x.at + 1 })).filter((x) => x.at < x.frames.length + 8));
    }, STEP_MS);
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

  // The tile dialog's Left / Right walk the road step by step, over the tiles (a live shortcut or
  // skull is a jump, not a tile to open).
  const nav = useTileNavBoard(
    view ? view.road.filter((x) => !x.jump || x.jump.state === 'gone' || x.jump.state === 'closed').map((x) => x.tileId) : [],
  );

  if (!view) {
    return failed ? null : <FrameLoading>Loading the road…</FrameLoading>;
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
  // Hundreds on one road (a solo event): the front-runners up top, everyone in a list, and a few flags a step.
  const crowd = v.teams.length > CROWD_MIN;
  const stepOf = (n: number) => v.road[n - 1] ?? null;

  // What a playing move shows right now.
  const live = playing.map((p) => ({ p, f: p.frames[Math.min(p.at, p.frames.length - 1)], done: p.at >= p.frames.length }));
  const lit = new Map<number, 'g' | 'r'>();
  for (const { p, done } of live) {
    if (done) continue;
    for (let i = 0; i <= p.at && i < p.frames.length; i++) {
      const l = p.frames[i].lit;
      if (l != null) lit.set(l, p.tone === 'down' ? 'r' : 'g');
    }
  }
  const using = new Set(live.filter(({ p, f, done }) => !done && p.jump && f.phase !== 'walk').map(({ p }) => p.landed));
  const portals = live.filter(({ p, f, done }) => !done && p.tone === 'up' && p.jump?.how === 'tele' && f.phase === 'jump');
  const riders = live.filter(({ p, f, done }) => !done && p.tone === 'up' && p.jump?.how !== 'tele' && f.phase === 'jump');
  const mobs = live.filter(({ p, f, done }) => !done && p.tone === 'down' && f.phase === 'hit');
  const graves = live.filter(({ p, f, done }) => !done && p.tone === 'down' && f.phase === 'back');
  const dead = live.find(({ p, f, done }) => !done && p.mine && p.tone === 'down' && f.phase === 'hit' && p.at >= 2) ?? null;
  const floats = live.filter(({ p }) => p.float && p.at >= p.frames.length && p.at < p.frames.length + 7);

  // Pins: where each team's flag stands now (mid-move while a move plays), fanned out when they share a step.
  const share = new Map<number, number>();
  const flagged = crowd ? [...ordered].sort((a, b) => Number(b.mine) - Number(a.mine)) : v.teams;
  const pins = flagged.map((t) => {
    const slot = t.place != null ? v.steps + 1 : t.step;
    const n = share.get(slot) ?? 0;
    share.set(slot, n + 1);
    const lp = live.find((x) => x.p.teamId === t.id && !x.done);
    const pt = lp ? lp.f.pt : at(slot);
    const hidden = !!lp && lp.p.jump?.how === 'tele' && lp.f.phase === 'jump';
    const ghost = !!lp && lp.p.tone === 'down' && lp.f.phase === 'back';
    const knocked = !!lp && lp.p.tone === 'down' && lp.f.phase === 'hit' && lp.p.at >= 2;
    return { t, pt, fan: n, hidden, ghost, knocked, fast: !!lp && lp.f.phase !== 'walk', moving: !!lp };
  }).filter((p) => !crowd || p.moving || p.t.mine || p.fan < FLAGS_A_STEP);
  const unflagged = crowd ? [...share].filter(([, n]) => n > FLAGS_A_STEP).map(([slot, n]) => ({ slot, more: n - FLAGS_A_STEP })) : [];

  // Callouts: a jump in reach of your next roll, one you point at, or the one a move is using shows
  // its route and its sign; every other jump is just its diamond and a small pill.
  const callout = (n: number) => {
    const j = v.road[n - 1]?.jump;
    return !!j && (using.has(n) || (j.state !== 'gone' && (inReach(n) || hover === n)));
  };
  const routes = v.road
    .filter((s) => callout(s.step))
    .map((s) => ({ step: s.step, up: s.jump!.up, d: jumpArc(at(s.step), at(s.jump!.to), s.jump!.up).d, dim: s.jump!.state === 'closed', hot: hover === s.step || using.has(s.step) || inReach(s.step) }));

  // Where a live jump drops you, for the landing stone's title.
  const landsHere = new Map<number, SnakesJumpView>();
  for (const x of v.road) if (x.jump && x.jump.state === 'live') landsHere.set(x.jump.to, x.jump);

  const status = !v.started
    ? v.startMs ? `The road opens ${when(v.startMs)}. Every team starts before step 1.` : 'The road opens when the event starts.'
    : v.ended
      ? `${ordered[0]?.name ?? 'The winner'} ${ordered[0]?.place === 1 ? 'crossed the finish first' : 'got furthest'}.`
      : `${v.steps} steps. Finish your step's tile, roll, walk on. Take a shortcut, try not to die.`;

  // The turn card: what the viewer's team does next, in one line and a sentence.
  let headline = v.ended ? 'The road is closed' : v.started ? `${v.steps} steps to the finish` : 'Before the start';
  let subline = status;
  let headTone = '#f0e7d6';
  let kicker = myTeam ? `${myTeam.name}${me && me.step > 0 && !me.finished ? `, step ${me.step}` : ''}` : 'The road';
  // The latest move on the road, for a viewer who is not on a team (staff, spectators).
  const latest = [...v.teams].filter((t) => t.last?.roll != null).sort((a, b) => Date.parse(b.last!.at) - Date.parse(a.last!.at))[0] ?? null;
  if (!v.started) {
    subline = v.startMs ? `Rolls open ${when(v.startMs)}, when the event starts.` : 'Rolls open when the event starts.';
  } else if (!me && !v.ended) {
    kicker = 'Watching the road';
    if (latest?.last) {
      const l = latest.last;
      headline = `${latest.name} rolled a ${l.roll}`;
      const end = latest.place != null ? 'and crossed the finish' : null;
      subline = l.jumpFrom != null && l.landed != null && latest.step !== l.landed
        ? latest.step > l.landed
          ? `Onto ${l.landed}, a shortcut up to ${latest.step}.`
          : `Onto ${l.landed}, knocked back to ${latest.step}.`
        : end ? `Step ${l.from ?? 0} to the finish.` : `Step ${l.from ?? 0} to ${l.landed ?? latest.step}.`;
      subline += ` ${ago(l.at, v.nowMs) === 'now' ? 'Just now.' : `${ago(l.at, v.nowMs)} ago.`}`;
    } else {
      headline = 'No rolls yet';
      subline = 'The first roll shows up here.';
    }
  }
  const latestRoll = me ? lastRoll : latest?.last?.roll ?? null;
  if (me && v.started && !v.ended) {
    const roll = myTeam?.last?.roll;
    if (me.finished) {
      headline = 'Over the line!';
      headTone = GOLD;
      subline = myTeam?.place === 1 ? 'Your team crossed the finish first.' : 'Your team crossed the finish.';
    } else if (me.step === 0) {
      headline = 'At the start';
      subline = v.rules.roll === 'auto' ? 'Your first roll is on its way.' : me.decider ? 'Roll to step onto the road.' : 'Your captain rolls to step onto the road.';
    } else if (me.tileDone) {
      headline = v.rules.roll === 'auto' ? 'Tile done. Rolling…' : me.decider ? 'Tile done. Roll!' : 'Tile done';
      headTone = GOLD;
      subline = v.rules.roll === 'auto' ? 'The die is rolling for you.' : me.decider ? 'A shortcut or a skull may be in reach.' : 'Your captain rolls.';
    } else {
      headline = `Step ${me.step}`;
      subline = `Finish ${myTile?.label ?? 'this tile'} and the die rolls you on.${roll ? ` Last roll: ${roll}.` : ''}`;
    }
  }

  // Road positions in units (s); sizes grow with the spacing, so a phone's fewer, wider-spaced steps get bigger stones (z).
  const s = (n: number) => n * u;
  const k = layout.k;
  const z = (n: number) => n * u * k;
  const stone = wide ? 36 : 44;
  // A jump's diamond, corner to corner: it stays clear of the stones either side of it.
  const pad = wide ? 52 : 60;
  // Number labels stay readable however small the board draws.
  const numSize = Math.max(10, z(10));

  const feedArt = (f: SnakesView['feed'][number]): { art: string; pixel: boolean } | null => {
    if ((f.kind === 'shortcut' || f.kind === 'knocked') && f.step != null) return stepOf(f.step)?.jump ?? null;
    if (f.kind === 'ring' || f.kind === 'saved') return { art: RING_ART, pixel: true };
    return null;
  };
  const feedTint: Record<string, string> = { roll: '#2a221b', shortcut: '#183020', knocked: '#3a1d18', saved: '#3a3014', ring: '#3a3014', finish: '#4a3a10' };

  return (
    <section {...nav} className={preview ? 'space-y-3' : 'mb-6 space-y-3'} aria-labelledby={preview ? undefined : 'snakes-title'} aria-label={preview ? 'Shortcuts and skulls road' : undefined}>
      <style>{`
        @keyframes snk-pulse{0%,100%{box-shadow:0 0 0 2px #ffd35c,0 0 0 0 rgba(224,170,30,0)}50%{box-shadow:0 0 0 2px #ffd35c,0 0 0 8px rgba(224,170,30,.35)}}
        .snk-mine{animation:snk-pulse 1.6s ease-in-out infinite}
        @keyframes snk-halo{0%,100%{opacity:.55;transform:rotate(45deg) scale(1)}50%{opacity:.95;transform:rotate(45deg) scale(1.12)}}
        .snk-halo{animation:snk-halo 1.8s ease-in-out infinite}
        @keyframes snk-march{to{stroke-dashoffset:-28}}
        .snk-march{animation:snk-march 1.1s linear infinite}
        @keyframes snk-jolt{0%,100%{transform:translate(0,0)}20%{transform:translate(-7px,4px)}40%{transform:translate(6px,-5px)}60%{transform:translate(-4px,3px)}80%{transform:translate(3px,-2px)}}
        .snk-jolt{animation:snk-jolt .4s linear}
        @keyframes snk-float{0%{transform:translate(-50%,0) scale(.6);opacity:0}20%{transform:translate(-50%,-14px) scale(1.15);opacity:1}75%{opacity:1}100%{transform:translate(-50%,-46px) scale(1);opacity:0}}
        .snk-float{animation:snk-float 1.3s ease-out forwards}
        @keyframes snk-roll{0%{transform:rotate(0)}25%{transform:rotate(-16deg) scale(1.08)}50%{transform:rotate(12deg)}75%{transform:rotate(-6deg)}100%{transform:rotate(0)}}
        .snk-roll{animation:snk-roll .35s ease-in-out infinite}
        @keyframes snk-ember{0%{transform:translateY(0);opacity:0}20%{opacity:.9}100%{transform:translateY(-70px);opacity:0}}
        .snk-ember{animation:snk-ember 3s ease-in infinite}
        @keyframes snk-portal{0%{transform:scale(0) rotate(-90deg);opacity:0}30%{transform:scale(1.1) rotate(0);opacity:1}100%{transform:scale(1) rotate(40deg);opacity:1}}
        .snk-portal{animation:snk-portal .6s ease-out forwards}
        @keyframes snk-slam{0%{transform:translateY(-70px) scale(.4);opacity:0}35%{transform:translateY(6px) scale(1.12);opacity:1}50%{transform:translateY(0) scale(1)}100%{transform:scale(1.05);opacity:1}}
        .snk-slam{animation:snk-slam .8s ease-out forwards}
        @keyframes snk-flash{0%{opacity:0}15%{opacity:1}100%{opacity:0}}
        .snk-flash{animation:snk-flash 1.2s ease-out forwards}
        @keyframes snk-dead{0%{transform:translate(-50%,-50%) scale(1.5);opacity:0}20%{transform:translate(-50%,-50%) scale(1);opacity:1}100%{transform:translate(-50%,-50%) scale(1);opacity:1}}
        .snk-dead{animation:snk-dead .5s ease-out forwards}
        @keyframes snk-pop{0%{transform:scale(.7);opacity:0}60%{transform:scale(1.06);opacity:1}100%{transform:scale(1)}}
        .snk-pop{animation:snk-pop .4s ease-out}
        @keyframes snk-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
        .snk-bob{animation:snk-bob 2.4s ease-in-out infinite}
        @keyframes snk-wave{0%,100%{transform:skewY(0)}50%{transform:skewY(-6deg)}}
        .snk-wave{animation:snk-wave 1.6s ease-in-out infinite;transform-origin:left center}
        .snk-sign{transition:transform .15s ease,filter .3s ease,opacity .3s ease}
        .snk-sign:hover,.snk-sign:focus-visible{transform:translateY(-3px) scale(1.06)}
        @media (prefers-reduced-motion: reduce){.snk-mine,.snk-halo,.snk-march,.snk-jolt,.snk-roll,.snk-ember,.snk-bob,.snk-wave,.snk-pop{animation:none}.snk-float,.snk-portal,.snk-slam,.snk-flash,.snk-dead{animation-duration:.01s}.snk-sign{transition:none}}
      `}</style>

      {/* The teams, furthest along first. */}
      {!preview && (
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="h-5 w-1 rounded bg-gold" />
            <h3 id="snakes-title" className="text-xs font-semibold uppercase tracking-[0.1em] text-[#b3a48c]">
              Shortcuts and skulls, {v.teams.length + v.hiddenTeams} team{v.teams.length + v.hiddenTeams === 1 ? '' : 's'}
            </h3>
          </div>
          <p className="text-sm text-[#b3a48c]">{status}</p>
        </div>
        {ordered.length > 0 && (
          <ol className="flex flex-wrap gap-2.5">
            {(crowd ? ordered.filter((t, i) => i < 5 || t.mine) : ordered).map((t) => {
              const tile = t.step > 0 && t.place == null ? stepOf(t.step) : null;
              return (
                <li key={t.id} className="min-w-[128px] max-w-[160px] rounded-xl border bg-[#1c1714] px-3 py-2" style={{ borderColor: t.mine ? '#e0aa1e' : '#332a22' }}>
                  <div className="flex items-center gap-1.5 text-xs text-[#b3a48c]">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: t.color ?? '#8f8170' }} aria-hidden />
                    <span className="truncate">{t.name}</span>
                    {t.rings > 0 && <span className="ml-auto flex items-center gap-0.5 text-gold" title="Rings of life"><ThingIcon src={RING_ART} alt="" size={12} />{t.rings}</span>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {tile && <ThingIcon src={tile.icon} alt="" size={22} />}
                    <span className="text-lg font-extrabold tabular-nums">
                      {t.place != null ? (t.place === 1 ? 'Finished first' : `Finished #${t.place}`) : t.step === 0 ? 'Start' : `Step ${t.step}`}
                    </span>
                  </div>
                  {tile && <div className="truncate text-[11px] text-[#8f8170]">{tile.label}</div>}
                </li>
              );
            })}
          </ol>
        )}
      </div>
      )}

      <div
        ref={boxRef}
        inert={preview}
        className={`relative w-full overflow-hidden rounded-[14px] border border-[#332a22] bg-[#120e0c] ${jolt ? 'snk-jolt' : ''} ${preview ? 'pointer-events-none' : ''}`}
        style={{ height: layout.h * u }}
      >
        {/* Each shortcut and skull brings its place with it: mood behind its stretch of road, between its square and its sign. */}
        {v.road.filter((x) => x.jump).map((x) => {
          const [tx, ty] = at(x.step);
          const sign = signs.get(x.step);
          const [cx, cy] = sign ? [(tx + sign[0]) / 2, (ty + sign[1]) / 2] : [tx, ty];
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
                left: s(cx) - z(200), top: s(cy) - z(130), width: z(400), height: z(260),
                opacity: gone ? 0.22 : 0.6, filter: gone ? 'grayscale(.8)' : 'none', transition: 'opacity .6s ease, filter .6s ease',
                maskImage: 'radial-gradient(ellipse at center,#000 35%,transparent 72%)', WebkitMaskImage: 'radial-gradient(ellipse at center,#000 35%,transparent 72%)',
              }}
            />
          );
        })}
        <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at center, rgba(18,14,12,.1) 40%, rgba(18,14,12,.75) 100%)' }} />

        {/* Embers rise over the fight caves while TzTok-Jad or TzKal-Zuk still wait. */}
        {wide && v.road.filter((x) => x.jump && x.jump.state !== 'gone' && (x.jump.kind === 'jad' || x.jump.kind === 'zuk')).flatMap((x) => {
          const g = signs.get(x.step) ?? at(x.step);
          return [[-50, 40], [-20, 60], [10, 30], [40, 55], [60, 20], [-60, -10]].map(([dx, dy], i) => (
            <span
              key={`ember${x.step}-${i}`}
              className="snk-ember pointer-events-none absolute rounded-full"
              style={{ left: s(g[0] + dx), top: s(g[1] + dy), width: 4, height: 4, background: '#ff8a3a', boxShadow: '0 0 6px #ff6a1a', animationDelay: `${(i * 0.45).toFixed(2)}s` }}
            />
          ));
        })}

        <svg className="absolute inset-0" width="100%" height="100%" viewBox={`0 0 ${layout.w} ${layout.h}`} aria-hidden>
          <defs>
            <marker id="snkG" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill={GREEN} /></marker>
            <marker id="snkR" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill={RED} /></marker>
          </defs>
          <path d={layout.d} stroke="#0c0909" strokeWidth={wide ? 32 : 34} strokeLinecap="round" strokeLinejoin="round" fill="none" opacity={0.55} />
          <path d={layout.d} stroke="#6a5130" strokeWidth={wide ? 24 : 26} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d={layout.d} stroke="#7d6139" strokeWidth={wide ? 14 : 15} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d={layout.d} stroke="#94764a" strokeWidth={2} strokeDasharray="3 9" strokeLinecap="round" fill="none" />
          {/* Each sign is tied to its square. */}
          {v.road.filter((x) => x.jump && signs.has(x.step) && callout(x.step)).map((x) => {
            const [x1, y1] = at(x.step);
            const [x2, y2] = signs.get(x.step)!;
            const gone = x.jump!.state === 'gone';
            return <line key={`tether${x.step}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke={gone ? '#5a4526' : x.jump!.up ? GREEN : RED} strokeWidth={2} strokeDasharray="2 4" opacity={gone ? 0.4 : 0.8} />;
          })}
          {routes.map((r) => (
            <g key={`route${r.step}`} opacity={r.dim ? 0.4 : r.hot ? 1 : 0.5}>
              {r.hot && <path d={r.d} stroke={r.up ? GREEN : RED} strokeWidth={14} strokeLinecap="round" fill="none" opacity={0.22} />}
              <path d={r.d} stroke="#0c0909" strokeWidth={8} strokeLinecap="round" fill="none" opacity={0.75} />
              <path className="snk-march" d={r.d} stroke={r.up ? GREEN : RED} strokeWidth={4} strokeDasharray="10 6" strokeLinecap="round" fill="none" markerEnd={`url(#${r.up ? 'snkG' : 'snkR'})`} />
            </g>
          ))}
        </svg>

        {/* The start and the finish. */}
        {(() => {
          const [sx, sy] = at(0);
          const [fx, fy] = at(v.steps + 1);
          return (
            <>
              <div className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#8f8170] bg-[#1d1814] text-center font-bold text-[#d8cbb4]" style={{ left: s(sx), top: s(sy), width: z(48), height: z(48), fontSize: Math.max(9, z(12)), lineHeight: `${z(44)}px` }}>Start</div>
              <div className="pointer-events-none absolute" style={{ left: s(fx), top: s(fy) - z(64) }}>
                <div style={{ width: 3, height: z(56), background: 'linear-gradient(#f2e6cf,#8f8170)' }} />
                <div className="snk-wave absolute left-[3px] top-0" style={{ width: z(40), height: z(26), background: 'repeating-conic-gradient(#141010 0 25%,#f2e6cf 0 50%) 0 0/' + z(13.4) + 'px ' + z(13) + 'px', boxShadow: '0 2px 6px rgba(0,0,0,.6)' }} />
                <div className="absolute font-bold" style={{ left: -z(16), top: -z(22), color: GOLD, fontSize: Math.max(10, z(15)), textShadow: '0 2px 4px #000', fontFamily: 'var(--font-display, Georgia), serif' }}>Finish</div>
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
          const lightUp = lit.get(x.step);
          if (j && (j.state !== 'gone' || using.has(x.step))) {
            const edge = j.up ? GREEN : RED;
            const closed = j.state === 'closed';
            const hot = reach || hover === x.step || using.has(x.step);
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
                style={{ left: s(px), top: s(py), width: z(pad), height: z(pad), opacity: closed ? 0.55 : 1, zIndex: 2 }}
              >
                {!closed && (hot || mine) && <span className="snk-halo pointer-events-none absolute" style={{ inset: '15%', borderRadius: z(6), boxShadow: `0 0 ${z(16)}px ${z(4)}px ${j.up ? 'rgba(123,224,138,.7)' : 'rgba(255,80,60,.7)'}` }} />}
                <span
                  className={`absolute rounded-[7px] ${mine ? 'snk-mine' : ''}`}
                  style={{
                    inset: '15%',
                    transform: `rotate(45deg) scale(${hot ? 1.08 : 1})`,
                    border: `${Math.max(2, z(2.5))}px solid ${closed ? '#8f8170' : edge}`,
                    background: j.up ? 'radial-gradient(circle at 50% 40%,#2f6a3a,#12301a)' : 'radial-gradient(circle at 50% 40%,#6a2418,#2a0d08)',
                    boxShadow: '0 3px 8px rgba(0,0,0,.6)',
                    transition: 'transform .18s ease',
                  }}
                />
                <Art jump={j} className="absolute inset-[16%] h-[68%] w-[68%] drop-shadow-[0_2px_2px_#000]" style={{ filter: closed ? 'grayscale(1)' : undefined }} />
                <span className="absolute left-1/2 flex -translate-x-1/2 items-center gap-[3px] whitespace-nowrap rounded-md border bg-[#141010] px-[5px] font-extrabold tabular-nums" style={{ top: z(pad - 12), borderColor: closed ? '#8f8170' : edge, fontSize: numSize, lineHeight: 1.35 }}>
                  <span className="text-[#d8cbb4]">{x.step}</span>
                  {!closed && <span style={{ color: edge }}>{j.up ? '↑' : '↓'}{j.to}</span>}
                </span>
              </button>
            );
          }
          const dest = landsHere.get(x.step);
          // On a phone the stone's button is at least a fingertip wide, the stone drawn in its middle.
          const hit = wide ? z(stone) : Math.max(44, z(stone));
          const off = (hit - z(stone)) / 2;
          return (
            <button
              key={x.step}
              type="button"
              title={`Step ${x.step}: ${x.label}${j ? ` (${j.short} was here, used up by ${j.usedBy ?? 'a team'})` : ''}${x.ring ? '. Finish it for a Ring of life.' : ''}${dest ? `. ${dest.up ? `${dest.short} lands here` : `${dest.short} sends you back here`}.` : ''}`}
              onClick={() => openBoardTile(x.tileId)}
              className="absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: s(px), top: s(py), width: hit, height: hit, zIndex: 1 }}
            >
              <span
                className={`absolute flex items-center justify-center rounded-full ${mine ? 'snk-mine' : ''}`}
                style={{
                  inset: off,
                  background: lightUp === 'g' ? '#2c6a3a' : lightUp === 'r' ? '#7a2418' : mine ? '#4a3a1c' : reach ? '#3a2f22' : '#211a15',
                  border: `${Math.max(1.5, z(2))}px solid ${lightUp === 'g' ? '#b8ffc2' : lightUp === 'r' ? '#ffb3a3' : mine ? GOLD : reach ? '#d8cbb4' : '#5a4526'}`,
                  boxShadow: lightUp === 'g' ? '0 0 16px rgba(123,224,138,.9)' : lightUp === 'r' ? '0 0 16px rgba(255,90,60,.9)' : reach ? '0 0 10px rgba(255,230,180,.35)' : '0 2px 4px rgba(0,0,0,.6)',
                  transform: lightUp ? 'scale(1.15)' : 'none',
                  opacity: me && x.step < me.step && !mine && !lightUp ? 0.55 : 1,
                  transition: 'background-color .18s ease, border-color .18s ease, box-shadow .18s ease, transform .18s ease',
                }}
              >
                <ThingIcon src={x.icon} alt="" size={Math.max(12, Math.round(z(stone - 8)))} />
              </span>
              <span className="absolute left-1/2 -translate-x-1/2 rounded-md px-1 font-extrabold tabular-nums" style={{ top: off + z(stone) - numSize * 0.8, background: mine ? GOLD : '#141010', color: mine ? '#141010' : j ? '#8f8170' : '#d8cbb4', fontSize: numSize, lineHeight: 1.35 }}>
                {x.step}
              </span>
              {x.ring && (
                <span className="absolute" style={{ left: off - z(6), top: off - z(6) }} title="Finish this tile for a Ring of life">
                  <ThingIcon src={RING_ART} alt="Ring of life" size={Math.max(12, Math.round(z(16)))} />
                </span>
              )}
            </button>
          );
        })}

        {/* The signs: what a jump is and where it takes you, standing in open ground beside its square.
            Only the jumps in reach, pointed at or in use stand one up; the rest say it on their pill. */}
        {v.road.filter((x) => x.jump && signs.has(x.step) && callout(x.step)).map((x) => {
          const j = x.jump!;
          const [gx, gy] = signs.get(x.step)!;
          const used = j.state === 'gone';
          const closed = j.state === 'closed';
          const color = used || closed ? '#8f8170' : j.up ? GREEN : RED;
          const title = used
            ? `${j.short} at ${x.step}: used by ${j.usedBy ?? 'a team'}, now ${j.up ? 'closed' : 'gone'}.`
            : j.up
              ? `${j.short}: roll onto ${x.step} and jump to ${j.to}.`
              : `${j.short}: roll onto ${x.step} and you are knocked back to ${j.to}.`;
          return (
            <button
              key={`sign${x.step}`}
              type="button"
              title={title}
              aria-label={title}
              onMouseEnter={() => setHover(x.step)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(x.step)}
              onBlur={() => setHover(null)}
              onClick={() => setHover(hover === x.step ? null : x.step)}
              className="snk-sign snk-pop absolute flex flex-col items-center gap-0.5"
              style={{ left: s(gx), top: s(gy), width: z(92), marginLeft: -z(46), marginTop: -z(42), filter: used ? 'grayscale(1) brightness(.7)' : 'none', opacity: used ? 0.6 : 1, zIndex: 3 }}
            >
              <Art jump={j} style={{ width: z(58), height: z(58), filter: 'drop-shadow(0 3px 4px rgba(0,0,0,.8))' }} />
              <span className="whitespace-nowrap rounded-full border px-2 py-0.5 font-extrabold" style={{ borderColor: color, color, fontSize: Math.max(9, z(11)), background: used ? 'rgba(20,16,16,.8)' : j.up ? 'rgba(18,40,22,.92)' : 'rgba(48,14,10,.92)' }}>
                {used ? (j.up ? 'Closed' : 'Gone') : j.up ? `↑ Up to ${j.to}` : `↓ Back to ${j.to}`}
              </span>
            </button>
          );
        })}

        {/* A teleport opens at both ends. */}
        {portals.flatMap(({ p }) => [p.landed, p.end].map((n) => {
          const [qx, qy] = at(n);
          return (
            <div key={`portal${p.teamId}-${n}`} className="snk-portal pointer-events-none absolute" style={{ left: s(qx) - z(48), top: s(qy) - z(60), width: z(96), height: z(96), zIndex: 4, filter: `drop-shadow(0 0 14px ${p.jump!.kind === 'fairy_ring' ? '#c9a0ff' : '#9fe8a0'})` }}>
              <Art jump={p.jump!} className="h-full w-full" />
            </div>
          );
        }))}

        {/* A glider or a runner carries the flag. */}
        {riders.map(({ p, f }) => (
          <div key={`ride${p.teamId}`} className="pointer-events-none absolute" style={{ left: s(f.pt[0]) - z(35), top: s(f.pt[1]) - z(52), width: z(70), height: z(70), zIndex: 6, transition: `left ${STEP_MS}ms linear, top ${STEP_MS}ms linear`, filter: 'drop-shadow(0 8px 6px rgba(0,0,0,.6))' }}>
            <Art jump={p.jump!} className="h-full w-full" />
          </div>
        ))}

        {/* The mob lands on the flag; the grave stays while the ghost is dragged back. */}
        {mobs.map(({ p }) => {
          const [mx, my] = at(p.landed);
          return (
            <div key={`mob${p.teamId}`} className="snk-slam pointer-events-none absolute" style={{ left: s(mx) - z(60), top: s(my) - z(120), width: z(120), height: z(120), zIndex: 7, filter: 'drop-shadow(0 8px 10px #000)' }}>
              <Art jump={p.jump!} className="h-full w-full" />
            </div>
          );
        })}
        {graves.map(({ p }) => {
          const [gx, gy] = at(p.landed);
          return (
            <span key={`grave${p.teamId}`} className="snk-pop pointer-events-none absolute flex items-end justify-center" style={{ left: s(gx) - z(14), top: s(gy) - z(44), width: z(28), height: z(32), zIndex: 4 }} aria-hidden>
              <span className="block rounded-t-full border-2 border-[#5f584d] bg-[#8d8577]" style={{ width: z(20), height: z(26), boxShadow: '0 2px 3px #000' }} />
            </span>
          );
        })}

        {/* The flags. */}
        {pins.map(({ t, pt, fan, hidden, ghost, knocked, fast }) => (
          <div
            key={`pin${t.id}`}
            title={`${t.name}${t.place != null ? `, finished ${t.place === 1 ? 'first' : `#${t.place}`}` : t.step === 0 ? ', at the start' : `, step ${t.step}`}`}
            className="pointer-events-none absolute"
            style={{
              left: s(pt[0]) + z([-4, 10, -16, 20, -26, 30][fan % 6]),
              top: s(pt[1]) - z(44 - fan * 3),
              zIndex: t.mine ? 6 : 5,
              opacity: hidden ? 0 : ghost ? 0.45 : 1,
              filter: ghost ? 'grayscale(1) brightness(1.6)' : 'none',
              transition: `left ${fast ? 60 : STEP_MS}ms linear, top ${fast ? 60 : STEP_MS}ms linear, opacity .3s ease`,
            }}
          >
            <div style={{ transform: hidden ? 'scale(.1) rotate(200deg)' : knocked ? 'rotate(80deg)' : 'none', transformOrigin: `${z(4)}px ${z(38)}px`, transition: 'transform .3s cubic-bezier(.5,-0.4,.5,1.4)' }}>
              <div className="snk-bob relative" style={{ width: z(30), height: z(38) }}>
                <div className="absolute top-0 rounded-[1px]" style={{ left: z(3), width: Math.max(2, z(3)), height: z(38), background: 'linear-gradient(#f2e6cf,#8f8170)' }} />
                <div
                  className="absolute flex items-center font-extrabold text-[#141010]"
                  style={{ left: z(6), top: z(1), width: z(24), height: z(17), paddingLeft: z(5), background: t.color ?? '#8f8170', clipPath: 'polygon(0 0,100% 0,80% 50%,100% 100%,0 100%)', fontSize: Math.max(7, z(10)), boxShadow: 'inset 0 -3px 0 rgba(0,0,0,.25)' }}
                >
                  {t.name.slice(0, 1).toUpperCase()}
                </div>
              </div>
            </div>
          </div>
        ))}

        {unflagged.map(({ slot, more }) => {
          const [mx, my] = at(slot);
          return (
            <span key={`more${slot}`} className="pointer-events-none absolute rounded-full border border-[#5a4526] bg-[#141010] px-1 font-bold tabular-nums text-[#f0e7d6]" style={{ left: s(mx) + z(16), top: s(my) - z(14), fontSize: Math.max(9, z(11)), zIndex: 5 }}>
              +{more}
            </span>
          );
        })}

        {floats.map(({ p }) => (
          <div key={`float${p.teamId}`} className="snk-float pointer-events-none absolute whitespace-nowrap font-bold" style={{ left: s(p.float!.pt[0]), top: s(p.float!.pt[1]) - z(64), color: p.float!.color, fontSize: Math.max(16, z(30)), textShadow: `0 2px 0 #000, 0 0 14px ${p.float!.color}`, zIndex: 8, fontFamily: 'var(--font-display, Georgia), serif' }}>
            {p.float!.text}
          </div>
        ))}

        {dead && (
          <>
            <div className="snk-flash pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at center, rgba(120,10,10,0) 35%, rgba(150,15,15,.75) 100%)', zIndex: 8 }} />
            <div className="snk-dead pointer-events-none absolute left-1/2 top-1/2 text-center" style={{ zIndex: 9 }} role="status">
              <div className="whitespace-nowrap font-bold text-[#ff5a43]" style={{ fontSize: Math.max(24, z(50)), textShadow: '2px 2px 0 #000, 0 0 24px rgba(255,60,40,.6)', fontFamily: 'var(--font-display, Georgia), serif' }}>Oh dear, you are dead!</div>
              <div className="font-bold text-[#f0e7d6]" style={{ fontSize: Math.max(12, z(16)), textShadow: '1px 1px 0 #000' }}>
                You rolled onto {dead.p.jump?.name ?? 'a skull'}. Back to step {dead.p.end}.
              </div>
            </div>
          </>
        )}

        {wide && !preview && (
          <div className="absolute bottom-3 left-3.5 z-[3] max-w-[calc(100%-1.75rem)] rounded-full border border-[#332a22] bg-[rgba(20,16,16,.88)] px-3 py-1.5 text-xs text-[#d8cbb4]">
            <span className="mr-2 inline-block h-[11px] w-[11px] rotate-45 rounded-[2px] border-2 border-[#d8cbb4] align-[-1px]" aria-hidden />
            Diamonds are not tiles: <span style={{ color: GREEN }} className="font-extrabold">shortcuts</span> jump you ahead, <span style={{ color: RED }} className="font-extrabold">skulls</span> knock you back, to the step on their pill.
          </div>
        )}
      </div>
      {!preview && (<>
      {!wide && (
        <p className="text-xs leading-relaxed text-text-muted">
          <span className="mr-2 inline-block h-2.5 w-2.5 rotate-45 rounded-[2px] border-2 border-[#d8cbb4]" aria-hidden />
          Diamonds are not tiles, they only move you:{' '}
          <span style={{ color: GREEN }} className="font-bold">shortcuts</span> jump you ahead,{' '}
          <span style={{ color: RED }} className="font-bold">skulls</span> knock you back, to the step on their pill. Arrows show the ones your next roll can reach; tap any other to see where it goes.
        </p>
      )}

      <div className="flex flex-col gap-3.5 lg:flex-row">
        {/* Your turn: the die, where you stand, and what happens next. */}
        <div className="flex items-center gap-3.5 rounded-[14px] border border-[#5a4526] bg-[#2a2117] px-4 py-3.5 lg:w-[430px] lg:shrink-0">
          <Die value={v.started ? latestRoll : null} rolling={rolling} off={!v.started} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="text-xs text-[#b3a48c]">{kicker}</div>
            <div key={headline} className="snk-pop text-xl font-bold" style={{ color: headTone, fontFamily: 'var(--font-display, Georgia), serif' }}>{headline}</div>
            <div className="text-[13px] text-[#d8cbb4]">{subline}</div>
            {me?.autoRollAtMs != null && me.tileDone && <p className="text-xs text-[#8f8170]">It rolls by itself at {when(me.autoRollAtMs)}.</p>}
            {me?.swapAtMs != null && !me.canSwap && <p className="text-xs text-[#8f8170]">Stuck? The tile can be swapped from {when(me.swapAtMs)}.</p>}
            {me && (me.canRoll && v.rules.roll === 'captain' || me.canSwap) && (
              <div className="mt-1 flex flex-wrap gap-2">
                {me.canRoll && v.rules.roll === 'captain' && (
                  <button type="button" disabled={busy != null} onClick={() => void act('roll', me.teamId)} className="min-h-[46px] rounded-[11px] bg-gold px-[22px] text-[15px] font-extrabold text-[#141010] hover:brightness-110 disabled:bg-[#6b5a3a]">
                    {rolling ? 'Rolling…' : 'Roll'}
                  </button>
                )}
                {me.canSwap && (
                  <button type="button" disabled={busy != null} onClick={() => void act('swap', me.teamId)} className="min-h-[46px] rounded-[11px] border border-card-border px-4 text-sm text-foreground hover:border-gold/50 disabled:opacity-60">
                    Swap this tile
                  </button>
                )}
              </div>
            )}
            {!v.started && (me || v.staff) && (
              <div className="mt-1">
                <button type="button" disabled className="min-h-[46px] cursor-not-allowed rounded-[11px] bg-[#6b5a3a] px-[22px] text-[15px] font-extrabold text-[#141010] opacity-70" title="Rolls open when the event starts">
                  Roll
                </button>
              </div>
            )}
            {note && <p className={`text-xs ${note.ok ? 'text-accent-green-light' : 'text-red-400'}`}>{note.text}</p>}
          </div>
        </div>

        {/* Your step's tile, and how many shortcuts, deaths and rings your team has left. */}
        {me && (
          <div className="flex flex-col gap-2 rounded-[14px] border border-[#332a22] bg-[#1c1714] p-3.5 lg:w-[300px] lg:shrink-0">
            <SectionTitle>Your step&apos;s tile</SectionTitle>
            {myTile ? (
              <button type="button" onClick={() => openBoardTile(myTile.tileId)} className="flex items-center gap-3 rounded-[10px] border border-[#332a22] bg-[#141010] px-2.5 py-2 text-left hover:border-gold/50">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 border-[#e0aa1e] bg-[#2a221b]"><ThingIcon src={myTile.icon} alt="" size={36} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{myTile.label}</span>
                  <span className="block text-xs text-[#b3a48c]">Step {myTile.step} of {v.steps}</span>
                </span>
              </button>
            ) : (
              <p className="rounded-[10px] border border-[#332a22] bg-[#141010] px-2.5 py-3 text-sm text-[#b3a48c]">{me.finished ? 'Over the line. No tile left.' : 'You get a tile when you step onto the road.'}</p>
            )}
            <div className="flex justify-between text-xs"><span className="text-[#b3a48c]">Shortcuts taken</span><strong>{v.rules.shortCap > 0 ? `${me.shortcuts} of ${v.rules.shortCap}` : me.shortcuts}</strong></div>
            <div className="flex justify-between text-xs"><span className="text-[#b3a48c]">Deaths</span><strong>{v.rules.skullCap > 0 ? `${me.knocked} of ${v.rules.skullCap}` : me.knocked}</strong></div>
            {v.rules.ring !== 'off' && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#b3a48c]">Ring of life</span>
                <span className="flex items-center gap-1"><ThingIcon src={RING_ART} alt="" size={22} className={me.rings > 0 ? '' : 'opacity-35'} /><strong style={{ color: me.rings > 0 ? GOLD : '#8f8170' }}>{me.rings}</strong></span>
              </div>
            )}
          </div>
        )}

        {/* What happened on the road. */}
        <div className="flex min-w-0 flex-1 flex-col gap-1 overflow-hidden rounded-[14px] border border-[#332a22] bg-[#1c1714] p-3.5">
          <SectionTitle aside="Discord gets the big ones">On the road</SectionTitle>
          {v.feed.length === 0 ? (
            <p className="mt-2 text-sm text-text-muted">Nothing yet. Rolls, shortcuts and skulls show up here.</p>
          ) : (
            <FeedList
              compact
              className="mt-2 max-h-64 overflow-y-auto pr-1"
              lines={v.feed.slice(0, 15).map((f) => {
                const art = feedArt(f);
                return {
                  key: f.id,
                  lead: (
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center self-center overflow-hidden rounded-lg text-[11px] font-black text-[#d8cbb4]" style={{ background: feedTint[f.kind] ?? '#2a221b' }} aria-hidden>
                      {art ? <Art jump={art} className="h-full w-full" /> : f.kind === 'finish' ? <span style={{ color: GOLD }}>★</span> : f.kind === 'roll' ? '⚄' : '•'}
                    </span>
                  ),
                  text: f.text,
                  when: ago(f.at, v.nowMs),
                };
              })}
            />
          )}
        </div>
      </div>

      {crowd && (
        <div className="rounded-[14px] border border-card-border bg-card-bg p-3.5">
          <SectionTitle aside={`${v.teams.length.toLocaleString()} on the road`}>Standings</SectionTitle>
          <CrowdList
            rows={ordered}
            noun="entries"
            namesOf={(t) => t.name}
            isMine={(t) => t.mine}
            render={(list) => (
              <ol className="mt-2 divide-y divide-card-border/60 text-sm">
                {list.map((t) => (
                  <li key={t.id} className="flex min-h-9 items-center gap-2.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: t.color ?? '#8f8170' }} aria-hidden />
                    <span className={`min-w-0 flex-1 truncate ${t.mine ? 'font-bold text-gold' : ''}`}>{t.name}</span>
                    <span className="shrink-0 tabular-nums text-text-muted">{t.place != null ? (t.place === 1 ? 'Finished first' : `Finished #${t.place}`) : t.step === 0 ? 'At the start' : `Step ${t.step} of ${v.steps}`}</span>
                  </li>
                ))}
              </ol>
            )}
          />
        </div>
      )}

      {v.staff && v.started && (
        <div className="rounded-[14px] border border-card-border bg-card-bg p-3.5">
          <SectionTitle aside="No shortcut or skull fires on a hand move, and it is logged.">Move a team by hand</SectionTitle>
          <CrowdList rows={ordered} noun="teams" namesOf={(t) => t.name} isMine={(t) => t.mine} render={(list) => (
          <ol className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {list.map((t) => (
              <li key={t.id} className="flex items-center gap-2 rounded-lg border border-card-border px-3 py-1.5">
                <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: t.color ?? '#8f8170' }} aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm">{t.name}</span>
                <span className="text-sm tabular-nums text-text-muted">{t.place != null ? 'Finished' : t.step === 0 ? 'Start' : `Step ${t.step}`}</span>
                <button type="button" disabled={busy != null || t.step <= 0} onClick={() => void act('place', t.id, { step: t.step - 1 })} className="min-h-11 min-w-11 rounded-md border border-card-border text-xs hover:border-gold/50 disabled:opacity-40" aria-label={`Move ${t.name} back one step`}>−1</button>
                <button type="button" disabled={busy != null || t.step >= v.steps} onClick={() => void act('place', t.id, { step: t.step + 1 })} className="min-h-11 min-w-11 rounded-md border border-card-border text-xs hover:border-gold/50 disabled:opacity-40" aria-label={`Move ${t.name} on one step`}>+1</button>
              </li>
            ))}
          </ol>
          )} />
        </div>
      )}

      <details className="rounded-[14px] border border-card-border bg-card-bg p-3.5 [&_summary::-webkit-details-marker]:hidden">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold">
          <span className="h-5 w-1 rounded bg-gold" />How it plays
          {v.hiddenTeams > 0 && <span className="ml-auto text-xs font-normal text-text-muted">{v.hiddenTeams} team{v.hiddenTeams === 1 ? '' : 's'} hidden until the standings open</span>}
        </summary>
        <ul className="mt-2 space-y-1.5 text-[13px] leading-relaxed text-text-muted">
          {snakesRuleLines(v.rules).map((l) => <li key={l.key}>{l.text}</li>)}
        </ul>
      </details>
      </>)}
    </section>
  );
}
