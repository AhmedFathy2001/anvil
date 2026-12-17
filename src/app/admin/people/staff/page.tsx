import { redirect } from 'next/navigation';
import { verifyAdmin, verifyUser } from '@/lib/auth';
import { clanHref } from '@/lib/clanPath';
import { requireClan } from '@/lib/clanContext';
import { atLeast } from '@/lib/clanRoles';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import RankRulesPanel from '@/components/RankRulesPanel';
import UsersClient from './UsersClient';

export const dynamic = 'force-dynamic';

// "Staff & roles" tab of Manage members: staff roles and ownership, then the rank rules that give
// Discord roles and Anvil roles from in-game rank (moved here from Settings, Discord). UsersClient's
// mutations are admin-gated at the API too. Admins only, as the tab: anyone else goes to the Roster.
export default async function ClanStaffPage() {
  if (!(await verifyAdmin())) redirect(await clanHref('/admin/people'));
  const session = await verifyUser();
  const clan = await requireClan();
  // Rank rules read the in-game roster: clans only, and admins only (as their API).
  const rankRules = atLeast(session?.role, 'admin') && !isCreatorSpace(clan);
  return (
    <div className="space-y-10">
      <UsersClient currentUserId={session?.userId ?? null} />
      {rankRules && (
        <section id="rank-rules" className="scroll-mt-24 space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <span className="h-5 w-1 rounded bg-gold" aria-hidden="true" />
            Roles from in-game ranks
          </h2>
          <RankRulesPanel />
        </section>
      )}
    </div>
  );
}
