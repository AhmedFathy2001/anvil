'use client';

import { Fragment, useMemo, useState, type ReactNode } from 'react';

import Input from '@/components/Input';
import { CROWD_MIN, STANDINGS_PAGE_SIZE, standingsPage, standingsWindow } from '@/lib/standingsWindow';

/**
 * A list of teams or players that may hold hundreds: a solo race, a streamer's event. A short one is
 * drawn whole. Past CROWD_MIN rows it is cut to the top few, then the viewer's own rows with a couple
 * either side, with the whole list a page at a time behind "View all", searchable by name.
 *
 * `render` draws a run of rows, so a board keeps its own look (cards, a table, a cut line).
 */
export default function CrowdList<T>({
  rows,
  isMine = () => false,
  namesOf,
  render,
  noun,
  always = false,
  browse = false,
  inCard = false,
  keep,
  mineMoreWords,
  note,
}: {
  /** Best first, ranks already worked out. */
  rows: T[];
  isMine?: (row: T) => boolean;
  /** The names a search matches: a team's own, and its members' when known. */
  namesOf: (row: T) => string | string[];
  render: (rows: T[]) => ReactNode;
  /** "players", "teams", "fleets". */
  noun: string;
  /** Cut even a short list (the ranked list does; it is one line per entrant from the start). */
  always?: boolean;
  /** Staff lists and tables, where any row is as likely as the next: search and pages from the start. */
  browse?: boolean;
  /** The list runs edge to edge in a card, so the search and the pager bring their own padding. */
  inCard?: boolean;
  /** Rows that always show, by index: either side of elimination's red line. */
  keep?: number[];
  /** "of your accounts": the viewer has more rows than are drawn. */
  mineMoreWords?: string;
  /** One line under the cut list. */
  note?: ReactNode;
}) {
  const keepKey = keep?.join(',') ?? '';
  const cut = useMemo(
    () => standingsWindow(rows, isMine, { keep: keepKey ? keepKey.split(',').map(Number) : [] }),
    [rows, isMine, keepKey],
  );
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  if (browse ? rows.length <= STANDINGS_PAGE_SIZE : cut.complete || (!always && rows.length <= CROWD_MIN)) return <>{render(rows)}{note}</>;
  const paged = standingsPage(rows, namesOf, { page, query, pageSize: STANDINGS_PAGE_SIZE });
  const pageButton =
    'min-h-11 rounded-lg border border-card-border px-3 transition-colors hover:border-gold/50 hover:text-gold disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-9';

  const full = (
    <div>
      <Input
        type="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setPage(1);
        }}
        placeholder="Search by name"
        aria-label={`Search ${noun} by name`}
        className={inCard ? 'm-3 w-[calc(100%-1.5rem)]' : 'mb-2'}
      />
      {paged.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-card-border px-4 py-6 text-center text-xs text-text-muted">
          No {noun} match &quot;{query.trim()}&quot;.
        </p>
      ) : (
        render(paged.rows)
      )}
      <div className={`mt-2 flex items-center justify-between gap-3 text-xs text-text-muted ${inCard ? 'px-3 pb-3' : ''}`}>
        <button type="button" onClick={() => setPage(paged.page - 1)} disabled={paged.page <= 1} className={pageButton}>
          ‹ Prev
        </button>
        <span className="text-center">
          Page {paged.page} of {paged.pages}
          {query.trim() ? `, ${paged.matched.toLocaleString()} match${paged.matched === 1 ? '' : 'es'}` : ''}
        </span>
        <button type="button" onClick={() => setPage(paged.page + 1)} disabled={paged.page >= paged.pages} className={pageButton}>
          Next ›
        </button>
      </div>
    </div>
  );
  if (browse) return <>{full}{note}</>;

  return (
    <div>
      {cut.parts.map((part, i) =>
        part.kind === 'gap' ? (
          <button
            key={`gap-${i}`}
            type="button"
            onClick={() => setShowAll(true)}
            className="my-1 block min-h-9 w-full rounded-lg bg-brown-dark/40 px-3 text-center text-[11px] text-text-muted transition-colors hover:text-gold"
          >
            {part.skipped.toLocaleString()} more
          </button>
        ) : (
          <Fragment key={`rows-${i}`}>{render(part.rows)}</Fragment>
        ),
      )}
      {note}
      {cut.mineMore > 0 && mineMoreWords && (
        <p className="mt-1.5 text-[11px] text-text-muted">+{cut.mineMore} more {mineMoreWords}. Find them under View all.</p>
      )}
      <button
        type="button"
        onClick={() => setShowAll((v) => !v)}
        aria-expanded={showAll}
        className="mt-3 min-h-11 rounded-lg border border-card-border px-3 text-xs text-text-muted transition-colors hover:border-gold/50 hover:text-gold sm:min-h-9"
      >
        {showAll ? 'Hide the full list' : `View all ${rows.length.toLocaleString()} ${noun}`}
      </button>
      {showAll && <div className="mt-3">{full}</div>}
    </div>
  );
}
