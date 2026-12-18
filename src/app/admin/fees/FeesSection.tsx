import { getClanFeatures } from '@/lib/clanFeatures';
import { requireClan } from '@/lib/clanContext';
import ClanLink from '@/components/ClanLink';
import { verifyFeeCollector } from '@/lib/auth';
import { formatGp } from '@/lib/adminEventsFormat';
import { loadFeeBoards } from '@/lib/feeBoards';
import FeesBoardList from './FeesBoardList';

/**
 * Where the money is, across every board.
 *
 * The standalone fee queue was retired when fees moved onto each event's Sign-ups tab — and this
 * route became a redirect to the events list. That left the dashboard's own "Fees to collect →"
 * pointing at a page of boards with no fee information on it, so the one question it raised ("which
 * board, and what do I do about it?") had no answer anywhere. On a two-month-old bingo that meant
 * opening events one at a time looking for the one still holding fees.
 *
 * So it's a page again, but a different one: not a list of fees, a list of BOARDS that still owe
 * something, each with the two things you can do about it — open its Sign-ups tab, or (once the
 * event is over) close its ledger out in one action.
 */
export default async function FeesSection() {
  // Treasurer or admin, as collecting on its API is (verifyFeeCollector) — a moderator cannot act on
  // anything here, so the page is not theirs either. Same gate as the coffer.
  const session = await verifyFeeCollector();
  if (!session) return null;

  // Resolved before the ledger query, which is now scoped by it.
  const clan = await requireClan();
  if (!(await getClanFeatures(clan.id)).on('fees')) return null;

  const { boards, competitions, required } = await loadFeeBoards(clan.id);

  return (
    <div>
      <h2 className="text-lg font-semibold mb-1 flex items-center gap-2">
        <span className="w-1 h-5 bg-gold rounded-full" />
        Entry fees
      </h2>
      <p className="text-sm text-text-muted mb-5">
        Every board still holding money, and what to do about it. Collecting happens on a board&apos;s
        own Sign-ups tab — this is the list that says which board to open.
      </p>

      <div className="mb-5 rounded-xl border border-card-border bg-card-bg px-4 py-3 text-sm flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-text-muted">Settling a paid fee takes</span>
        <span className="font-semibold text-foreground">
          {required === 0
            ? 'no second signature'
            : `${required} confirmation${required === 1 ? '' : 's'}`}
        </span>
        <span className="text-text-muted">
          {required === 0
            ? ': marking a fee paid settles it outright.'
            : ', from someone other than whoever collected it.'}
        </span>
        <ClanLink
          href="/admin/rules#fees"
          className="ml-auto text-xs font-medium text-gold hover:underline underline-offset-2"
        >
          Change this →
        </ClanLink>
      </div>

      <FeesBoardList boards={boards} viewerRole={session.role} />

      {competitions.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold">
            <span className="h-5 w-1 rounded-full bg-gold" />
            Competition entry fees
          </h2>
          <p className="mb-3 text-sm text-text-muted">Competitions people signed up for with an entry fee. Open one to mark fees collected, confirm them or remind who owes.</p>
          <ul className="space-y-2">
            {competitions.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-card-border bg-card-bg px-4 py-3">
                <div className="min-w-0">
                  <span className="font-medium">{c.title}</span>
                  <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] ${c.status === 'completed' ? 'bg-card-border/70 text-text-muted' : c.status === 'active' ? 'bg-accent-green/15 text-accent-green-light' : 'bg-gold/10 text-gold'}`}>
                    {c.status === 'completed' ? 'Ended' : c.status === 'active' ? 'Running' : 'Upcoming'}
                  </span>
                  <p className="mt-0.5 text-sm text-text-muted">
                    {c.owes > 0 && <span className="text-amber-300">{c.owes} {c.owes === 1 ? 'owes' : 'owe'}, {formatGp(c.owedGp)} gp</span>}
                    {c.owes > 0 && c.toConfirm > 0 && ', '}
                    {c.toConfirm > 0 && <span className="text-sky-300">{c.toConfirm} to confirm</span>}
                  </p>
                </div>
                <ClanLink href={`/admin/events/weekly/${c.id}/participants`} className="text-sm font-medium text-gold underline-offset-2 hover:underline">
                  Open its fees →
                </ClanLink>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
