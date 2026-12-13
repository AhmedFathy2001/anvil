import ClanLink from '@/components/ClanLink';
import type { BroadcastEntry } from '@/lib/broadcast';

/**
 * Live now's "Events on now": events and competitions with players streaming, each opening its
 * broadcast page (lib/broadcast liveBroadcasts lists only the ones this viewer may see). Nothing when none.
 */
export default function LiveBroadcastList({ list, compact = false }: { list: readonly BroadcastEntry[]; compact?: boolean }) {
  if (!list.length) return null;
  return (
    <section className={compact ? 'p-3' : 'mb-6'} aria-label={compact ? 'Their event boards' : 'Events on now'} data-testid={compact ? 'live-boards' : 'live-broadcasts'}>
      {compact ? (
        <p className="mb-2 text-xs text-text-muted">Events they are playing in. Each board shows every team, held to their stream delays.</p>
      ) : (
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
          <span className="h-4 w-1 rounded-full bg-gold" />
          Events on now
        </h2>
      )}
      <ul className={compact ? 'grid gap-2' : 'grid gap-2 sm:grid-cols-2 lg:grid-cols-3'}>
        {list.map((b) => (
          <li key={b.path}>
            <ClanLink href={b.path} className="flex items-center gap-3 rounded-xl border border-card-border bg-card-bg px-3.5 py-3 transition-colors hover:border-gold/50">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{b.name}</span>
                <span className="block truncate text-xs text-text-muted">
                  {b.clanName ? `${b.clanName}, ` : ''}
                  {b.streams === 1 ? '1 player streaming' : `${b.streams} players streaming`}
                </span>
              </span>
              <span className="shrink-0 text-xs font-semibold text-gold">{compact ? 'Board' : 'Watch'}</span>
            </ClanLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
