import ClanLink from '@/components/ClanLink';
import { livePath } from '@/lib/liveViewerRules';
import { liveNow, type LiveNow as LiveNowRow } from '@/lib/liveStream';
import { delayLabel } from '@/lib/liveStreamRules';
import { recordingOn } from '@/lib/recordingSwitch';

/**
 * "Spectate now" (lib/spectateRules): the Anvil plugin's live views running of a clan (its home), a character (its profile) or an event's
 * players (its page), linking to their watch pages. Only streams that may be listed there
 * (lib/liveStream liveNow): public ones, and a clan's own to people inside it. Nothing when none.
 */
export default async function LiveStreams({ where, place, title = 'Spectate now', className = '' }: { where: { clanId?: number; accountIds?: number[]; eventId?: number }; place: { clanId: number | null; insider: boolean }; title?: string; className?: string }) {
  // The recording module is off for this viewer (lib/recordingSwitch): nothing to watch.
  if (!(await recordingOn().catch(() => false))) return null;
  let rows: LiveNowRow[] = [];
  try {
    rows = await liveNow(where, place);
  } catch (e) {
    console.error('[live-now]', e);
  }
  if (!rows.length) return null;
  return (
    <section className={`rounded-xl border border-card-border bg-card-bg p-3 ${className}`} aria-label={title} data-testid="live-streams">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
        <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-accent-red" />
        {title}
        <ClanLink href="/live" className="ml-auto text-xs font-normal text-gold hover:underline">
          Live now
        </ClanLink>
      </h2>
      <ul className="flex flex-wrap gap-2">
        {rows.map((r) => (
          <li key={r.key}>
            <ClanLink href={livePath(r)} className="inline-flex items-center gap-2 rounded-lg border border-card-border bg-black/20 px-3 py-1.5 text-sm hover:border-gold/50 hover:text-gold">
              <span className="font-semibold">{r.rsn}</span>
              <span className="text-xs text-text-muted">{r.visibility === 'clan' ? `Clan only, ${delayLabel(Math.round(r.delayMs / 1000)).toLowerCase()}` : delayLabel(Math.round(r.delayMs / 1000))}</span>
            </ClanLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
