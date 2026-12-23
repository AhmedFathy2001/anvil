'use client';

import ClanLink from '@/components/ClanLink';
import type { NeedsALookItem } from '@/lib/needsALook';

/**
 * Manage's "Needs a look" bar (lib/needsALook): while the event runs, one row of what a host has to
 * deal with, each a link to where it's dealt with. Nothing waiting: one quiet line, so the bar's
 * absence never reads as "didn't load".
 */
export default function NeedsALookBar({
  items,
  creditChecks,
  broken,
}: {
  items: NeedsALookItem[];
  creditChecks: number;
  /** Tiles that can't complete as set up: the chip opens their list under the bar (./LiveFixPanel). */
  broken?: { count: number; open: boolean; onToggle: () => void };
}) {
  const all: NeedsALookItem[] = [...items];
  // Counted on the page by the integrity panel, under the board: the link jumps to it.
  if (creditChecks > 0) {
    all.splice(all[0]?.urgent ? 1 : 0, 0, {
      key: 'credits',
      count: creditChecks,
      label: `${creditChecks} ${creditChecks === 1 ? 'credit or player' : 'credits and players'} to check`,
      href: '#credit-checks',
    });
  }
  if (all.length === 0 && !broken?.count) {
    return (
      <p className="flex items-center gap-2 text-sm text-text-muted">
        <span className="h-1.5 w-1.5 rounded-full bg-accent-green" aria-hidden />
        Nothing needs a look right now.
      </p>
    );
  }
  return (
    <section aria-label="Needs a look" className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/[0.06] px-4 py-3">
      <span className="mr-1 text-sm font-semibold text-amber-200">Needs a look</span>
      {!!broken?.count && (
        <button
          type="button"
          onClick={broken.onToggle}
          aria-expanded={broken.open}
          className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-card-border bg-card-bg px-3 text-sm text-foreground transition-colors hover:border-gold/40"
        >
          {broken.count === 1 ? "1 tile can't complete" : `${broken.count} tiles can't complete`}
          <span className="text-text-muted">{broken.open ? 'Hide' : 'Show'}</span>
        </button>
      )}
      {all.map((i) => {
        const cls = `inline-flex min-h-9 items-center gap-2 rounded-lg border px-3 text-sm transition-colors ${
          i.urgent ? 'border-red-400/40 bg-red-500/10 text-red-200 hover:bg-red-500/20' : 'border-card-border bg-card-bg text-foreground hover:border-gold/40'
        }`;
        return i.href.startsWith('#') ? (
          // The integrity panel on this same page, not a clan route.
          <a key={i.key} href="#credit-checks" title={i.detail} className={cls}>
            {i.label}
          </a>
        ) : (
          <ClanLink key={i.key} href={i.href} prefetch={false} title={i.detail} className={cls}>
            {i.label}
          </ClanLink>
        );
      })}
    </section>
  );
}
