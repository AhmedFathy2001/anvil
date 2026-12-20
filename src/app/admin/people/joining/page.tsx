import { db } from "@/db";
import { clanRoster, users } from "@/db/schema";
import { rosterClanSeat } from "@/lib/seatScope";
import { and, eq, isNull } from "drizzle-orm";
import { avatarUrl } from "@/lib/discord-oauth";
import { requireClan } from "@/lib/clanContext";
import { pendingClaimRequests } from "@/lib/claimRequests";
import { clanReports, openReportAccountIds } from "@/lib/characterReports";
import SentToAnvil from "../needs-review/SentToAnvil";
import VerificationsClient, {
  type PendingMember,
} from "../needs-review/VerificationsClient";
import ClaimRequestsClient from "../needs-review/ClaimRequestsClient";
import GuideLink from "@/components/GuideLink";
import { creatorAway } from "@/lib/creatorGuard";
import { leftInGame } from "@/lib/guestRulesDb";
import LeftInGameClient from "../needs-review/LeftInGameClient";

import { verifyUser } from "@/lib/auth";
import { atLeast, holdsModeratorTier } from "@/lib/clanRoles";
import { pendingRequests } from "@/lib/guestAdmission";
import { waitingCount } from "@/lib/clanTrialsDb";
import JoinRequests from "../JoinRequests";
import RecruitRequests from "../RecruitRequests";
import { openRecruitRequests } from "@/lib/recruit";
import { loadSheet } from "@/lib/clanTrialsDb";
import { getDiscordInviteUrl } from "@/lib/pluginConfig";
import TrialsAdmin from "../trials/TrialsAdmin";
import PolicyClient from "../access/PolicyClient";
import JoiningFilter, { type JoiningSection } from "./JoiningFilter";
export const dynamic = "force-dynamic";

/**
 * JOINING: everything about getting in, on one page. What used to be four places (join requests on
 * the roster, Needs review, Trials, Who can join) is now one list of who is waiting, with a chip per
 * kind, and the rules under it. Each part is the component its old tab used, so every button and
 * check works as it did; old addresses redirect here with a hash to their part.
 */
export default async function JoiningPage() {
  // In-game clans only (lib/creatorSpaces CREATOR_HIDDEN_ADMIN_PATHS).
  await creatorAway("/admin/people/joining");
  const clan = await requireClan();
  const session = await verifyUser();
  const isAdmin = atLeast(session?.role, "admin");
  // Moderator TIER, as each part's own API asks: guest asks and trials are moderator work, the
  // Guests rules are an admin's (they decide who can reach the clan at all).
  const isModerator = holdsModeratorTier(session);
  const [claimRequests, leavers, requests, trialsWaiting, recruits, trialSheet, invite] = await Promise.all([
    pendingClaimRequests(clan.id),
    leftInGame(clan.id),
    isModerator ? pendingRequests(clan.id) : Promise.resolve([]),
    isModerator ? waitingCount(clan.id) : Promise.resolve(0),
    // Players asking to join (lib/recruit): moderator work, like guest asks.
    isModerator ? openRecruitRequests(clan.id) : Promise.resolve([]),
    isModerator ? loadSheet(clan.id).catch(() => null) : Promise.resolve(null),
    isModerator ? getDiscordInviteUrl(clan.id).catch(() => null) : Promise.resolve(null),
  ]);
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
    .where(
      and(
        eq(clanRoster.clanId, clan.id),
        eq(clanRoster.provisional, 1),
        isNull(clanRoster.leftAt),
        rosterClanSeat(),
      ),
    )
    .orderBy(clanRoster.claimedAt);

  // Which of these this clan (or another) has already raised with Anvil — shown as sent, not re-asked.
  const reported = await openReportAccountIds([
    ...rows.map((r) => r.accountId),
    ...claimRequests.map((c) => c.accountId),
  ]);
  // And what became of everything THIS clan sent: waiting, done, approved, declined, reverted.
  const sent = await clanReports(clan.id);
  const latestSent = new Map<number, (typeof sent)[number]>();
  for (const r of sent)
    if (!latestSent.has(r.accountId)) latestSent.set(r.accountId, r);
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
          avatarUrl: avatarUrl(r.discordId ?? "", r.discordAvatar),
        }
      : null,
  }));

  const sections: JoiningSection[] = [
    // Players asking to join first: the newest kind of waiting, and the one a stranger is watching.
    ...(isModerator
      ? [
          {
            key: "recruits",
            label: "Asking to join",
            count: recruits.length,
            node: (
              <div id="recruits" className="scroll-mt-20">
                <RecruitRequests
                  initial={recruits}
                  trialsOn={!!trialSheet?.on}
                  hasInvite={!!invite}
                />
              </div>
            ),
          },
        ]
      : []),
    {
      key: "left",
      label: "Left in game",
      count: leavers.length,
      node: (
        <div id="left" className="scroll-mt-20">
          <LeftInGameClient initial={leavers} />
        </div>
      ),
    },
    {
      key: "claims",
      label: "Claims",
      count: claimItems.length,
      node: (
        <div id="claims" className="scroll-mt-20">
          <ClaimRequestsClient items={claimItems} />
        </div>
      ),
    },
    {
      key: "review",
      label: "Newcomers",
      count: items.length,
      node: (
        <div id="review" className="scroll-mt-20">
          <div className="mb-1.5 flex items-center gap-2.5">
            <span className="molten h-5 w-1 shrink-0 rounded-sm" />
            <h2 className="text-[16.5px] font-semibold">
              Awaiting confirmation
            </h2>
          </div>
          <p className="mb-1.5 ml-4 max-w-[64ch] text-[13.5px] text-text-muted">
            People who linked a character — by gaining XP on it, by asking, or
            just by playing it with the plugin. They can already play and lose
            nothing while they wait. Check the Discord name matches the
            character and approve. If it looks wrong, report it — taking a
            character off someone is Anvil&rsquo;s call, since it is theirs in
            every clan. A report from your clan owner about a character that is
            only in your clan is done straight away, and Anvil double-checks it.
          </p>
          <p className="mb-3.5 ml-4">
            <GuideLink href="/guide/moderator#verify">
              What to check before you approve
            </GuideLink>
          </p>
          <VerificationsClient items={items} />
        </div>
      ),
    },
    ...(isModerator
      ? [
          {
            key: "requests",
            label: "Asking to guest",
            count: requests.length,
            node: (
              <div id="requests" className="scroll-mt-20">
                <JoinRequests initial={requests} />
              </div>
            ),
          },
        ]
      : []),
    ...(isModerator
      ? [
          {
            key: "trials",
            label: "Trials",
            count: trialsWaiting,
            always: true,
            node: (
              <div id="trials" className="scroll-mt-20">
                <div className="mb-3 flex items-center gap-2.5">
                  <span className="molten h-5 w-1 shrink-0 rounded-sm" />
                  <h2 className="text-[16.5px] font-semibold">Trials</h2>
                </div>
                <TrialsAdmin />
              </div>
            ),
          },
        ]
      : []),
    {
      key: "sent",
      label: "Sent to Anvil",
      count: null,
      always: true,
      node: <SentToAnvil reports={sent} />,
    },
    ...(isAdmin
      ? [
          {
            key: "guests",
            label: "Guests",
            count: null,
            always: true,
            node: (
              <div id="guests" className="scroll-mt-20">
                <div className="mb-3 flex items-center gap-2.5">
                  <span className="molten h-5 w-1 shrink-0 rounded-sm" />
                  <h2 className="text-[16.5px] font-semibold">Guests</h2>
                </div>
                <PolicyClient />
              </div>
            ),
          },
        ]
      : []),
  ];

  return <JoiningFilter sections={sections} />;
}
