// The battleship sea's squares, its chart edges and its markers (lib/gameModes/battleship), shared by
// the event page's board (components/board/BattleshipBoard) and the landing's format card.
//
// NO 'use client' and no hooks: a square is a button only when it is handed an onClick, so the same
// pieces render on the server for a read-only sea (BattleshipSeaPreview) and ship no JS there.

import type { CSSProperties, ReactNode } from 'react';

import BattleshipShip, { BATTLESHIP_SHIP_CSS } from '@/components/board/BattleshipShip';
import ThingIcon from '@/components/ThingIcon';
import { EFFORT_GRADE_WORD, type EffortGrade } from '@/lib/effortGrade';
import { shipCells, type Ship, type ShotView } from '@/lib/gameModes/battleship';

export interface Square { cell: number; name: string; tileId: number; label: string; icon: string | null; points: number | null; effort?: EffortGrade | null }

/** The difficulty badge's colours, as the mockup: green easy, cream medium, red hard, violet luck. */
export const EFFORT_LOOK: Record<EffortGrade, { letter: string; fg: string; bg: string }> = {
  easy: { letter: 'E', fg: '#8fd18f', bg: 'rgba(20,16,16,.82)' },
  medium: { letter: 'M', fg: '#f0e7d6', bg: 'rgba(20,16,16,.82)' },
  hard: { letter: 'H', fg: '#ff9a85', bg: 'rgba(20,16,16,.82)' },
  luck: { letter: 'L', fg: '#c9a2ff', bg: 'rgba(20,16,16,.82)' },
};

/** "Easy tile" for a square's popup and its screen-reader name, or nothing when unmodelled. */
export const effortWords = (sq: Square) => (sq.effort ? `${EFFORT_GRADE_WORD[sq.effort]} tile` : null);

export const SEA_CSS = `
@keyframes bsDrift{from{background-position:0 0,0 0,0 0}to{background-position:240px 60px,-320px 160px,0 0}}
.bs-sea{background-color:#0d3550;background-image:radial-gradient(ellipse 50px 5px at 50% 50%,rgba(200,235,255,.16),transparent 70%),radial-gradient(ellipse 80px 6px at 50% 50%,rgba(140,210,255,.10),transparent 70%),linear-gradient(180deg,#0f3d5c,#0a2a40);background-size:120px 30px,160px 40px,100% 100%;animation:bsDrift 18s linear infinite}
@keyframes bsRipple{0%{transform:scale(.35);opacity:.95}100%{transform:scale(1.5);opacity:0}}
.bs-ripple{animation:bsRipple 2.6s ease-out infinite}.bs-ripple2{animation:bsRipple 2.6s ease-out 1.3s infinite}
@keyframes bsFlick{0%,100%{transform:scale(1,1)}50%{transform:scale(.92,.8)}}
.bs-flame{transform-box:fill-box;transform-origin:50% 100%;animation:bsFlick .55s ease-in-out infinite}
@keyframes bsPing{0%{box-shadow:inset 0 0 0 2px rgba(108,195,214,.9),0 0 0 0 rgba(108,195,214,.45)}100%{box-shadow:inset 0 0 0 2px rgba(108,195,214,.9),0 0 0 8px rgba(108,195,214,0)}}
.bs-sonar{animation:bsPing 2.2s ease-out infinite}
@keyframes bsBob{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(-2px) rotate(.5deg)}}
.bs-bob{animation:bsBob 3.4s ease-in-out infinite}
@keyframes bsSpin{to{transform:rotate(360deg)}}
.bs-cross{animation:bsSpin 9s linear infinite}
@media (prefers-reduced-motion:reduce){.bs-sea,.bs-ripple,.bs-ripple2,.bs-flame,.bs-sonar,.bs-bob,.bs-cross{animation:none}}
${BATTLESHIP_SHIP_CSS}
`;

export type CellLook = 'open' | 'called' | 'hit' | 'sunk' | 'miss' | 'patched' | 'done';
export const TINT: Record<CellLook, string> = { open: 'rgba(20,16,16,.10)', called: 'rgba(224,170,30,.16)', hit: 'rgba(240,138,60,.18)', sunk: 'rgba(120,30,20,.35)', miss: 'rgba(255,255,255,.03)', patched: 'rgba(167,130,76,.20)', done: 'rgba(20,16,16,.35)' };
export const EDGE: Record<CellLook, string> = { open: 'rgba(240,231,214,.14)', called: '#e0aa1e', hit: '#f08a3c', sunk: '#b7442c', miss: 'rgba(240,231,214,.10)', patched: '#a7824c', done: 'rgba(240,231,214,.08)' };
export const WORD: Record<CellLook, string> = { open: 'not fired', called: 'called', hit: 'hit', sunk: 'sunk', miss: 'splash', patched: 'repaired', done: 'finished, not fired' };

/** Grid placement for a ship spanning squares. */
export function spanStyle(ship: Ship, n: number): CSSProperties {
  const r = Math.floor(ship.cell / n) + 1;
  const c = (ship.cell % n) + 1;
  return ship.vertical ? { gridColumn: `${c}`, gridRow: `${r} / span ${ship.len}` } : { gridColumn: `${c} / span ${ship.len}`, gridRow: `${r}` };
}

/**
 * The sea with its chart edges: column letters along the top, row numbers down the side, so "E5" in a
 * message or a call can be found at a glance. The squares grid itself is untouched (drag maths reads it).
 */
export function Charted({ n, rows = n, gapClass, children }: { n: number; /** Fewer rows than columns: the landing's card. */ rows?: number; gapClass: string; children: ReactNode }) {
  const letters = Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i));
  return (
    <div className={`grid grid-cols-[12px_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] sm:grid-cols-[16px_minmax(0,1fr)] ${gapClass}`}>
      <span aria-hidden />
      <div aria-hidden className={`grid ${gapClass}`} style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {letters.map((l) => <span key={l} className="text-center text-[10px] font-bold leading-none text-[rgba(240,231,214,.6)] sm:text-[11px]">{l}</span>)}
      </div>
      <div aria-hidden className={`grid ${gapClass}`} style={{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
        {Array.from({ length: rows }, (_, i) => <span key={i} className="flex items-center justify-center text-[10px] font-bold leading-none text-[rgba(240,231,214,.6)] sm:text-[11px]">{i + 1}</span>)}
      </div>
      {children}
    </div>
  );
}

/**
 * One square of the sea, drawn like the mockup: the tile's own icon in a dark ring, its name on a chip
 * under it, the square's grid name in the corner. The battle (called, hit, splash, repaired) is drawn
 * centred ON the icon so the two always line up; the tile's details open from the square's popup.
 */
export function SeaTile({ sq, n, look, done, teamColor, teamName, selected, onClick, tint, children, label, compact = false }: {
  sq: Square;
  n: number;
  look: CellLook | null;
  done: boolean;
  teamColor: string | null;
  teamName: string;
  selected?: boolean;
  onClick?: () => void;
  tint?: string;
  children?: ReactNode;
  label: string;
  /** A small read-only sea (the landing's card): no fingertip floor, and no name, which never fits. */
  compact?: boolean;
}) {
  const l: CellLook = look ?? 'open';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      aria-label={label}
      aria-pressed={selected}
      className={`relative flex aspect-square ${compact ? '' : 'min-h-[44px]'} flex-col items-center overflow-hidden rounded-md border p-0 transition-shadow enabled:hover:shadow-[inset_0_0_0_1px_rgba(255,211,92,.55)] disabled:cursor-default`}
      style={{
        gridColumn: (sq.cell % n) + 1,
        gridRow: Math.floor(sq.cell / n) + 1,
        background: tint ?? TINT[l],
        borderColor: EDGE[l],
        outline: selected ? '2px solid #ffd35c' : '0 solid transparent',
        outlineOffset: 1,
      }}
    >
      <span className={`relative z-20 ${compact ? 'my-auto h-[66%]' : 'mt-[8%] h-[54%]'} flex w-full items-center justify-center`}>
        <span
          className="flex aspect-square h-full max-h-12 items-center justify-center rounded-full"
          style={{ background: 'radial-gradient(circle, rgba(28,23,20,.8) 55%, rgba(28,23,20,0) 72%)', opacity: l === 'miss' ? 0.45 : 1 }}
        >
          {sq.icon ? (
            <ThingIcon src={sq.icon} alt="" size={30} className="!h-[62%] !w-[62%]" />
          ) : (
            <span className="text-[10px] font-bold text-gold/70">{sq.name}</span>
          )}
        </span>
        {l !== 'open' && l !== 'done' && l !== 'sunk' && (
          <span className="pointer-events-none absolute left-1/2 top-1/2 flex aspect-square h-[125%] -translate-x-1/2 -translate-y-1/2 items-center justify-center">
            <Marker look={l} />
          </span>
        )}
      </span>
      {!compact && <span className="relative z-20 mt-[4%] hidden max-w-[calc(100%-8px)] overflow-hidden break-words rounded bg-[rgba(20,16,16,.78)] px-1 text-center text-[10px] font-semibold leading-tight text-foreground [-webkit-box-orient:vertical] [-webkit-line-clamp:2] sm:[display:-webkit-box]">
        {sq.label}
      </span>}
      {!compact && <span className="pointer-events-none absolute right-1 top-0.5 z-20 hidden text-[9px] sm:block font-bold text-[rgba(240,231,214,.7)]">{sq.name}</span>}
      {(sq.effort || sq.points != null) && (
        <span className="pointer-events-none absolute left-1 top-0.5 z-20 hidden items-center gap-1 sm:flex">
          {sq.effort && (
            <span
              className="rounded-[3px] px-1 text-[9px] font-extrabold leading-tight"
              style={{ color: EFFORT_LOOK[sq.effort].fg, background: EFFORT_LOOK[sq.effort].bg }}
              title={effortWords(sq) ?? undefined}
            >
              {EFFORT_LOOK[sq.effort].letter}
            </span>
          )}
          {sq.points != null && <span className="text-[9px] font-bold text-gold/80" title={`${sq.points} points`}>{sq.points}</span>}
        </span>
      )}
      {done && teamColor && (
        <span
          className="pointer-events-none absolute left-1/2 top-[7%] z-20 ml-[14%] flex h-3.5 w-3.5 items-center justify-center rounded-full text-[9px] font-black text-[#141010]"
          style={{ background: teamColor }}
          title={`${teamName} finished it`}
        >
          ✓
        </span>
      )}
      {children}
    </button>
  );
}

export function Marker({ look }: { look: CellLook | 'none' }) {
  if (look === 'called')
    return (
      <svg className="bs-cross h-full w-full" viewBox="0 0 34 34" aria-hidden>
        <circle cx="17" cy="17" r="12" fill="none" stroke="#ffd35c" strokeWidth="1.6" strokeDasharray="5 4" />
        <path d="M17 1v8M17 25v8M1 17h8M25 17h8" stroke="#ffd35c" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  if (look === 'miss')
    return (
      <span className="relative block h-[80%] w-[80%]">
        <span className="bs-ripple absolute inset-0 rounded-full border-2 border-[rgba(220,240,255,.85)]" />
        <span className="bs-ripple2 absolute inset-0 rounded-full border-2 border-[rgba(220,240,255,.6)]" />
      </span>
    );
  if (look === 'hit')
    return (
      <svg className="h-full w-full" viewBox="0 0 40 40" aria-hidden>
        <circle cx="20" cy="24" r="16" fill="rgba(240,120,40,.28)" />
        <path d="M6 30l6-4 5 3 6-5 5 4 6-3-2 6H8z" fill="#3a2414" />
        <g className="bs-flame">
          <path d="M20 4c4 6 9 9 9 15a9 9 0 0 1-18 0c0-4 3-6 4-10 1 3 2 4 3 4-1-3 0-6 2-9z" fill="#f08a3c" />
          <path d="M20 12c2 3 5 5 5 8a5 5 0 0 1-10 0c0-2 2-3 2-5 1 2 2 2 2 2 0-2 0-3 1-5z" fill="#ffd35c" />
        </g>
      </svg>
    );
  if (look === 'patched')
    return (
      <svg className="h-[70%] w-full" viewBox="0 0 44 30" aria-hidden>
        <rect x="4" y="6" width="36" height="8" rx="1" fill="#a7824c" stroke="#4a2e16" transform="rotate(-8 22 10)" />
        <rect x="4" y="16" width="36" height="8" rx="1" fill="#c59a5c" stroke="#4a2e16" transform="rotate(6 22 20)" />
      </svg>
    );
  return null;
}

/**
 * One rival's waters as a spectator sees them: every public shot on it and its sunk ships, nothing
 * still afloat. The landing draws this from a real board's public state (or a labelled sample).
 */
export function BattleshipSeaPreview({ n, rows = n, squares, shots, wrecks, targetTeamId, flag }: {
  n: number;
  rows?: number;
  squares: Square[];
  shots: ShotView[];
  wrecks: { teamId: number; ship: Ship }[];
  targetTeamId: number;
  flag: string;
}) {
  const mine = wrecks.filter((w) => w.teamId === targetTeamId);
  const lookOn = (cell: number): CellLook => {
    const rows = shots.filter((s) => s.targetTeamId === targetTeamId && s.cell === cell && s.via !== 'sonar');
    if (mine.some((w) => shipCells(w.ship, n).includes(cell))) return 'sunk';
    if (rows.some((s) => s.result !== 'miss' && !s.repaired)) return 'hit';
    if (rows.some((s) => s.repaired)) return 'patched';
    if (rows.some((s) => s.result === 'miss')) return 'miss';
    return 'open';
  };
  return (
    <div className="bs-sea rounded-xl border border-[#5a4526] p-2 shadow-[inset_0_0_60px_rgba(0,0,0,.45),0_0_0_3px_#231c15]">
      <style>{SEA_CSS}</style>
      <Charted n={n} rows={rows} gapClass="gap-1">
        <div className="relative grid gap-1" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {squares.map((sq) => {
            const look = lookOn(sq.cell);
            return <SeaTile key={sq.cell} sq={sq} n={n} look={look} done={false} teamColor={null} teamName="" compact label={[sq.name, sq.label, WORD[look]].filter(Boolean).join(', ')} />;
          })}
          {mine.map((w) => (
            <div key={`w${w.ship.cell}`} className="pointer-events-none relative z-10 min-h-0 min-w-0" style={spanStyle(w.ship, n)}>
              <div className="absolute inset-0"><BattleshipShip len={w.ship.len} vertical={w.ship.vertical} sunk flag={flag} /></div>
            </div>
          ))}
        </div>
      </Charted>
    </div>
  );
}
