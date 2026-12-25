'use client';

import { pageButtons } from '@/lib/manageRoster';

/** Back, page numbers, Next. Draws nothing for a single page. */
export default function Pager({ page, pages, onPage, className = '' }: { page: number; pages: number; onPage: (page: number) => void; className?: string }) {
  if (pages <= 1) return null;
  const btn = 'inline-flex h-9 min-w-9 items-center justify-center rounded-lg border px-2.5 text-sm tabular-nums transition-colors disabled:opacity-40 max-md:h-11 max-md:min-w-11';
  const idle = 'border-card-border text-foreground enabled:hover:border-gold/40';
  return (
    <nav aria-label="Pages" className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} className={`${btn} ${idle}`}>
        Back
      </button>
      {pageButtons(page, pages).map((p, i) =>
        p === 0 ? (
          <span key={`gap-${i}`} aria-hidden className="px-0.5 text-text-muted">
            …
          </span>
        ) : (
          <button key={p} type="button" aria-label={`Page ${p}`} aria-current={p === page ? 'page' : undefined} onClick={() => onPage(p)} className={`${btn} ${p === page ? 'border-gold text-gold-light' : idle}`}>
            {p}
          </button>
        ),
      )}
      <button type="button" disabled={page >= pages} onClick={() => onPage(page + 1)} className={`${btn} ${idle}`}>
        Next
      </button>
    </nav>
  );
}
