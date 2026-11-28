'use client';

import { useMemo, useState } from 'react';

import { filterHits, type CompareHit, type HitKind } from '@/lib/compareSearch';
import { SIDE, leadClass } from './CompareParts';

const KINDS: { id: HitKind | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'page', label: 'Log pages' },
  { id: 'pb', label: 'Best times' },
  { id: 'boss', label: 'Bosses' },
  { id: 'skill', label: 'Skills' },
  { id: 'item', label: 'Items' },
];

const KIND_LABEL: Record<HitKind, string> = { page: 'Log page', pb: 'Best time', boss: 'Boss', skill: 'Skill', item: 'Item' };

/**
 * One box over everything both players have: type "cox" and the raid's log page, its kill count and
 * its best times line up together, each a mirrored row that opens to the detail (a page's slots, a
 * time's team sizes). The tables below stay as they are; this is the way in for someone who came
 * with a question.
 */
export default function CompareSearch({ hits, nameA, nameB, itemPrefix }: { hits: CompareHit[]; nameA: string; nameB: string; itemPrefix: string }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<HitKind | 'all'>('all');
  const [open, setOpen] = useState<string | null>(null);

  const matched = useMemo(() => filterHits(hits, query), [hits, query]);
  const shown = kind === 'all' ? matched : matched.filter((h) => h.kind === kind);
  const counts = useMemo(() => {
    const c = new Map<string, number>([['all', matched.length]]);
    for (const h of matched) c.set(h.kind, (c.get(h.kind) ?? 0) + 1);
    return c;
  }, [matched]);

  // With nothing typed: the closest races on the log, worth a look.
  const ideas = useMemo(
    () =>
      hits
        .filter((h) => h.kind === 'page' && h.barA > 0 && h.barB > 0 && h.leader !== 'tie')
        .sort((x, y) => Math.abs(x.barA - x.barB) - Math.abs(y.barA - y.barB))
        .slice(0, 4),
    [hits],
  );

  const go = (text: string, key?: string) => {
    setQuery(text);
    setKind('all');
    setOpen(key ?? null);
  };

  return (
    <section className="mt-8">
      <div className="sticky top-0 z-10 -mx-1 bg-background px-1 pb-2 pt-1">
        <label htmlFor="compare-search" className="sr-only">
          Search both players
        </label>
        <div className="flex items-center gap-2 rounded-xl border border-card-border bg-card-bg px-3 focus-within:border-gold">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-text-muted" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            id="compare-search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(null);
            }}
            placeholder="Search a log page, boss, best time, skill or item"
            autoComplete="off"
            className="h-11 min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-text-dim focus:outline-none"
          />
          {query && (
            <button type="button" onClick={() => go('')} className="h-9 px-2 text-xs text-text-muted hover:text-foreground">
              Clear
            </button>
          )}
        </div>
        {query && (
          <div className="mt-2 flex flex-wrap gap-1.5" role="tablist" aria-label="Show">
            {KINDS.filter((k) => k.id === 'all' || counts.get(k.id)).map((k) => (
              <button
                key={k.id}
                type="button"
                role="tab"
                aria-selected={kind === k.id}
                onClick={() => setKind(k.id)}
                className={`rounded-full border px-3 py-1 text-xs ${
                  kind === k.id ? 'border-gold bg-gold/15 text-gold' : 'border-card-border bg-card-bg text-text-muted hover:text-foreground'
                }`}
              >
                {k.label} <span className="tabular-nums opacity-70">{counts.get(k.id) ?? 0}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {!query && ideas.length > 0 && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-text-muted">
          <span>Closest on the log:</span>
          {ideas.map((h) => (
            <button
              key={h.key}
              type="button"
              onClick={() => go(h.name.toLowerCase(), h.key)}
              className="rounded-full border border-card-border bg-card-bg px-3 py-1 text-foreground hover:border-gold"
            >
              {h.name} <span className="font-mono text-text-muted">{h.a} vs {h.b}</span>
            </button>
          ))}
        </div>
      )}

      {query && (
        <div className="mt-2 rounded-xl border border-card-border bg-card-bg py-2">
          {shown.length === 0 ? (
            <p className="px-5 py-3 text-sm text-text-muted">
              Nothing {nameA} or {nameB} has matches &ldquo;{query}&rdquo;.
            </p>
          ) : (
            shown.slice(0, 60).map((h) => <HitRow key={h.key} hit={h} open={open === h.key} onToggle={() => setOpen(open === h.key ? null : h.key)} nameA={nameA} nameB={nameB} itemPrefix={itemPrefix} />)
          )}
          {shown.length > 60 && <p className="px-5 pt-2 text-xs text-text-dim">{shown.length - 60} more: type a little more to narrow it.</p>}
        </div>
      )}
    </section>
  );
}

function HitRow({ hit: h, open, onToggle, nameA, nameB, itemPrefix }: { hit: CompareHit; open: boolean; onToggle: () => void; nameA: string; nameB: string; itemPrefix: string }) {
  const opens = !!(h.slots?.length || h.sizes?.length);
  const row = (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(9rem,15rem)_minmax(0,1fr)] items-center gap-3 px-3 py-1.5 sm:px-4">
      <div className="flex items-center justify-end gap-2">
        <span className={`shrink-0 font-mono text-sm tabular-nums ${leadClass('a', h.leader)}`}>{h.a}</span>
        <div className="flex h-2 w-full max-w-[14rem] justify-end overflow-hidden rounded-l-full bg-brown-light/40" aria-hidden>
          <div className={`h-full ${SIDE.a.bg} ${h.leader === 'a' ? '' : 'opacity-40'}`} style={{ width: `${h.barA ? Math.max(2, h.barA) : 0}%` }} />
        </div>
      </div>
      <div className="flex min-w-0 items-center justify-center gap-2 text-center text-sm">
        {h.icon ? (
          // eslint-disable-next-line @next/next/no-img-element -- remote game sprites, tiny and cached
          <img src={h.icon} alt="" width={20} height={20} loading="lazy" className="h-5 w-5 shrink-0 object-contain [image-rendering:pixelated]" />
        ) : (
          <span className="h-5 w-5 shrink-0" />
        )}
        <span className="min-w-0 leading-tight">
          <span className="block truncate">
            {h.name}
            {opens && <span className={`ml-1 inline-block text-text-dim transition-transform ${open ? 'rotate-90' : ''}`}>›</span>}
          </span>
          <span className="block truncate text-[11px] text-text-dim">
            {KIND_LABEL[h.kind]}
            {h.sub && h.sub !== 'collection log' && h.sub !== 'best time' && h.sub !== 'kill count' ? `, ${h.sub}` : ''}
          </span>
        </span>
      </div>
      <div className="flex items-center gap-2">
        <div className="flex h-2 w-full max-w-[14rem] overflow-hidden rounded-r-full bg-brown-light/40" aria-hidden>
          <div className={`h-full ${SIDE.b.bg} ${h.leader === 'b' ? '' : 'opacity-40'}`} style={{ width: `${h.barB ? Math.max(2, h.barB) : 0}%` }} />
        </div>
        <span className={`shrink-0 font-mono text-sm tabular-nums ${leadClass('b', h.leader)}`}>{h.b}</span>
      </div>
    </div>
  );
  if (!opens) return row;
  return (
    <div>
      <button type="button" onClick={onToggle} aria-expanded={open} className="block w-full text-left hover:bg-gold/5">
        {row}
      </button>
      {open && h.slots && (
        <div className="flex flex-wrap justify-center gap-1.5 px-4 pb-4 pt-2">
          {h.slots.map((s) => (
            <span
              key={s.id}
              title={`${s.name}: ${s.who === 'both' ? 'both have it' : s.who === 'none' ? 'neither has it' : `only ${s.who === 'a' ? nameA : nameB}`}`}
              className={`flex h-10 w-10 items-center justify-center rounded-md border-2 ${
                s.who === 'both'
                  ? 'border-card-border bg-brown-light/40'
                  : s.who === 'a'
                    ? 'border-gold bg-gold/10'
                    : s.who === 'b'
                      ? 'border-[#8fb4d4] bg-[#8fb4d4]/10'
                      : 'border-transparent bg-brown-dark/40 opacity-30'
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- remote game sprites, tiny and cached */}
              <img src={`${itemPrefix}${s.id}.png`} alt="" loading="lazy" className="max-h-8 max-w-8 object-contain [image-rendering:pixelated]" />
            </span>
          ))}
        </div>
      )}
      {open && h.sizes && (
        <div className="px-4 pb-3 pt-1">
          {h.sizes.map((z) => (
            <div key={z.team} className="grid grid-cols-[minmax(0,1fr)_minmax(9rem,15rem)_minmax(0,1fr)] gap-3 py-0.5 text-xs">
              <span className={`text-right font-mono tabular-nums ${SIDE.a.text}`}>{z.a}</span>
              <span className="text-center text-text-dim">{z.team}</span>
              <span className={`font-mono tabular-nums ${SIDE.b.text}`}>{z.b}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
