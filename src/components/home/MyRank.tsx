'use client';

import { useEffect, useState } from 'react';

import { clanFetch } from '@/lib/clanFetch';

interface Need {
  text: string;
  met: boolean | null;
  have: number;
  need: number;
}
interface MyLadder {
  ladder: string;
  rsn: string;
  rank: string | null;
  next: string | null;
  standing: 'ready' | 'staff' | 'almost' | 'none';
  needs: Need[];
  keep: string[];
}

const STANDING: Record<MyLadder['standing'], string> = {
  ready: 'You meet everything. Staff look at it on review day.',
  staff: 'Everything else is done. A staff member checks the rest.',
  almost: 'Nearly there.',
  none: '',
};

/** The member's own rank progress on the clan home: what the next rank needs, ticked off. */
export default function MyRank() {
  const [ladders, setLadders] = useState<MyLadder[] | null>(null);
  useEffect(() => {
    let live = true;
    clanFetch('/api/ranks/me')
      .then((r) => (r.ok ? (r.json() as Promise<{ ladders: MyLadder[] }>) : null))
      .then((d) => {
        if (live && d) setLadders(d.ladders);
      })
      .catch(() => null);
    return () => {
      live = false;
    };
  }, []);
  if (!ladders?.length) return null;
  const many = new Set(ladders.map((l) => l.rsn)).size > 1;

  return (
    <section className="mb-9">
      <div className="mb-3.5 flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2.5 text-[17px] font-semibold">
          <span className="molten h-5 w-1 shrink-0 rounded-sm" />
          Your rank
        </h2>
        <span className="text-xs text-text-muted">only you see this</span>
      </div>
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        {ladders.map((l) => {
          const done = l.needs.filter((n) => n.met === true).length;
          return (
            <div key={`${l.ladder}|${l.rsn}`} className={`rounded-xl border bg-card-bg p-5 ${l.standing === 'ready' ? 'border-gold/40' : 'border-card-border'}`}>
              <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-text-muted">
                {l.ladder}
                {many ? `, ${l.rsn}` : ''}
              </span>
              <h3 className="mt-1.5 text-lg font-extrabold">
                {l.next ? (
                  <>
                    {l.rank ?? 'No rank yet'} <span className="text-text-muted">to</span> {l.next}
                  </>
                ) : (
                  l.rank
                )}
              </h3>
              {l.next && (
                <p className="mt-0.5 text-[12.5px] text-text-muted">
                  {done} of {l.needs.length} done. {STANDING[l.standing]}
                </p>
              )}
              {l.needs.length > 0 && (
                <ul className="mt-3 space-y-1.5 text-sm">
                  {l.needs.map((n, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className={`mt-0.5 inline-block h-4 w-4 shrink-0 rounded-full border text-center text-[10px] leading-[14px] ${n.met === true ? 'border-green-500 bg-green-500/20 text-green-400' : n.met === null ? 'border-gold/50 text-gold' : 'border-card-border'}`}>
                        {n.met === true ? '✓' : n.met === null ? '?' : ''}
                      </span>
                      <span className={n.met === true ? 'text-text-muted line-through decoration-text-muted/40' : ''}>
                        {n.text}
                        {n.met === false && n.need > 1 && n.have > 0 && <span className="ml-1 text-xs text-text-muted">({n.have.toLocaleString('en')} now)</span>}
                        {n.met === null && <span className="ml-1 text-xs text-text-muted">(staff check)</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {l.keep.length > 0 && (
                <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
                  To keep {l.rank}: {l.keep.join(', ')}. Checked on review day.
                </p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
