import AccountBadge from '@/app/members/AccountBadge';
import ClanLink from '@/components/ClanLink';
import { rosterTypeLabel } from '@/lib/accountType';

/** One character from /api/players/search. */
export interface PlayerHit {
  rsn: string;
  overallXp: number | null;
  clanName: string | null;
  /** lib/accountType RosterType, when anything has said. */
  type?: string | null;
  /** The goals board they chose to show on Anvil (lib/goalListing). */
  boardId?: number | null;
}

function compact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}b`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}m`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
  return String(n);
}

/** A player in a search's results: the row opens their profile, and their listed goals board has its own link. */
export default function PlayerHitRow({ hit, xp = false }: { hit: PlayerHit; xp?: boolean }) {
  const type = hit.type && hit.type !== 'normal' ? rosterTypeLabel(hit.type) : null;
  const under = [type, hit.clanName].filter(Boolean).join(', ');
  return (
    <div className="flex items-center transition-colors hover:bg-brown-light/40">
      <ClanLink href={`/p/${encodeURIComponent(hit.rsn)}`} className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-2">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[13.5px]">
            <AccountBadge type={hit.type} />
            <span className="truncate">{hit.rsn}</span>
          </span>
          {under && <span className="block truncate text-[11px] text-text-muted">{under}</span>}
        </span>
        {xp && hit.overallXp != null && <span className="shrink-0 font-mono text-[11px] tabular-nums text-text-dim">{compact(hit.overallXp)}</span>}
      </ClanLink>
      {hit.boardId != null && (
        <ClanLink href={`/goals/${hit.boardId}`} /* clan-prefix: platform -- goals boards live on the apex */ className="mr-2 shrink-0 rounded-md border border-card-border px-2 py-1 text-xs text-text-muted hover:border-gold/50 hover:text-gold">
          Goals
        </ClanLink>
      )}
    </div>
  );
}
