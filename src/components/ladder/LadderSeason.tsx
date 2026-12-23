'use client';

import { useEffect, useState } from 'react';
import { formatExactTime, formatUtcHint } from '@/lib/eventTime';
import type { LadderChampion, LadderLifecycle } from '@/lib/ladderView';

/**
 * What a ladder has that no other board does, under the event page's ordinary header: its SEASON
 * (which one this is, when the board wipes, how far through it we are) and who holds the crown.
 * Name, prizes, dates and the start or end countdown are the header's (components/EventHero).
 *
 *   season  counts down to the 1st, with a meter across the month
 *   endless counts UP from the day the ladder opened; nothing to reset
 *   bounded has no clock of its own: the header already counts down to its end
 */

interface Props {
  lifecycle: LadderLifecycle;
  season: { number: number; label: string; resetAt: string; day: number; days: number } | null;
  startDate?: string | null;
  finished: boolean;
  openNow: number;
  poolSize: number;
  totalPlayers: number;
  hasPrize: boolean;
  champion: LadderChampion | null;
  chaser: { name: string; behind: number; tasks: number } | null;
}

function parts(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return {
    days: Math.floor(s / 86_400),
    hours: Math.floor((s % 86_400) / 3_600),
    mins: Math.floor((s % 3_600) / 60),
    secs: s % 60,
  };
}

export default function LadderSeason({
  lifecycle,
  season,
  startDate,
  finished,
  openNow,
  poolSize,
  totalPlayers,
  hasPrize,
  champion,
  chaser,
}: Props) {
  const running = !finished;
  const target = lifecycle === 'season' && season ? Date.parse(season.resetAt) : lifecycle === 'endless' && startDate ? Date.parse(startDate) : null;

  const title =
    lifecycle === 'season' && season
      ? `Season ${season.number}, ${season.label}`
      : lifecycle === 'endless'
        ? 'One board, no seasons'
        : 'One run, no reset';

  return (
    <section
      aria-label="This ladder"
      className={`mb-6 grid gap-x-8 gap-y-5 rounded-xl border border-card-border bg-card-bg p-4 sm:p-5 ${champion ? 'lg:grid-cols-[1.5fr_1fr]' : ''}`}
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-lg font-bold text-foreground">
              <span className="h-5 w-1 rounded-full bg-gold" aria-hidden />
              {title}
            </h2>
            <p className="mt-1 text-xs text-text-muted">
              {finished ? `${poolSize} tasks in the pool` : `${openNow} open of ${poolSize} tasks in the pool`}, {totalPlayers.toLocaleString()} player
              {totalPlayers === 1 ? '' : 's'} scoring
            </p>
          </div>
          {running && target !== null && (
            <Clock label={lifecycle === 'season' ? 'Season resets in' : 'Running for'} target={target} countUp={lifecycle === 'endless'} />
          )}
        </div>

        {running && lifecycle === 'season' && season && (
          <div className="mt-4">
            <div className="h-1.5 overflow-hidden rounded-full border border-card-border bg-brown-dark">
              <div className="h-full rounded-full bg-gold" style={{ width: `${Math.round((season.day / season.days) * 100)}%` }} />
            </div>
            <div className="mt-1.5 flex justify-between text-[11px] text-text-muted">
              <span>{season.label.split(' ')[0]} 1</span>
              <span>
                Day {season.day} of {season.days}
              </span>
              <span>Reset</span>
            </div>
          </div>
        )}

        <p className="mt-3 max-w-2xl text-xs leading-relaxed text-text-muted">
          {lifecycle === 'season' && season ? (
            finished ? (
              'This ladder has closed. These standings are final.'
            ) : (
              <>
                On <span className="font-semibold text-foreground">{formatUtcHint(season.resetAt)}</span> the season board goes back to zero and Season{' '}
                {season.number + 1} starts on the same task pool. All-time totals keep counting.
              </>
            )
          ) : lifecycle === 'endless' ? (
            <>
              {startDate && <>Running since {formatExactTime(Date.parse(startDate))}. </>}
              This ladder never resets, so every point ever earned still counts. The monthly and 7-day boards show who is moving now.
            </>
          ) : finished ? (
            'This ladder had a finish line, so there were no seasons and nothing to reset. These standings are final.'
          ) : (
            'This ladder has a finish line, so there are no seasons and nothing to reset. Final standings lock at the end.'
          )}
        </p>
      </div>

      {champion && (
        <div className="min-w-0 border-card-border max-lg:border-t max-lg:pt-4 lg:border-l lg:pl-8">
          <p className="text-xs text-text-muted">{finished ? 'Finished on top' : 'Holding the crown'}</p>
          <p className="mt-1 truncate text-lg font-bold text-gold-light">{champion.name}</p>
          <p className="text-xs text-text-muted">
            {Math.round(champion.points).toLocaleString()} pts from {champion.tasks} task{champion.tasks === 1 ? '' : 's'}
            {champion.heldDays > 0 && (
              <>
                , in front for {champion.heldDays} day{champion.heldDays === 1 ? '' : 's'}
              </>
            )}
          </p>
          <div className="mt-3 space-y-1 text-xs text-text-muted">
            {champion.streak > 1 && (
              <p>
                <span className="font-semibold text-foreground">{champion.streak} days</span> in a row with a claim
              </p>
            )}
            {chaser && (
              <p>
                <span className="font-semibold text-foreground">{chaser.name}</span> {chaser.behind > 0 ? `is ${chaser.behind.toLocaleString()} pts back` : 'is level on points'}
              </p>
            )}
            {!hasPrize && <p>No prize on this one: it is for the crown, the streak and a permanent line in the hall.</p>}
          </div>
        </div>
      )}
    </section>
  );
}

function Clock({ label, target, countUp }: { label: string; target: number; countUp: boolean }) {
  // Client-only, like EventHero: null until mounted, so the server and the first paint agree.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);
  const two = (n: number) => String(n).padStart(2, '0');
  let text = '\u00a0';
  if (now !== null) {
    const { days, hours, mins, secs } = parts(countUp ? now - target : target - now);
    text = days > 0 ? `${days}d ${two(hours)}h ${two(mins)}m` : `${two(hours)}h ${two(mins)}m ${two(secs)}s`;
  }
  return (
    <div className="shrink-0">
      <p className="text-xs text-text-muted">{label}</p>
      <p className="mt-0.5 font-mono text-xl font-bold leading-none tabular-nums text-foreground">{text}</p>
    </div>
  );
}
