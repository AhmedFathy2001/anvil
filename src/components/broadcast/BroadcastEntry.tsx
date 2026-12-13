import ClanLink from '@/components/ClanLink';
import BetaTag from '@/components/BetaTag';

/**
 * "Watch the broadcast": the way into an event's or competition's broadcast page (components/broadcast
 * BroadcastView) from its own page, shown while at least one of its players streams where this viewer
 * may watch. The caller counts (lib/broadcast streamCountFor) behind the recording switch.
 */
export default function BroadcastEntry({ href, streams, className = '' }: { href: string; streams: number; className?: string }) {
  if (streams < 1) return null;
  return (
    <ClanLink
      href={href}
      className={`flex items-center gap-3 rounded-xl border border-gold/40 bg-gold/[0.06] px-4 py-3 transition-colors hover:border-gold/70 hover:bg-gold/10 ${className}`}
      data-testid="broadcast-entry"
    >
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded bg-accent-red px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-white">
        <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
        Live
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">Watch the broadcast</span>
        <span className="block text-xs text-text-muted">
          {streams === 1 ? '1 player streaming' : `${streams} players streaming`}, with the board beside them
        </span>
      </span>
      <BetaTag />
    </ClanLink>
  );
}
