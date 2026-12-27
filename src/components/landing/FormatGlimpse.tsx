// One format's picture on the landing's "ways to play" cards. Each is laid out for the card itself
// (FitBox's fixed size), so names are whole and nothing runs off the edge, and each shows the one
// thing that sets its format apart: a hidden tile's opening time, the draw, the single open bounty,
// who holds a challenge, who tops the ladder. Without that, half the formats are the same grid.
//
// Classic, Point Hunt and the formats with a board of their own (the sea, the map, the pool, the
// road) are drawn from the board handed in, a real public one when there is one. The rest are
// illustrations: `drawsBoard` says which, so the card never credits a clan with a drawing.
//
// Server component, no hooks.

import type { ReactNode } from 'react';
import ThingIcon from '@/components/ThingIcon';
import ShowcaseBoardView from '@/components/landing/ShowcaseBoardView';
import { GLIMPSE_H } from '@/components/landing/FitBox';
import type { EventMode } from '@/lib/eventModes';
import { gridDims } from '@/lib/gridDims';
import { SAMPLE_TEAMS } from '@/lib/landingSamples';
import { cropGrid, leadTeam } from '@/lib/landingShowcaseRules';
import type { ShowcaseBoard } from '@/lib/landingShowcaseTypes';
import { itemIconUrl } from '@/lib/tileIcons';

const [MOLTEN, QUENCH, EMBER] = SAMPLE_TEAMS;
const ILLUSTRATED = new Set<EventMode>(['race', 'showdown', 'luckydraw', 'bounty', 'challenge', 'ladder']);

/** True when the picture is the board handed in; false when it is an illustration of the format. */
export function drawsBoard(mode: EventMode): boolean {
  return !ILLUSTRATED.has(mode);
}

export default function FormatGlimpse({ mode, board }: { mode: EventMode; board: ShowcaseBoard }) {
  switch (mode) {
    case 'race': return <Race />;
    case 'showdown': return <Showdown />;
    case 'luckydraw': return <LuckyDraw />;
    case 'bounty': return <Bounty />;
    case 'challenge': return <Challenge />;
    case 'ladder': return <Ladder />;
  }
  if (board.game) return <ShowcaseBoardView board={board} size="card" />;
  return board.pointsMode ? <PointList board={board} /> : <Grid board={board} />;
}

function Frame({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col overflow-hidden rounded-xl border border-card-border bg-brown-dark/50 ${className}`} style={{ height: GLIMPSE_H }}>
      {children}
    </div>
  );
}

function Sprite({ id, size }: { id: number; size: number }) {
  return <ThingIcon src={itemIconUrl(id)} alt="" size={size} />;
}

function Tick({ color, className = '' }: { color: string; className?: string }) {
  return (
    <span className={`grid h-4 w-4 place-items-center rounded-full text-[#141010] ${className}`} style={{ background: color }}>
      <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6.5 5 9l4.5-6" /></svg>
    </span>
  );
}

const Dot = ({ color }: { color: string }) => <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} />;

/** The line along the top that says what happens next. */
function Head({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="flex h-9 shrink-0 items-center justify-between border-b border-card-border px-3.5 text-[12px]">
      <span className="text-text-muted">{left}</span>
      <b className="font-semibold tabular-nums text-gold-light">{right}</b>
    </div>
  );
}

// ---- Drawn from the board -----------------------------------------------------------------------

/** Classic: up to five across and three down, the leading team's tiles lit, a finished row in gold. */
function Grid({ board }: { board: ShowcaseBoard }) {
  const { cols } = gridDims({ boardSize: board.boardSize, boardCols: board.boardCols });
  // Pictures read at five across; a board of names only needs wider cells.
  const pictured = board.tiles.filter((t) => t.icon).length * 2 >= board.tiles.length;
  const across = Math.min(cols, pictured ? 5 : 4);
  const tiles = cropGrid(board.tiles, cols, across, 3);
  const lead = leadTeam(board.completions);
  const color = board.teams.find((t) => t.id === lead)?.color ?? '#d4a017';
  const done = new Set(board.completions.filter((c) => c.teamId === lead).map((c) => c.tileId));
  const rowOf = (p: number) => Math.floor(p / across);
  // Only a row shown in full can be called finished.
  const full = new Set(across === cols ? [0, 1, 2].filter((r) => {
    const row = tiles.filter((t) => rowOf(t.position) === r);
    return row.length === cols && row.every((t) => done.has(t.id));
  }) : []);
  return (
    <Frame className="p-3">
      <div className="grid min-h-0 flex-1 gap-2" style={{ gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))`, gridAutoRows: 'minmax(0, 1fr)' }}>
        {tiles.map((t) => {
          const on = done.has(t.id);
          const line = full.has(rowOf(t.position));
          return (
            <div
              key={t.id}
              className="relative flex min-w-0 items-center justify-center rounded-lg border-2 border-tile-border bg-tile-bg p-1"
              style={{ gridColumn: (t.position % across) + 1, gridRow: rowOf(t.position) + 1, ...(line ? { borderColor: 'var(--gold-light)', background: '#3a3014' } : on ? { borderColor: color, background: `${color}22` } : null) }}
            >
              {t.icon ? <ThingIcon src={t.icon} alt="" size={38} className={on ? '' : 'opacity-70'} /> : <span className="line-clamp-2 text-center text-[10.5px] leading-tight text-text-muted">{t.label}</span>}
              {on && <Tick color={color} className="absolute right-0.5 top-0.5" />}
            </div>
          );
        })}
      </div>
    </Frame>
  );
}

/** Point Hunt: four whole tasks, what each is worth, and which teams have it. */
function PointList({ board }: { board: ShowcaseBoard }) {
  const teamOf = new Map(board.teams.map((t) => [t.id, t]));
  return (
    <Frame>
      {board.tiles.slice(0, 4).map((t) => {
        const by = [...new Set(board.completions.filter((c) => c.tileId === t.id).map((c) => c.teamId))].slice(0, 3);
        return (
          <div key={t.id} className="flex min-h-0 flex-1 items-center gap-3 border-b border-card-border px-3.5 last:border-b-0">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-card-border bg-background">
              {t.icon ? <ThingIcon src={t.icon} alt="" size={26} /> : null}
            </span>
            <span className={`min-w-0 flex-1 line-clamp-2 text-[13.5px] leading-tight ${by.length ? 'text-foreground' : 'text-text-muted'}`}>{t.label}</span>
            <span className="flex shrink-0 -space-x-1">{by.map((id) => <Dot key={id} color={teamOf.get(id)?.color ?? '#888'} />)}</span>
            <b className="w-14 shrink-0 text-right text-[13px] font-semibold tabular-nums text-gold-light">{t.points ?? 1} pts</b>
          </div>
        );
      })}
    </Frame>
  );
}

// ---- Illustrations ------------------------------------------------------------------------------

/** A stretch of a race at a size you can read: a fork, two roads, each team standing on its tile. */
function Race() {
  const at = { a: [46, 118], b1: [136, 66], b2: [136, 170], c1: [218, 66], c2: [218, 170], d: [298, 118] } as const;
  const road = (p: readonly [number, number], q: readonly [number, number]) => {
    const m = (p[0] + q[0]) / 2;
    return `M${p[0]},${p[1]} C${m},${p[1]} ${m},${q[1]} ${q[0]},${q[1]}`;
  };
  const stops = [
    { p: at.a, item: 4151, done: true },
    { p: at.b1, item: 11834, done: true },
    { p: at.c1, item: 20997, team: MOLTEN },
    { p: at.b2, item: 12934, team: QUENCH },
    { p: at.c2, item: 2577 },
    { p: at.d, item: 27277, finish: true },
  ];
  return (
    <Frame className="relative">
      <svg className="absolute inset-0" width="100%" height="100%" viewBox="0 0 340 234" fill="none" strokeLinecap="round">
        {[[at.a, at.b1], [at.b1, at.c1], [at.c1, at.d], [at.a, at.b2], [at.b2, at.c2], [at.c2, at.d]].map(([p, q], i) => <path key={i} d={road(p, q)} stroke="#33291f" strokeWidth={14} />)}
        <path d={`${road(at.a, at.b1)} ${road(at.b1, at.c1)}`} stroke={MOLTEN.color} strokeWidth={4} />
        <path d={road(at.a, at.b2)} stroke={QUENCH.color} strokeWidth={4} />
      </svg>
      {stops.map((s) => (
        <div key={s.item} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: s.p[0], top: s.p[1] }}>
          <div className="grid h-[54px] w-[54px] place-items-center rounded-full border-2 bg-card-bg" style={{ borderColor: s.team?.color ?? (s.done ? 'var(--gold)' : s.finish ? 'var(--gold-light)' : 'var(--tile-border)') }}>
            <Sprite id={s.item} size={34} />
          </div>
          {s.done && <Tick color="#e0aa1e" className="absolute -right-0.5 top-0" />}
          {(s.team || s.finish) && (
            <span className="absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap rounded px-1.5 py-px text-[10.5px] font-bold" style={s.team ? { background: s.team.color, color: '#141010' } : { color: 'var(--gold-light)' }}>
              {s.team?.name ?? 'Finish'}
            </span>
          )}
        </div>
      ))}
    </Frame>
  );
}

/** Showdown: every hidden tile has its hour. */
function Showdown() {
  const tiles: ({ item: number; team?: string } | { opens: string })[] = [
    { item: 12921, team: MOLTEN.color }, { item: 20997, team: QUENCH.color }, { item: 12002 }, { opens: '20:00' },
    { opens: '20:30' }, { opens: '21:00' }, { opens: '21:30' }, { opens: '22:00' },
  ];
  return (
    <Frame>
      <Head left="Next tile opens in" right="12:40" />
      <div className="grid min-h-0 flex-1 grid-cols-4 grid-rows-2 gap-2 p-3">
        {tiles.map((t, i) => 'item' in t ? (
          <div key={i} className="relative grid place-items-center rounded-lg border-2 bg-tile-bg" style={{ borderColor: t.team ?? 'var(--gold)' }}>
            <Sprite id={t.item} size={46} />
            {t.team && <Tick color={t.team} className="absolute right-1 top-1" />}
          </div>
        ) : (
          <div key={i} className={`flex flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed ${i === 3 ? 'border-gold/70 text-gold-light' : 'border-tile-border text-text-muted'}`}>
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><circle cx="10" cy="10" r="7.5" /><path d="M10 5.8V10l2.8 1.8" /></svg>
            <span className="text-[13px] font-semibold tabular-nums">{t.opens}</span>
          </div>
        ))}
      </div>
    </Frame>
  );
}

/** Lucky draw: the tile just pulled out, and the pool still face down. */
function LuckyDraw() {
  const out = new Map([[1, 13576], [6, 11834], [10, 27614]]);
  return (
    <Frame>
      <Head left="Next draw in" right="14:05" />
      <div className="flex min-h-0 flex-1 gap-3 p-3">
        <div className="flex w-[112px] shrink-0 flex-col items-center justify-center gap-2 rounded-lg border-2 border-gold bg-[#2a2117]">
          <span className="text-[11px] text-text-muted">Just drawn</span>
          <Sprite id={11920} size={62} />
          <b className="text-[12.5px] font-semibold">Dragon pickaxe</b>
        </div>
        <div className="grid min-w-0 flex-1 grid-cols-4 grid-rows-3 gap-1.5">
          {Array.from({ length: 12 }, (_, i) => out.has(i) ? (
            <div key={i} className="grid place-items-center rounded-md border border-gold/60 bg-tile-bg"><Sprite id={out.get(i)!} size={32} /></div>
          ) : (
            <div key={i} className="grid place-items-center rounded-md border border-tile-border bg-[#1a1410] font-serif text-[20px] font-bold text-gold-dark">?</div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

/** Bounty hunt: one poster on the wall, and who took the ones before it. */
function Bounty() {
  const taken: [number, string][] = [[24417, MOLTEN.color], [11834, QUENCH.color], [28933, MOLTEN.color], [25985, EMBER.color]];
  return (
    <Frame className="p-3">
      <div className="flex min-h-0 flex-1 items-center gap-4 rounded-lg border-2 border-gold bg-[#2a2117] px-4">
        <div className="grid h-[88px] w-[88px] shrink-0 place-items-center rounded-lg border border-gold/40 bg-background"><Sprite id={19529} size={66} /></div>
        <div className="min-w-0">
          <div className="text-[11.5px] text-text-muted">The open bounty</div>
          <div className="font-serif text-[21px] font-bold leading-tight">Zenyte shard</div>
          <div className="mt-1.5 text-[12.5px] font-semibold text-gold-light">First team takes 50 pts</div>
        </div>
      </div>
      <div className="mt-2.5 flex h-[62px] shrink-0 items-center gap-2">
        <span className="w-[62px] shrink-0 text-[11.5px] leading-tight text-text-muted">Already claimed</span>
        {taken.map(([item, color]) => (
          <div key={item} className="relative grid h-[52px] flex-1 place-items-center rounded-lg border-2 bg-tile-bg" style={{ borderColor: color }}>
            <Sprite id={item} size={34} />
            <Tick color={color} className="absolute -right-1 -top-1" />
          </div>
        ))}
      </div>
    </Frame>
  );
}

/** Challenge: a record to beat on each, and the team holding it. */
function Challenge() {
  const rows = [
    { item: 12934, name: 'Fastest Zulrah kill', team: MOLTEN, best: '0:52' },
    { item: 26219, name: 'Cheapest gear at ToA', team: EMBER, best: '1.4M gp' },
    { item: 28947, name: 'Highest Colosseum glory', team: QUENCH, best: '38,210' },
  ];
  return (
    <Frame>
      {rows.map((r) => (
        <div key={r.item} className="flex min-h-0 flex-1 items-center gap-3 border-b border-card-border px-3.5 last:border-b-0">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border-2 bg-background" style={{ borderColor: r.team.color }}><Sprite id={r.item} size={34} /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13.5px] font-semibold">{r.name}</span>
            <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-text-muted"><Dot color={r.team.color} />{r.team.name} holds it</span>
          </span>
          <b className="shrink-0 text-[16px] font-bold tabular-nums text-gold-light">{r.best}</b>
        </div>
      ))}
    </Frame>
  );
}

/** Ladder: players, not teams, ranked over a task that keeps changing. */
function Ladder() {
  const rows: [string, number][] = [['Player one', 420], ['Player two', 385], ['Player three', 310], ['Player four', 240]];
  return (
    <Frame>
      <div className="flex h-[62px] shrink-0 items-center gap-3 border-b border-card-border bg-[#2a2117] px-3.5">
        <Sprite id={4151} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block text-[11.5px] text-text-muted">The task right now</span>
          <span className="block truncate text-[13.5px] font-semibold">Reach 90 Slayer</span>
        </span>
        <span className="shrink-0 text-right text-[11.5px] text-text-muted">Changes in<b className="block text-[13px] font-semibold tabular-nums text-gold-light">2h 10m</b></span>
      </div>
      {rows.map(([name, pts], i) => (
        <div key={name} className="flex min-h-0 flex-1 items-center gap-3 px-3.5 text-[13px]">
          <b className={`w-4 text-right font-serif text-[16px] font-bold tabular-nums ${i === 0 ? 'text-gold-light' : 'text-text-muted'}`}>{i + 1}</b>
          <span className="w-[86px] shrink-0">{name}</span>
          <span className="h-2 flex-1 rounded-full bg-background"><span className="block h-2 rounded-full" style={{ width: `${(pts / rows[0][1]) * 100}%`, background: i === 0 ? 'var(--gold)' : 'var(--gold-dark)' }} /></span>
          <span className="w-8 shrink-0 text-right font-semibold tabular-nums">{pts}</span>
        </div>
      ))}
    </Frame>
  );
}
