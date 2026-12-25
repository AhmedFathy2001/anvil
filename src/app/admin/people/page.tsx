import { verifyUser } from '@/lib/auth';
import ClanRosterClient from './ClanRosterClient';
import PendingCoHostInvites from './PendingCoHostInvites';
import CompetitionInvites from '@/components/weekly/CompetitionInvites';
import { competitionInvitesForClan } from '@/lib/competitionTeamsDb';
import JoinRequests from './JoinRequests';
import { atLeast, canGrantRole, holdsModeratorTier } from '@/lib/clanRoles';
import { requireClan } from '@/lib/clanContext';
import { pendingCoHostInvites } from '@/lib/coHost';
import { pendingRequests } from '@/lib/guestAdmission';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { creatorPlayers } from '@/lib/creatorHome';
import CreatorPlayers from './CreatorPlayers';
import DeletedAccountBans from './DeletedAccountBans';
import { and, count, eq, isNull } from 'drizzle-orm';
import { db } from '@/db';
import { clanRoster } from '@/db/schema';
import { getSetting } from '@/lib/settings';
import { RANK_NUMBERS_KEY, RANK_ORDER_KEY, effectiveRankOrder, parseRankNumbers, parseRankOrder, rankOrderWithNumbers } from '@/lib/rankRules';
import { deletedAccountClanBans } from '@/lib/deletedAccountBans';

export const dynamic = 'force-dynamic';

/** This clan's ranks, most senior first, as the members list orders them: the Rank column sorts by it. */
async function rankOrderOf(clanId: number): Promise<string[]> {
  const [numbers, order, rows] = await Promise.all([
    getSetting(clanId, RANK_NUMBERS_KEY),
    getSetting(clanId, RANK_ORDER_KEY),
    db
      .select({ rank: clanRoster.rank, count: count() })
      .from(clanRoster)
      .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.kind, 'member'), isNull(clanRoster.leftAt)))
      .groupBy(clanRoster.rank),
  ]);
  const ranks = rows.flatMap((r) => (r.rank ? [{ rank: r.rank, count: Number(r.count) }] : []));
  return rankOrderWithNumbers(parseRankNumbers(numbers), effectiveRankOrder(parseRankOrder(order), ranks));
}

export default async function AdminClanPage() {
  const session = await verifyUser();
  const isAdmin = atLeast(session?.role, 'admin');
  // Co-host invites addressed to this clan — only an admin can accept, so only they see them.
  const clan = await requireClan();
  // Join requests are MODERATOR work — the same tier that can already remove somebody — while a
  // co-host invite speaks for the whole clan and stays with an admin. Two different bars, so two
  // different reads rather than one `isStaff`.
  // Moderator TIER: a clan treasurer is in it, a board-only grant is not (lib/clanRoles).
  const isModerator = holdsModeratorTier(session);
  const [pending, requests, compInvites] = await Promise.all([
    isAdmin ? pendingCoHostInvites(clan.id) : Promise.resolve([]),
    isModerator && isCreatorSpace(clan) ? pendingRequests(clan.id) : Promise.resolve([]),
    // Clan vs clan competition invites — an owner/admin answers, same bar as co-hosting.
    isAdmin ? competitionInvitesForClan(clan.id) : Promise.resolve([]),
  ]);
  // Bans on accounts that have since been deleted: nobody to show on the roster, so they get their
  // own short list. Admin only, like banning.
  const deletedBans = isAdmin ? await deletedAccountClanBans(clan.id) : [];
  if (isCreatorSpace(clan)) {
    return (
      <>
        {requests.length > 0 && <JoinRequests initial={requests} />}
        {pending.length > 0 && <PendingCoHostInvites initial={pending} />}
        <CreatorPlayers players={await creatorPlayers(clan.id)} />
        <DeletedAccountBans initial={deletedBans} />
      </>
    );
  }
  const rankOrder = await rankOrderOf(clan.id);
  // Join requests live on Joining for a clan (app/admin/people/joining); a creator space keeps them above.
  return (
    <>
      {pending.length > 0 && <PendingCoHostInvites initial={pending} />}
      {compInvites.length > 0 && <CompetitionInvites initial={compInvites} />}
      {/* Only the owner can hand out Admin (Staff & roles' rule), so only they are offered it. */}
      <ClanRosterClient isAdmin={isAdmin} canGrantAdmin={canGrantRole(session?.role, 'admin')} rankOrder={rankOrder} />
      <DeletedAccountBans initial={deletedBans} />
    </>
  );
}
