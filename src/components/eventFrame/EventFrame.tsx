'use client';

import ClanLink from '@/components/ClanLink';
import { formatNumber } from '@/lib/utils';

/**
 * What opens an event's board. For someone on a team: a banner in a dark shade of the team's colour with its place
 * and score, then the tiles worth going for, and the jobs they hold (a captain's, the staff's). For
 * anyone else: who is in front. Races, territory and the snakes road have their own (their next move
 * lives in it); every other format uses this one.
 */

export interface FrameTile {
  id: number;
  label: string;
  icon?: string | null;
  /** A count in progress ("74 of 100"), when the tile has one. */
  progress?: { current: number; goal: number } | null;
  points?: number | null;
  /** One short line: what it does for a line, or who already has it. */
  note?: string | null;
  /** Said above the tile when it isn't one of the viewer's own next steps ("Watch out"). */
  warning?: string | null;
}

export interface FrameJob {
  label: string;
  href: string;
  /** Something is waiting: drawn gold. */
  waiting?: boolean;
}

export default function EventFrame({
  label,
  name,
  color,
  place,
  of,
  noun,
  score,
  line,
  playingAs = [],
  ended = false,
  captain = false,
  heading = null,
  tiles = [],
  onTileClick,
  jobs = [],
}: {
  /** What the box is, for screen readers: "Your team", "Your board", "In the lead". */
  label: string;
  name: string;
  /** The team's colour; null draws the banner on the page's own brown (several teams level). */
  color: string | null;
  /** "1st", "Joint 2nd". Null: nobody has scored, the standings are hidden, or it isn't a team's own. */
  place: string | null;
  of: number;
  noun: string;
  /** "6 of 25 tiles", "22 of 58 points". */
  score: string;
  /** The gap ("4 behind Blue"), or null while the standings are hidden. */
  line: string | null;
  /** The viewer's characters on this team. */
  playingAs?: string[];
  /** The event is over: "Played as", not "Playing as". */
  ended?: boolean;
  captain?: boolean;
  heading?: string | null;
  tiles?: FrameTile[];
  onTileClick: (tileId: number) => void;
  jobs?: FrameJob[];
}) {
  // The team's colour is a dark flag with a bright edge, never a block of the full colour. With nothing to do (a finished event),
  // the score sits beside it where the next steps were.
  const body = tiles.length > 0 || jobs.length > 0;
  const names = playingAs.length > 0 ? `${playingAs.slice(0, 3).join(', ')}${playingAs.length > 3 ? ` and ${playingAs.length - 3} more` : ''}` : null;
  return (
    <section aria-label={label} className={`mb-3 grid overflow-hidden rounded-xl border border-card-border bg-card-bg ${body ? 'lg:grid-cols-[290px_minmax(0,1fr)]' : 'grid-cols-[minmax(0,11rem)_minmax(0,1fr)] sm:grid-cols-[220px_minmax(0,1fr)]'}`}>
      <div
        className={`flex min-w-0 px-5 py-4 ${color ? '' : 'bg-brown-dark'} flex-col ${body ? 'lg:pr-12 lg:[clip-path:polygon(0_0,100%_0,calc(100%-28px)_50%,100%_100%,0_100%)]' : 'justify-center pr-9 [clip-path:polygon(0_0,100%_0,calc(100%-18px)_50%,100%_100%,0_100%)]'}`}
        style={color ? { backgroundColor: `color-mix(in srgb, ${color} 28%, #1c1714)`, borderLeft: `6px solid ${color}` } : undefined}
      >
        <div className="min-w-0">
        <h2 className="display break-words text-xl font-semibold leading-tight">{name}</h2>
        {place && (
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
            <span className={`display font-bold leading-none tracking-tight ${place.length > 5 ? (body ? 'text-4xl' : 'text-3xl') : body ? 'text-6xl' : 'text-5xl'}`}>{place}</span>
            <span className="text-sm">of {of.toLocaleString()} {noun}</span>
          </p>
        )}
        </div>
        {body && (
          <div className="mt-auto pt-3">
            <p className="text-[15px] font-semibold tabular-nums">{score}</p>
            {line && <p className="text-sm">{line}</p>}
          </div>
        )}
      </div>
      {!body && (
        <div className="flex min-w-0 flex-col justify-center px-3 py-4 sm:px-5">
          <p className="text-lg font-semibold tabular-nums">{score}</p>
          {line && <p className="text-sm text-text-muted">{line}</p>}
          {names && <p className="text-sm text-text-muted">{ended ? 'Played' : 'Playing'} as <b className="font-semibold text-foreground">{names}</b></p>}
        </div>
      )}
      {body && (
        <div className="flex min-w-0 flex-col gap-2.5 p-3 sm:p-4">
          {(names || captain) && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text-muted">
              {captain && <span className="rounded bg-foreground px-2 py-0.5 text-[13px] font-semibold text-background">Captain</span>}
              {names && <span>{ended ? 'Played' : 'Playing'} as <b className="font-semibold text-foreground">{names}</b></span>}
            </p>
          )}
          {tiles.length > 0 && (
            <div className="flex min-w-0 flex-1 flex-col">
              {heading && <p className="mb-1.5 text-[13px] text-gold-light">{heading}</p>}
              <div className="grid flex-1 gap-1.5 sm:grid-cols-[repeat(auto-fit,minmax(180px,1fr))]">
                {tiles.map((t) => <NextTile key={`${t.id}${t.warning ? 'w' : ''}`} tile={t} onClick={() => onTileClick(t.id)} />)}
              </div>
            </div>
          )}
          {jobs.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {jobs.map((j) => (
                <ClanLink
                  key={j.href}
                  href={j.href}
                  prefetch={false}
                  className={`inline-flex min-h-11 flex-1 basis-32 items-center sm:min-w-40 sm:flex-none justify-center whitespace-nowrap rounded-lg px-4 text-sm font-semibold transition-colors ${
                    j.waiting ? 'bg-gold text-brown-dark hover:bg-gold-light' : 'border border-card-border bg-brown-dark text-foreground hover:border-gold/50'
                  }`}
                >
                  {j.label}
                </ClanLink>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function NextTile({ tile: t, onClick }: { tile: FrameTile; onClick: () => void }) {
  const pct = t.progress ? Math.min(100, Math.round((t.progress.current / t.progress.goal) * 100)) : null;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-14 min-w-0 items-center gap-3 rounded-lg p-2.5 text-left transition-colors ${
        t.warning ? 'bg-[#341c18] hover:bg-[#42241f]' : 'bg-brown-dark hover:bg-card-bg-hover'
      }`}
    >
      {t.icon ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={t.icon} alt="" className="h-10 w-10 shrink-0 object-contain" style={{ imageRendering: 'pixelated' }} />
      ) : null}
      <span className="min-w-0 flex-1">
        {t.warning && <span className="block text-[13px] text-[#ff9a85]">{t.warning}</span>}
        <span className="flex items-baseline justify-between gap-2">
          <span className="line-clamp-2 text-sm font-semibold leading-snug">{t.label}</span>
          {t.points != null && <span className="shrink-0 text-[13px] font-semibold text-gold">{t.points} pts</span>}
        </span>
        {t.progress && (
          <>
            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-card-border">
              <span className="block h-full rounded-full bg-gold" style={{ width: `${pct}%` }} />
            </span>
            <span className="mt-1 block text-[13px] tabular-nums text-text-muted">
              {formatNumber(t.progress.current)} of {formatNumber(t.progress.goal)}
            </span>
          </>
        )}
        {t.note && <span className="mt-0.5 block text-[13px] leading-snug text-text-muted">{t.note}</span>}
      </span>
    </button>
  );
}
