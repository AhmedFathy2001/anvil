import { db } from '@/db';
import { clanRoster, users } from '@/db/schema';
import { rosterClanSeat } from '@/lib/seatScope';
import { and, eq, isNull } from 'drizzle-orm';
import { avatarUrl } from '@/lib/discord-oauth';
import { requireClan } from '@/lib/clanContext';
import { pendingClaimRequests } from '@/lib/claimRequests';
import { clanReports, openReportAccountIds } from '@/lib/characterReports';
import SentToAnvil from './SentToAnvil';
import VerificationsClient, { type PendingMember } from './VerificationsClient';
import ClaimRequestsClient from './ClaimRequestsClient';
import GuideLink from '@/components/GuideLink';
import { creatorAway } from '@/lib/creatorGuard';
import { leftInGame } from '@/lib/guestRulesDb';
import LeftInGameClient from './LeftInGameClient';

export const dynamic = 'force-dynamic';

// "Needs review" tab of the Clan hub — provisional members awaiting mod confirmation.
// Same query + client the standalone /admin/verifications page used; that route now just
// redirects here.
export default async function ClanNeedsReviewPage() {
  // In-game clans only (lib/creatorSpaces CREATOR_HIDDEN_ADMIN_PATHS).
  await creatorAway('/admin/people/needs-review');
  const clan = await requireClan();
  const [claimRequests, leavers] = await Promise.all([pendingClaimRequests(clan.id), leftInGame(clan.id)]);
  const rows = await db
    .select({
      id: clanRoster.id,
      rsn: clanRoster.rsn,
      accountId: clanRoster.accountId,
      verifiedAt: clanRoster.verifiedAt,
      verificationMethod: clanRoster.verificationMethod,
      claimedAt: clanRoster.claimedAt,
      notes: clanRoster.notes,
      userId: users.id,
      displayName: users.displayName,
      discordId: users.discordId,
      discordUsername: users.discordUsername,
      discordAvatar: users.discordAvatar,
    })
    .from(clanRoster)
    // ON THE PERSON, not the login. This joined `clanRoster.playerId` (a PERSON id) against
    // `users.id` (a LOGIN id) — separate sequences — so the Discord identity shown next to each
    // pending claim was some UNRELATED person's, on the one screen where a mod decides whether a
    // claim is genuine by looking at exactly that identity. The claim gate above makes this screen
    // load-bearing, so the join it reads has to point at the right human.
    .leftJoin(users, eq(clanRoster.playerId, users.playerId))
    // THIS CLAN'S. Unscoped, the review screen listed every clan's provisional members — and this is
    // the page a moderator acts on, so it was cross-clan moderation, not just a cross-clan read.
    // An event player's seat is not on the roster: never a claim for this clan to review.
    .where(and(eq(clanRoster.clanId, clan.id), eq(clanRoster.provisional, 1), isNull(clanRoster.leftAt), rosterClanSeat()))
    .orderBy(clanRoster.claimedAt);

  // Which of these this clan (or another) has already raised with Anvil — shown as sent, not re-asked.
  const reported = await openReportAccountIds([...rows.map((r) => r.accountId), ...claimRequests.map((c) => c.accountId)]);
  // And what became of everything THIS clan sent: waiting, done, approved, declined, reverted.
  const sent = await clanReports(clan.id);
  const latestSent = new Map<number, (typeof sent)[number]>();
  for (const r of sent) if (!latestSent.has(r.accountId)) latestSent.set(r.accountId, r);
  const claimItems = claimRequests.map((c) => ({
    ...c,
    forwarded: reported.has(c.accountId),
    report: latestSent.get(c.accountId) ?? null,
  }));

  const items: PendingMember[] = rows.map((r) => ({
    id: r.id,
    rsn: r.rsn,
    reported: reported.has(r.accountId),
    report: latestSent.get(r.accountId) ?? null,
    verifiedAt: r.verifiedAt,
    verificationMethod: r.verificationMethod,
    claimedAt: r.claimedAt,
    notes: r.notes,
    user: r.userId
      ? {
          id: r.userId,
          displayName: r.displayName,
          discordUsername: r.discordUsername,
          avatarUrl: avatarUrl(r.discordId ?? '', r.discordAvatar),
        }
      : null,
  }));

  return (
    <div>
      <LeftInGameClient initial={leavers} />
      <ClaimRequestsClient items={claimItems} />

      <div className="mb-1.5 flex items-center gap-2.5">
        <span className="molten h-5 w-1 shrink-0 rounded-sm" />
        <h2 className="text-[16.5px] font-semibold">Awaiting confirmation</h2>
      </div>
      <p className="mb-1.5 ml-4 max-w-[64ch] text-[13.5px] text-text-muted">
        People who linked a character — by gaining XP on it, by asking, or just by playing it with the
        plugin. They can already play and lose nothing while they wait. Check the Discord name matches the
        character and approve. If it looks wrong, report it — taking a character off someone is
        Anvil&rsquo;s call, since it is theirs in every clan. A report from your clan owner about a
        character that is only in your clan is done straight away, and Anvil double-checks it.
      </p>
      <p className="mb-3.5 ml-4">
        <GuideLink href="/guide/moderator#verify">What to check before you approve</GuideLink>
      </p>
      <VerificationsClient items={items} />

      <SentToAnvil reports={sent} />
    </div>
  );
}
