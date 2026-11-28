'use client';

import { useState, type ReactNode } from 'react';

import type { Round, RoundKey } from '@/lib/compareMatch';
import { SIDE } from './CompareParts';

/**
 * The four rounds as the way into the detail: each card is a round's score with a crown on its
 * winner, and opens that round's table below, one at a time, instead of one long page of tables.
 */
export default function RoundTabs({ rounds, panels, initial }: { rounds: Round[]; panels: Partial<Record<RoundKey, ReactNode>>; initial: RoundKey }) {
  const [on, setOn] = useState<RoundKey>(initial);
  return (
    <section className="mt-8">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="tablist" aria-label="Rounds">
        {rounds.map((r, i) => {
          const active = on === r.key;
          const empty = !panels[r.key];
          return (
            <button
              key={r.key}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={empty}
              onClick={() => setOn(r.key)}
              className={`relative rounded-xl border px-3 py-3 text-left transition-colors disabled:opacity-40 ${
                active ? 'border-gold bg-gold/10' : 'border-card-border bg-card-bg hover:border-gold/50'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] uppercase tracking-widest text-text-dim">
                <span>Round {i + 1}</span>
                {r.winner === 'tie' && <span>Draw</span>}
              </div>
              <div className="mt-0.5 text-sm font-semibold">{r.label}</div>
              <div className="mt-1.5 flex items-center gap-2 font-mono text-lg tabular-nums">
                <span className={r.winner === 'a' ? `${SIDE.a.text} font-bold` : 'text-text-muted'}>
                  {r.winner === 'a' && <Crown />}
                  {r.a}
                </span>
                <span className="text-xs text-text-dim">:</span>
                <span className={r.winner === 'b' ? `${SIDE.b.text} font-bold` : 'text-text-muted'}>
                  {r.b}
                  {r.winner === 'b' && <Crown />}
                </span>
              </div>
            </button>
          );
        })}
      </div>
      <div className="mt-6" role="tabpanel">
        {panels[on]}
      </div>
    </section>
  );
}

export function Crown({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" className={`mx-1 inline-block -translate-y-0.5 ${className}`} fill="currentColor" aria-label="won">
      <path d="M3 7l4.5 4L12 4l4.5 7L21 7l-2 12H5L3 7z" />
    </svg>
  );
}
