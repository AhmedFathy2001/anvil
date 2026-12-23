import PollsAdmin from '@/components/PollsAdmin';
import { getClanFeatures } from '@/lib/clanFeatures';
import { requireClan } from '@/lib/clanContext';
import { creatorAway } from '@/lib/creatorGuard';
import ClanLink from '@/components/ClanLink';
import EventsTabs from '../events/EventsTabs';

export const dynamic = 'force-dynamic';

/**
 * Polls: the clan votes on the next skill or boss of the week, or its winner picks (lib/clanPolls).
 *
 * They sat at the foot of /admin/weekly, which sends everyone who can open the New event picker away,
 * so no admin could reach them. Their own page, on the Events tabs, opens to moderators and admins alike.
 */
export default async function PollsPage() {
  // In-game clans only (lib/creatorSpaces CREATOR_HIDDEN_ADMIN_PATHS).
  await creatorAway('/admin/polls');
  const clan = await requireClan();
  const on = (await getClanFeatures(clan.id)).on('weekly');
  return (
    <div>
      <EventsTabs />
      <header className="mb-6">
        <h1 className="mb-1 text-2xl font-bold text-gold sm:text-3xl">Polls</h1>
        <p className="text-sm text-text-muted">
          Let the clan vote on the next skill or boss of the week, or let the last winner pick it.
        </p>
      </header>
      {on ? (
        <div className="max-w-4xl">
          <PollsAdmin />
        </div>
      ) : (
        <p className="max-w-4xl rounded-xl border border-card-border bg-card-bg p-6 text-sm text-text-muted">
          Skill &amp; Boss of the Week is switched off for this clan, and a poll sets one up. An admin can switch it back on under{' '}
          <ClanLink href="/admin/features" className="text-gold hover:underline">
            Features
          </ClanLink>
          .
        </p>
      )}
    </div>
  );
}
