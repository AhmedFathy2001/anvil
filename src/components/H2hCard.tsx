import ClanLink from '@/components/ClanLink';
import { SectionHead } from '@/components/character/arcade/parts';
import { h2hProfileCard } from '@/lib/h2h';

/**
 * The profile's head-to-head section (lib/h2h), in the profile's own look: its heading, then one tile
 * with the record set large. Server component. Draws nothing for a stranger's character with no public
 * results and no way to challenge it.
 */
export default async function H2hCard({ accountId, rsn, viewerPlayerId }: { accountId: number; rsn: string; viewerPlayerId: number | null }) {
  const card = await h2hProfileCard(accountId, viewerPlayerId).catch(() => null);
  if (!card) return null;
  const { wins, losses, ties } = card.record;
  const played = wins + losses + ties;
  if (!card.owner && played === 0 && !card.canChallenge) return null;

  const line = card.lastWin
    ? `Last win: vs ${card.lastWin.rsn}, ${card.lastWin.label}`
    : card.owner
      ? 'Challenge a friend: first to a drop, most kills or XP, or the best run in a set time.'
      : played === 0
        ? 'No public results yet. Just for bragging rights.'
        : 'Just for bragging rights.';
  const stats: [string, number, string][] = [
    ['Won', wins, '#3ecf62'],
    ['Lost', losses, '#cf4a3e'],
    ['Tied', ties, '#a89b86'],
  ];

  return (
    <section>
      <SectionHead title="Head-to-head" aside={played > 0 ? `${played} played` : undefined} />
      <div
        className="arc-rise relative flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-2xl border border-card-border bg-card-bg p-4 sm:p-5"
        style={{ background: 'linear-gradient(160deg, #e0aa1e1c, var(--card-bg) 55%)' }}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-6">
          {played > 0 && (
            <div className="flex gap-5">
              {stats.map(([label, n, color]) => (
                <div key={label}>
                  <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-text-muted">{label}</div>
                  <div className="mt-1 text-3xl font-black leading-none tabular-nums" style={{ color: n > 0 ? color : 'var(--text-muted)' }}>
                    {n}
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="min-w-0 max-w-md text-[13px] text-text-muted">{line}</p>
        </div>
        {card.owner ? (
          <ClanLink href="/challenges" className="rounded-lg border border-gold/40 px-3.5 py-2 text-sm font-semibold text-gold transition-colors hover:bg-gold/10">
            {card.pending > 0 ? `${card.pending} waiting on you →` : 'Your challenges →'}
          </ClanLink>
        ) : card.canChallenge ? (
          <ClanLink
            href={`/challenges?rsn=${encodeURIComponent(rsn)}`}
            className="rounded-lg bg-gold px-3.5 py-2 text-sm font-semibold text-brown-dark transition-colors hover:bg-gold-light"
          >
            Challenge {rsn}
          </ClanLink>
        ) : null}
      </div>
    </section>
  );
}
