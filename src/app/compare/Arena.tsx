'use client';

import { useState, type ReactNode } from 'react';

import type { MatchResult, RoundKey } from '@/lib/compareMatch';
import { SIDE } from './CompareParts';
import { Crown } from './Crown';

/**
 * The match as one arena card: the scoreline, then each round as a tug of war (the bar splits by
 * how many of that round each side took, the winner's end crowned). A round opens its board below,
 * one at a time, so the page reads as four fights rather than four tables.
 */
export default function Arena({
  match,
  names,
  tape,
  panels,
  initial,
}: {
  match: MatchResult;
  names: { a: string; b: string };
  /** The headline numbers, drawn small under the rounds. */
  tape: ReactNode;
  panels: Partial<Record<RoundKey, ReactNode>>;
  initial: RoundKey;
}) {
  const [on, setOn] = useState<RoundKey>(initial);
  const verdict =
    match.winner === 'a'
      ? `${names.a} takes it`
      : match.winner === 'b'
        ? `${names.b} takes it`
        : match.winner === 'tie'
          ? 'All square'
          : 'Nothing to settle yet';

  return (
    <>
      <section className="relative overflow-hidden rounded-2xl border border-card-border bg-card-bg">
        {/* Each corner glows its side's colour; the winner's burns brighter. */}
        <div
          className={`pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-gold blur-3xl ${match.winner === 'a' ? 'opacity-25' : 'opacity-10'}`}
          aria-hidden
        />
        <div
          className={`pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#8fb4d4] blur-3xl ${match.winner === 'b' ? 'opacity-25' : 'opacity-10'}`}
          aria-hidden
        />

        <div className="relative px-4 pb-2 pt-6 text-center sm:px-8">
          <div className="text-[11px] uppercase tracking-[0.35em] text-text-dim">Best of {match.rounds.length}</div>
          <div className="fh-slam mt-1 flex items-center justify-center gap-5 font-mono text-6xl font-bold tabular-nums sm:text-7xl">
            <span className={match.winner === 'a' ? SIDE.a.text : 'text-text-muted'}>{match.a}</span>
            <span className="text-3xl text-text-dim">:</span>
            <span className={match.winner === 'b' ? SIDE.b.text : 'text-text-muted'}>{match.b}</span>
          </div>
          <div
            className={`mt-1 text-sm font-semibold uppercase tracking-widest ${
              match.winner === 'a' ? SIDE.a.text : match.winner === 'b' ? SIDE.b.text : 'text-text-muted'
            }`}
          >
            {match.winner === 'a' || match.winner === 'b' ? <Crown /> : null}
            {verdict}
          </div>
        </div>

        <div className="relative grid gap-1.5 px-3 py-4 sm:px-6" role="tablist" aria-label="Rounds">
          {match.rounds.map((r, i) => {
            const active = on === r.key;
            const empty = !panels[r.key];
            const total = r.a + r.b;
            const pa = total > 0 ? (r.a / total) * 100 : 50;
            return (
              <button
                key={r.key}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={empty}
                onClick={() => setOn(r.key)}
                className={`group rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-40 ${
                  active ? 'border-gold/60 bg-brown-dark/60' : 'border-transparent hover:border-card-border hover:bg-brown-dark/30'
                }`}
              >
                <div className="grid grid-cols-[3rem_1fr_3rem] items-center gap-2">
                  <span className={`text-right font-mono text-xl tabular-nums ${r.winner === 'a' ? `${SIDE.a.text} font-bold` : 'text-text-muted'}`}>{r.a}</span>
                  <span className="text-center">
                    <span className="text-[10px] uppercase tracking-[0.25em] text-text-dim">Round {i + 1}</span>
                    <span className="ml-2 text-sm font-semibold">{r.label}</span>
                    {r.winner === 'tie' && <span className="ml-2 text-[10px] uppercase tracking-widest text-text-dim">Draw</span>}
                  </span>
                  <span className={`font-mono text-xl tabular-nums ${r.winner === 'b' ? `${SIDE.b.text} font-bold` : 'text-text-muted'}`}>{r.b}</span>
                </div>
                {/* The rope: gold pulls from the left, steel from the right, the notch marks even. */}
                <div className="relative mt-2 flex h-2.5 overflow-hidden rounded-full bg-brown-light/40">
                  <div className={`arena-pull-a h-full ${SIDE.a.bg} ${r.winner === 'a' ? '' : 'opacity-50'}`} style={{ width: `${pa}%`, animationDelay: `${150 + i * 120}ms` }} />
                  <div className={`arena-pull-b h-full ${SIDE.b.bg} ${r.winner === 'b' ? '' : 'opacity-50'}`} style={{ width: `${100 - pa}%`, animationDelay: `${150 + i * 120}ms` }} />
                  <div className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-background/80" aria-hidden />
                </div>
                <div className="mt-1 flex justify-between text-[10px] uppercase tracking-widest">
                  <span className={r.winner === 'a' ? SIDE.a.text : 'invisible'}>
                    <Crown className="!mx-0 !h-3 !w-3" /> {names.a}
                  </span>
                  <span className={active ? 'text-gold' : 'text-text-dim opacity-0 group-hover:opacity-100'}>{active ? 'Showing below' : 'Open'}</span>
                  <span className={r.winner === 'b' ? SIDE.b.text : 'invisible'}>
                    {names.b} <Crown className="!mx-0 !h-3 !w-3" />
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        <div className="relative border-t border-card-border/70 bg-brown-dark/30">{tape}</div>
      </section>

      <div className="mt-6" role="tabpanel">
        {panels[on]}
      </div>
    </>
  );
}
