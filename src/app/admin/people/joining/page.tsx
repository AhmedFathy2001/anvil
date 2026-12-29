import { db } from "@/db";
import { clanRoster, users } from "@/db/schema";
import { rosterClanSeat } from "@/lib/seatScope";
import { and, eq, isNull } from "drizzle-orm";
import { avatarUrl } from "@/lib/discord-oauth";
import { requireClan } from "@/lib/clanContext";
import { pendingClaimRequests } from "@/lib/claimRequests";
import { clanReports, openReportAccountIds } from "@/lib/characterReports";
import { creatorAway } from "@/lib/creatorGuard";
import { leftInGame } from "@/lib/guestRulesDb";
import { verifyUser } from "@/lib/auth";
import { atLeast, holdsModeratorTier } from "@/lib/clanRoles";
import { pendingRequests } from "@/lib/guestAdmission";
import { loadSheet, staffList } from "@/lib/clanTrialsDb";
import { gettingIn, isInvited, joiningNotes, joiningRules } from "@/lib/joining";
import { closesAt } from "@/lib/joiningRules";
import type { JoinRow, PendingMember } from "@/lib/joiningRows";
import { openRecruitRequests } from "@/lib/recruit";
import { getDiscordInviteUrl } from "@/lib/pluginConfig";
import JoiningClient from "./JoiningClient";

export const dynamic = "force-dynamic";

/**
 * JOINING: everything about getting in, on one page. One list of who is waiting, whatever they wait
 * for, with a chip per kind; the person picked opens beside it with their facts and what staff can do.
 * Each kind is still answered by its own route, so every check works as it did. The rules are the next
 * tab, for admins. Old addresses redirect here with a hash to their kind.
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
  const none = Promise.resolve([]);
  const [claimRequests, leavers, guests, asks, trials, getIn, rules, sheet, invite] = await Promise.all([
    pendingClaimRequests(clan.id),
    leftInGame(clan.id),
    isModerator ? pendingRequests(clan.id) : none,
    isModerator ? openRecruitRequests(clan.id) : none,
    isModerator ? staffList(clan.id) : none,
    isModerator ? gettingIn(clan.id) : none,
    joiningRules(clan.id),
    loadSheet(clan.id),
    getDiscordInviteUrl(clan.id).catch(() => null),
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
      ? { displayName: r.displayName, discordUsername: r.discordUsername, avatarUrl: avatarUrl(r.discordId ?? "", r.discordAvatar) }
      : null,
  }));

  const live = trials.filter((t) => t.status === "draft" || t.status === "submitted");
  const decided = trials.filter((t) => t.status === "passed" || t.status === "failed");
  const notes = await joiningNotes(clan.id, [
    ...new Set([...asks.map((a) => a.accountId), ...trials.map((t) => t.accountId), ...getIn.map((g) => g.accountId)].filter((x): x is number => x != null)),
  ]);
  const iso = (at: string | null) => (at == null ? null : at.includes("T") ? at : `${at.replace(" ", "T")}Z`);

  const list: JoinRow[] = [
    ...asks.map((a): JoinRow => ({
      kind: "ask", group: "join", key: `ask${a.id}`, name: a.rsn, accountId: a.accountId, at: a.askedAt, theirs: false,
      line: a.unproven ? "Asked, not linked yet" : "Asked to join",
      ask: a, note: a.accountId != null ? (notes.get(a.accountId) ?? null) : null,
    })),
    ...live.map((t): JoinRow => {
      const note = notes.get(t.accountId) ?? null;
      const touched = Math.max(...[t.createdAt, t.updatedAt, note?.remindedAt].map((x) => (x ? Date.parse(x) : 0)));
      const closes = t.status === "draft" ? closesAt(rules, touched) : null;
      return {
        kind: "trial", group: "trial", key: `trial${t.id}`, name: t.rsn, accountId: t.accountId, at: t.submittedAt ?? t.createdAt, theirs: t.status === "draft",
        line: t.status === "submitted" ? (t.tally.done + t.tally.missed > 0 ? "Trial sent in, grading" : "Trial sent in") : t.updatedAt ? "Choosing their trial" : "Has not started",
        trial: t, closes: closes == null ? null : new Date(closes).toISOString(), note,
      };
    }),
    ...getIn.map((g): JoinRow => {
      const note = notes.get(g.accountId) ?? null;
      const invited = isInvited(note ?? undefined, g.since);
      return {
        kind: "in", group: "in", key: `in${g.accountId}`, name: g.rsn, accountId: g.accountId, at: g.since, theirs: invited,
        line: invited ? "Invited, waiting to show up" : `${g.passed ? "Passed" : "Accepted"}, needs an in-game invite`,
        getIn: g, invited, note,
      };
    }),
    ...leavers.map((l): JoinRow => ({ kind: "left", group: "left", key: `left${l.seatId}`, name: l.rsn, at: iso(l.leftAt), theirs: false, line: "Left in game", left: l })),
    ...claimRequests.map((c): JoinRow => {
      const forwarded = reported.has(c.accountId);
      return {
        kind: "claim", group: "link", key: `claim${c.id}`, name: c.rsn, at: iso(c.requestedAt), theirs: false,
        line: forwarded ? "Waiting for Anvil" : `${c.requester.displayName ?? "Someone"} says it is theirs`,
        claim: { ...c, forwarded, report: latestSent.get(c.accountId) ?? null },
      };
    }),
    ...items.map((m): JoinRow => ({
      kind: "review", group: "link", key: `review${m.id}`, name: m.rsn, at: iso(m.verifiedAt ?? m.claimedAt), theirs: false,
      line: m.reported ? "Waiting for Anvil" : "New, check it is them", member: m,
    })),
    ...guests.map((g): JoinRow => ({ kind: "guest", group: "guest", key: `guest${g.id}`, name: g.rsn, at: iso(g.requestedAt), theirs: false, line: "Wants to be a guest", guest: g })),
  ];

  return (
    <JoiningClient
      rows={list}
      decided={decided.map((t) => ({ trial: t, retryOk: notes.get(t.accountId)?.retryOk ?? false }))}
      sent={sent}
      isAdmin={isAdmin}
      isModerator={isModerator}
      meUserId={session?.userId ?? null}
      rules={rules}
      sheet={{ on: sheet.on, raids: sheet.raids.map((r) => r.name) }}
      hasInvite={!!invite}
      now={Date.now()}
    />
  );
}
