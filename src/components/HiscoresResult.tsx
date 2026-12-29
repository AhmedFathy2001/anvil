import ClanLink from '@/components/ClanLink';
import { hiscoresHitHref, type HiscoresHit } from '@/components/useHiscoresLookup';

/** What a search shows under its Anvil results: the player on the hiscores, or where the lookup stands. */
export default function HiscoresResult({ looking, hit, busy, none }: { looking: boolean; hit: HiscoresHit | null; busy: boolean; none: string | null }) {
  if (hit) {
    return (
      <ClanLink href={hiscoresHitHref(hit)} className="flex items-center gap-3 px-3.5 py-2 transition-colors hover:bg-brown-light/40">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px]">{hit.rsn}</span>
          <span className="block truncate text-[11px] text-text-muted">Not on Anvil, found on the {hit.on ? `${hit.on} hiscores` : 'hiscores'}</span>
        </span>
        {hit.totalLevel > 0 && <span className="shrink-0 text-[11px] tabular-nums text-text-muted">Total {hit.totalLevel.toLocaleString('en-US')}</span>}
      </ClanLink>
    );
  }
  const text = looking ? 'Checking the hiscores…' : busy ? 'The hiscores aren’t answering right now. Try again in a moment.' : none;
  return text ? <p className="px-3.5 py-2.5 text-[12.5px] text-text-muted">{text}</p> : null;
}
