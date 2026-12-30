import { notPractice } from '@/lib/practiceScope';
import { openRecruitCount } from '@/lib/recruit';
import { countRunning, runningLabel, runningParts } from '@/lib/runningCount';
import { requireClan } from '@/lib/clanContext';
import { parseBillingInterval } from '@/lib/billingInterval';
import { pendingUpdateCount } from '@/lib/guides';
import { redirect } from 'next/navigation';
import { verifyUser } from '@/lib/auth';
import { redirectFor } from '@/lib/adminAccess';
import PostToDiscordButton from '../announce/PostToDiscordButton';
import { getClanFeatures } from '@/lib/clanFeatures';
import { atLeast } from '@/lib/clanRoles';
import { getSetting, setSetting } from '@/lib/settings';
import { SNOOZE_SETTING_KEY, parseSnoozes } from '@/lib/adminSnooze';
import SnoozeButton from './SnoozeButton';
import { db } from '@/db';
import { clanAuditLog, clanRoster, completions, events, eventSignups, signupFees, teams, tiles, users } from '@/db/schema';
import { rosterClanSeat } from '@/lib/seatScope';
import { flaggedProofBoards } from '@/lib/flaggedProofs';
import { alias } from 'drizzle-orm/pg-core';
import { and, count, desc, eq, gt, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import { eventTileCount, isLadderFormat } from '@/lib/utils';
import { writtenTile } from '@/lib/writtenTiles';
import { getSetupStatus } from '@/lib/setupStatus';
import CreatorDashboard from './CreatorDashboard';
import GuidedFlow from '@/components/GuidedFlow';
import MemberCapNotice from '@/components/MemberCapNotice';
import { rosterCapStatus } from '@/lib/member-cap';
import { pendingRequestCount } from '@/lib/guestAdmission';
import { pendingCoHostInvites } from '@/lib/coHost';
import { listClanEventItems, listEventIndex, type ScheduleItem } from '@/lib/eventIndex';
import { PLANS, planOf } from '@/lib/plans';
import { attentionQueue, openCount, type AttentionItem, type Severity } from '@/lib/adminAttention';
import { addDays, dayOf, daysBetween, findGaps, packLanes } from '@/lib/scheduleLanes';
import { dayKey, daysSince, parseStamp } from '@/lib/dbTime';
import ClanLink from '@/components/ClanLink';
import { clanHref } from '@/lib/clanPath';
import { openRequestCountForClan } from '@/lib/accountChangeRequests';
import { capacityFrom, clanEventPool, eventParticipantCounts } from '@/lib/webhookCapacity';
import { clanBlockedWebhookUses } from '@/lib/sharedWebhooks';
import { clanDeadWebhookChannels } from '@/lib/deadWebhooks';
import { parseEventDiscordPrefs } from '@/lib/discordPostPolicy';
import PlanTrialPanel from '@/components/PlanTrialPanel';

export const dynamic = 'force-dynamic';

/** Six weeks is as far ahead as anyone plans a clan event, and it fits on one strip. */
const RUNWAY_WEEKS = 6;

// Day windows compare the date PREFIX, not the whole string — these columns hold two timestamp
// formats and only the first ten characters mean the same thing in both. See lib/dbTime.
function sinceDay(column: unknown, now: number, daysAgo: number) {
  return sql`substr(${column}, 1, 10) >= ${dayKey(now, daysAgo)}`;
}

function betweenDays(column: unknown, now: number, fromDaysAgo: number, toDaysAgo: number) {
  return sql`substr(${column}, 1, 10) >= ${dayKey(now, fromDaysAgo)} AND substr(${column}, 1, 10) < ${dayKey(now, toDaysAgo)}`;
}

/** Activity rows whose stored name is an internal word: said plainly instead. */
const FEED_WORDS: Record<string, string> = {
  owner_trial_granted: 'trial from Anvil started',
  owner_trial_revoked: 'trial from Anvil ended early',
};

export default async function AdminDashboardPage({ searchParams }: { searchParams: Promise<{ billing?: string; post?: string }> }) {
  const clan = await requireClan();
  // WHAT THIS READER CAN ACTUALLY OPEN. This page is the landing tile for every staff tier, and it
  // was written for an admin: a moderator without the authoring capability cannot reach /admin/events
  // at all, yet was shown "Build teams" and "Manage events" — buttons that redirect straight back
  // here. Asking the real routing table means the dashboard and the gate can never disagree.
  const session = await verifyUser();
  const access = session
    ? {
        role: session.role,
        canEditTiles: session.canEditTiles,
        editorScope: session.editorScope,
        canEditGuides: session.canEditGuides,
        canCreateEvents: session.canCreateEvents,
        treasurerScope: session.treasurerScope,
        settingsScope: session.settingsScope,
      }
    : null;
  const canReach = (href: string) => redirectFor(href, access) === null;
  const canManageEvents = canReach('/admin/events');
  const canPost = canReach('/admin/announce') && (await getClanFeatures(clan.id)).on('announce');
  // First-run: a brand-new clan (no webhook, never dismissed) is sent straight to the guided
  // wizard ONCE. `isFresh` stays true until setup is finished or skipped, so on its own it sent the
  // owner back to the wizard on every Dashboard click; the shown flag is written before the redirect
  // so the next visit lands here, where the checklist still offers the same steps.
  const setup = await getSetupStatus(clan.id);
  // A creator space (lib/creatorSpaces) has no roster: no member counts, no roster nags, no weeklies.
  const creator = setup.creator;
  if (creator) {
    return (
      <CreatorDashboard
        clanId={clan.id}
        setup={setup}
        clanPlan={clan.plan}
        paidPlan={clan.paidPlan}
        canBuy={!!session && atLeast(session.role, 'admin')}
        billing={parseBillingInterval((await searchParams).billing)}
      />
    );
  }
  if (setup.isFresh && !setup.wizardShown) {
    await setSetting(clan.id, 'setup_wizard_shown', new Date().toISOString());
    redirect(await clanHref('/admin/setup?welcome=1'));
  }
  // Read-only: the grace clock is started by the roster sync, never by someone opening a page.
  const capStatus = await rosterCapStatus(clan.id);

  const now = Date.now();
  const today = dayOf(new Date(now));

  // Aliased so the audit feed can join users as the "actor" without colliding with any
  // other users join.
  const actor = alias(users, 'actor_user');

  const [
    index,
    boardRows,
    tileCountRows,
    teamCountRows,
    provisionalCount,
    activeMembers,
    playedThisWeek,
    joined7d,
    left7d,
    completions7d,
    completionsPrev7d,
    rawRecentAudit,
    feeCounts,
    oldestHeldFee,
    feeEvents,
    joinRequests,
    coHostInvites,
    accountChangeCount,
    pendingSignupEvents,
    flaggedProofEvents,
    clanEventItems,
  ] = await Promise.all([
    listEventIndex(clan.id),
    db.select().from(events).where(and(eq(events.clanId, clan.id), notPractice())).orderBy(desc(events.createdAt)),
    db
      .select({ eventId: tiles.eventId, n: count() })
      .from(tiles)
      .innerJoin(events, eq(tiles.eventId, events.id))
      .where(and(eq(events.clanId, clan.id), notPractice(), writtenTile, isNull(tiles.parentTileId)))
      .groupBy(tiles.eventId),
    db
      .select({ eventId: teams.eventId, n: count() })
      .from(teams)
      .innerJoin(events, eq(teams.eventId, events.id))
      .where(and(eq(events.clanId, clan.id), notPractice()))
      .groupBy(teams.eventId),
    db
      .select({ c: count() })
      .from(clanRoster)
      // An event player's seat is not on the roster: never a claim for this clan to review.
      .where(and(eq(clanRoster.clanId, clan.id), eq(clanRoster.provisional, 1), isNull(clanRoster.leftAt), rosterClanSeat()))
      .then((r) => r[0]?.c ?? 0),
    db
      .select({ c: count() })
      .from(clanRoster)
      // Guests are excluded so "Active members" matches the real in-game clan count — a guest is a
      // plugin-pinged non-member. Unranked members stay counted.
      .where(and(eq(clanRoster.clanId, clan.id), isNull(clanRoster.leftAt), eq(clanRoster.kind, 'member')))
      .then((r) => r[0]?.c ?? 0),
    // NOT lastSeenInClan. That column is bumped for EVERY member on every roster sync, so it
    // measures "still in the clan", not "played" — it read 135 of 135 and 0 idle, every day.
    // liveStatsAt is only ever written by the plugin's stat push, which happens while the member
    // is actually in game.
    db
      .select({ c: count() })
      .from(clanRoster)
      .where(
        and(
          eq(clanRoster.clanId, clan.id),
          isNull(clanRoster.leftAt),
          eq(clanRoster.kind, 'member'),
          sinceDay(clanRoster.liveStatsAt, now, 7),
        ),
      )
      .then((r) => r[0]?.c ?? 0),
    db
      .select({ c: count() })
      .from(clanAuditLog)
      .where(
        and(
          eq(clanAuditLog.clanId, clan.id),
          eq(clanAuditLog.eventType, 'joined'),
          sinceDay(clanAuditLog.occurredAt, now, 7),
        ),
      )
      .then((r) => r[0]?.c ?? 0),
    db
      .select({ c: count() })
      .from(clanAuditLog)
      .where(
        and(
          eq(clanAuditLog.clanId, clan.id),
          eq(clanAuditLog.eventType, 'left'),
          sinceDay(clanAuditLog.occurredAt, now, 7),
        ),
      )
      .then((r) => r[0]?.c ?? 0),
    db
      .select({ c: count() })
      .from(completions)
      .innerJoin(tiles, eq(completions.tileId, tiles.id))
      .innerJoin(events, eq(tiles.eventId, events.id))
      .where(and(eq(events.clanId, clan.id), notPractice(), isNull(tiles.parentTileId), sinceDay(completions.completedAt, now, 7)))
      .then((r) => r[0]?.c ?? 0),
    db
      .select({ c: count() })
      .from(completions)
      .innerJoin(tiles, eq(completions.tileId, tiles.id))
      .innerJoin(events, eq(tiles.eventId, events.id))
      .where(and(eq(events.clanId, clan.id), notPractice(), isNull(tiles.parentTileId), betweenDays(completions.completedAt, now, 14, 7)))
      .then((r) => r[0]?.c ?? 0),
    db
      .select({
        id: clanAuditLog.id,
        clanMemberId: clanAuditLog.clanMemberId,
        eventType: clanAuditLog.eventType,
        notes: clanAuditLog.notes,
        occurredAt: clanAuditLog.occurredAt,
        memberRsn: clanRoster.rsn,
        // Who performed the action. displayName preferred; fall back to the Discord
        // handle so a logged actor never renders as a blank "by".
        actorName: actor.displayName,
        actorUsername: actor.discordUsername,
      })
      .from(clanAuditLog)
      .leftJoin(clanRoster, eq(clanAuditLog.clanMemberId, clanRoster.id))
      .leftJoin(actor, eq(clanAuditLog.actorUserId, actor.id))
      .where(eq(clanAuditLog.clanId, clan.id))
      .orderBy(desc(clanAuditLog.occurredAt))
      .limit(60),
    // Two different questions, which one number was conflating:
    //   owed    — nobody has the money yet (or it's disputed). Chase the player.
    //   toSign  — a mod HAS the money; it needs a second pair of eyes to close out. Chase staff.
    // Fees on a withdrawn/rejected sign-up are excluded outright: the player is gone and nothing
    // was collected, so they're dead rows that only ever inflated the badge (the fees API already
    // hides them from its own queue).
    db
      .select({ status: signupFees.status, c: count() })
      .from(signupFees)
      .innerJoin(eventSignups, eq(signupFees.signupId, eventSignups.id))
      .innerJoin(events, eq(eventSignups.eventId, events.id))
      .where(
        and(
          eq(events.clanId, clan.id),
          notPractice(),
          inArray(signupFees.status, ['pending', 'reported', 'collected', 'disputed']),
          notInArray(eventSignups.status, ['withdrawn', 'rejected']),
        ),
      )
      .groupBy(signupFees.status)
      .then((rows) => {
        const by = new Map(rows.map((r) => [r.status, r.c]));
        return {
          owed: (by.get('pending') ?? 0) + (by.get('reported') ?? 0) + (by.get('disputed') ?? 0),
          toSign: by.get('collected') ?? 0,
        };
      }),
    // How long the oldest held fee has been sitting. A count alone never conveyed that some of
    // these have been waiting since last month.
    db
      .select({ at: signupFees.collectedAt })
      .from(signupFees)
      .innerJoin(eventSignups, eq(signupFees.signupId, eventSignups.id))
      .innerJoin(events, eq(eventSignups.eventId, events.id))
      .where(
        and(
          eq(events.clanId, clan.id),
          notPractice(),
          eq(signupFees.status, 'collected'),
          notInArray(eventSignups.status, ['withdrawn', 'rejected']),
        ),
      )
      .orderBy(signupFees.collectedAt)
      .limit(1)
      .then((r) => r[0]?.at ?? null),
    // Which events the held fees belong to. Without this the card could only say "34 fees" — it
    // couldn't name the board or tell a live one from a July one nobody has closed out.
    db
      .select({
        eventId: events.id,
        name: events.name,
        endDate: events.endDate,
        forceEndedAt: events.forceEndedAt,
        c: count(),
      })
      .from(signupFees)
      .innerJoin(eventSignups, eq(signupFees.signupId, eventSignups.id))
      .innerJoin(events, eq(eventSignups.eventId, events.id))
      .where(
        and(
          eq(events.clanId, clan.id),
          notPractice(),
          eq(signupFees.status, 'collected'),
          notInArray(eventSignups.status, ['withdrawn', 'rejected']),
        ),
      )
      .groupBy(events.id)
      .then((rows) =>
        rows.map((r) => ({
          name: r.name,
          ended: !!r.forceEndedAt || (!!r.endDate && Date.parse(r.endDate) < Date.now()),
          count: r.c,
          href: `/admin/events/${r.eventId}/signups`,
        })),
      ),
    // Guest asks and players asking to join (lib/recruit): both answered on Joining.
    Promise.all([pendingRequestCount(clan.id), openRecruitCount(clan.id).catch(() => 0)]).then(([a, b]) => a + b),
    pendingCoHostInvites(clan.id).then((r) => r.map((i) => ({ clan: i.hostClanName, event: i.eventName }))),
    openRequestCountForClan(clan.id),
    // Sign-ups nobody has answered yet, and the boards they are for. Same shape as the fee query
    // above and for the same reason: a bare count cannot be acted on without opening every event.
    // Ended boards are excluded — an unanswered sign-up for a board that is over is not a decision
    // anybody still has to make.
    db
      .select({ eventId: events.id, name: events.name, c: count() })
      .from(eventSignups)
      .innerJoin(events, eq(eventSignups.eventId, events.id))
      .where(
        and(
          eq(events.clanId, clan.id),
          notPractice(),
          eq(eventSignups.status, 'pending'),
          isNull(events.forceEndedAt),
          // The page's own clock, not a second reading of it — one render, one "now".
          or(isNull(events.endDate), gt(events.endDate, new Date(now).toISOString())),
        ),
      )
      .groupBy(events.id)
      .then((rows) =>
        rows.map((r) => ({
          name: r.name,
          count: Number(r.c),
          href: `/admin/events/${r.eventId}/signups`,
        })),
      ),
    // Flagged proofs, per board (lib/flaggedProofs). All of them open the one cross-board queue,
    // which moderators can reach — the event pages they can't.
    flaggedProofBoards(clan.id, now).then((rows) =>
      rows.map((r) => ({ name: r.name, count: r.count, href: '/admin/proofs' })),
    ),
    listClanEventItems(clan.id),
  ]);

  // What somebody already said they know about. Per clan, so the whole staff sees one answer.
  const snoozed = parseSnoozes(await getSetting(clan.id, SNOOZE_SETTING_KEY));

  const tilesById = new Map(tileCountRows.map((r) => [r.eventId, r.n]));
  const teamsById = new Map(teamCountRows.map((r) => [r.eventId, r.n]));
  const boardById = new Map(boardRows.map((b) => [b.id, b]));

  // An open-ended board (start, no end) is on the calendar too: it runs until someone ends it, so
  // it covers the runway from its start onward. Leaving it out drew a live board as a gap.
  const dated = index.filter((i) => i.startDate && (i.endDate || i.status !== 'ended'));
  const unscheduled = index
    .filter((i) => i.kind === 'board' && !i.startDate && i.status !== 'ended')
    .map((i) => ({ id: i.id, name: i.title, href: i.href }));

  // What's on and coming up includes clan events (a mass, a hangout), as the schedule page does. The
  // gap below doesn't: an hour-long mass isn't a season, so it never hides a fortnight of nothing.
  const onCalendar: ScheduleItem[] = [...dated, ...clanEventItems];
  const running = onCalendar.filter((i) => i.status === 'running');
  const nextUp = onCalendar
    .filter((i) => Date.parse(i.startDate!) > now)
    .sort((a, b) => Date.parse(a.startDate!) - Date.parse(b.startDate!))[0];

  // The runway window, and the first hole in it that's still ahead of us.
  const runwayEnd = addDays(today, RUNWAY_WEEKS * 7);
  const runwaySpans = dated.map((i) => ({ start: dayOf(i.startDate!), end: endDayOf(i, runwayEnd) }));
  const gap = findGaps(runwaySpans, today, runwayEnd, 2).find((g) => g.end >= today) ?? null;

  // Boards live now or opening within a week, checked against the webhooks they post through
  // (lib/webhookCapacity). Only the ones short of the recommendation become a card.
  const liveBoards = index.filter(
    (i) =>
      i.kind === 'board' &&
      (i.status === 'running' || (i.status === 'upcoming' && i.startDate && Date.parse(i.startDate) - now < 7 * 86_400_000)),
  );
  const [participantsById, clanPool] = liveBoards.length
    ? await Promise.all([eventParticipantCounts(liveBoards.map((i) => i.id)), clanEventPool(clan.id)])
    : [new Map<number, number>(), null];
  const webhookCapacity = liveBoards.flatMap((i) => {
    const row = boardById.get(i.id);
    const cap = capacityFrom({
      eventId: i.id,
      clanId: clan.id,
      prefs: parseEventDiscordPrefs(row?.discordPrefs ?? {}),
      participants: participantsById.get(i.id) ?? 0,
      clanPool,
      now,
    });
    return cap.advice
      ? [{
          eventId: i.id,
          name: i.title,
          href: i.href,
          webhooks: cap.webhooks,
          recommended: cap.advice.recommended,
          reasons: cap.advice.reasons,
          rateLimited: cap.recentRateLimits > 0,
        }]
      : [];
  });

  const queue = attentionQueue({
    webhookCapacity,
    blockedWebhooks: await clanBlockedWebhookUses(clan.id).catch(() => []),
    deadWebhooks: await clanDeadWebhookChannels(clan.id).catch(() => []),
    now,
    events: index.map((i) => {
      const row = i.kind === 'board' ? boardById.get(i.id) : undefined;
      return {
        id: i.id,
        kind: i.kind,
        name: i.title,
        href: i.href,
        startDate: i.startDate,
        status: i.status,
        teamCount: teamsById.get(i.id) ?? 0,
        tileCount: tilesById.get(i.id) ?? 0,
        expectedTiles: row ? eventTileCount(row.format, row.scoringMode, row.boardSize, row.boardCols) : 0,
        // A ladder is an individual leaderboard — teams are optional there, so never nag for them.
        needsTeams: row ? !isLadderFormat(row.format) : false,
      };
    }),
    feesOwed: feeCounts.owed,
    feesToSign: feeCounts.toSign,
    oldestFeeDays: daysSince(oldestHeldFee, now),
    feeEvents,
    pendingVerifications: provisionalCount,
    joinRequests,
    coHostInvites,
    canAnswerCoHost: atLeast(session?.role, 'admin'),
    pendingSignups: {
      count: pendingSignupEvents.reduce((n, e) => n + e.count, 0),
      events: pendingSignupEvents,
    },
    accountChangeRequests: accountChangeCount,
    rosterSize: creator ? undefined : activeMembers,
    // A big free clan, the week something of theirs finished: the one plan nudge (app/admin/plan).
    plan:
      planOf(clan.plan).id === 'free' && activeMembers > (PLANS.free.memberCap ?? Infinity)
        ? (() => {
            const just = index.find(
              (i) => i.status === 'ended' && i.endDate && now - Date.parse(i.endDate) < 7 * 86_400_000,
            );
            return just ? { members: activeMembers, freeCap: PLANS.free.memberCap ?? 0, justFinished: just.title } : null;
          })()
        : null,
    flaggedProofs: {
      count: flaggedProofEvents.reduce((n, e) => n + e.count, 0),
      events: flaggedProofEvents,
    },
    guideUpdates: await pendingUpdateCount(clan.id),
    gap: gap
      ? {
          days: gap.days,
          startsInDays: Math.max(0, daysBetween(today, gap.start)),
          openEnded: gap.openEnded,
          // The last day something IS on, which is what "nothing after X" means to a reader.
          startsOn: addDays(gap.start, -1).toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'long',
          }),
        }
      : null,
    unscheduled,
    canReach,
    snoozed,
  });

  // A single logical action (e.g. verifying a member) writes several audit rows —
  // 'renamed' + 'claimed' + 'verified' — and a member can be touched repeatedly, so the
  // raw feed reads as a wall of identical "Verified · X" lines. Collapse by
  // (member, eventType): keep the most recent occurrence and tally repeats as a ×N badge.
  // Rows with no member (system events like clan-sync joins) are keyed by id so they
  // never merge together.
  const collapsedAudit: Array<(typeof rawRecentAudit)[number] & { count: number }> = [];
  const auditIndex = new Map<string, number>();
  for (const a of rawRecentAudit) {
    const key = a.clanMemberId != null ? `m${a.clanMemberId}:${a.eventType}` : `r${a.id}`;
    const existing = auditIndex.get(key);
    if (existing != null) {
      collapsedAudit[existing].count += 1;
    } else {
      auditIndex.set(key, collapsedAudit.length);
      collapsedAudit.push({ ...a, count: 1 });
    }
  }
  const recentAudit = collapsedAudit.slice(0, 10);

  const netRoster = joined7d - left7d;
  // The queue is already ordered most-pressing first (lib/adminAttention). Its head, unless it is
  // only the "all clear" line, becomes the Next step panel.
  const leadItem = queue.find((i) => i.severity !== 'clear') ?? null;

  return (
    <div>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="display display-lg text-4xl sm:text-[44px] font-semibold leading-tight">
            {new Date(now).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
          </h1>
          <p className="text-text-muted text-[15px] mt-2">
            {creator ? '' : `${activeMembers} on the roster, `}
            {runningLabel(countRunning(running))}, {openCount(queue)} {openCount(queue) === 1 ? 'thing' : 'things'} to do
          </p>
        </div>
        {/* Post to Discord was a page of its own; it is a button here now. */}
        {canPost && <PostToDiscordButton startOpen={(await searchParams).post === '1'} />}
      </header>

      {!creator && <MemberCapNotice status={capStatus} />}
      {/* The clan's trial from Anvil: the tier, the end date, and the one way to keep it (lib/planTrials). */}
      {!creator && (
        <div className="mb-6">
          <PlanTrialPanel clan={clan} canBuy={!!session && atLeast(session.role, 'owner')} planHref={await clanHref('/admin/plan')} />
        </div>
      )}

      {/* The owner's guide (lib/guidedFlows/clanSetup), for admins: every button leads to a page only
          they can open. It stays until every step is done; "Hide" in the old checklist or "Skip" in the
          wizard only folds it down to a Show guide control. */}
      {setup.guide && atLeast(session?.role, 'admin') && <GuidedFlow view={setup.guide} scope={clan.id} startDismissed={setup.dismissed} />}

      <NowBar running={running} nextUp={nextUp} now={now} canReach={canReach} />

      {/* The single most pressing thing, as the page's one forge panel: what to do next. */}
      {leadItem && <LeadCard item={leadItem} />}

      {/* What else needs a human — the reason this page exists. */}
      <section className="mt-8">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-lg flex items-center gap-2.5">
            <span className="molten-bar" />
            {leadItem ? 'Also waiting on you' : 'Needs you'}
            <span className="text-sm text-text-muted font-normal">
              {openCount(queue) === 0 ? 'all clear' : `${openCount(queue)} open`}
            </span>
          </h2>
          {canManageEvents && (
            <ClanLink href="/admin/events" className="tap-pad text-xs text-gold hover:text-gold-light">
              Manage events →
            </ClanLink>
          )}
        </div>
        {/* One list, not a card per item: ten cards pushed Pulse off the screen. The first few show,
            the rest fold under "Show N more". */}
        <AttentionList items={queue.filter((item) => item !== leadItem)} />
      </section>

      {/* Measurements, not counts. */}
      <section className="mt-8">
        <h2 className="font-semibold flex items-center gap-2 mb-3">
          <span className="molten-bar" />
          Pulse
          <span className="text-xs text-text-muted font-normal">last 7 days</span>
        </h2>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {!creator && (
            <PulseTile
              label="Roster"
              value={activeMembers}
              delta={netRoster}
              sub={`${joined7d} joined · ${left7d} left`}
              href="/admin/people"
            />
          )}
          {!creator && (
            <PulseTile
              label="Played this week"
              value={playedThisWeek}
              share={activeMembers > 0 ? playedThisWeek / activeMembers : 0}
              sub={`of ${activeMembers} · only members running the plugin report in`}
              href="/admin/people"
            />
          )}
          {/* A measurement is worth reading whoever you are; only the link is an admin's. */}
          <PulseTile
            label="Tiles completed"
            value={completions7d}
            delta={completions7d - completionsPrev7d}
            sub={
              running.length > 0
                ? `across ${running.length} live ${running.length === 1 ? 'event' : 'events'}`
                : 'nothing running'
            }
            href={canManageEvents ? '/admin/events' : null}
          />
          <PulseTile
            label="Fees and newcomers"
            value={feeCounts.owed + feeCounts.toSign + provisionalCount}
            warn={feeCounts.toSign + provisionalCount > 0}
            sub={`${feeCounts.toSign} fees to sign off, ${feeCounts.owed} to collect, ${provisionalCount} newcomers to verify`}
            // Fees only when there are fees; otherwise "3 to verify" sent the reader to an empty Fees page.
            href={
              feeCounts.owed + feeCounts.toSign === 0 && provisionalCount > 0 && canReach('/admin/people/joining')
                ? '/admin/people/joining'
                : canReach('/admin/fees')
                  ? '/admin/fees'
                  : canReach('/admin/people/joining')
                    ? '/admin/people/joining'
                    : null
            }
          />
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-3 mt-8">
        <div className="lg:col-span-2 space-y-8">
          <Runway items={onCalendar} today={today} weeks={RUNWAY_WEEKS} />
          <Activity rows={recentAudit} now={now} />
        </div>

        <aside className="space-y-6">
          <Snapshot
            running={running}
            activeMembers={activeMembers}
            provisionalCount={provisionalCount}
            feeCounts={feeCounts}
            canOpenFees={canReach('/admin/fees')}
            unscheduled={unscheduled.length}
            creator={creator}
          />
        </aside>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------------------
   Now — what is live this second, and what rolls next.
   --------------------------------------------------------------------------- */

/** How many running things the Now bar draws in full; the rest are counted in one line under them. */
const NOW_BAR_SHOWN = 2;

function NowBar({
  running,
  nextUp,
  now,
  canReach,
}: {
  running: ScheduleItem[];
  nextUp: ScheduleItem | undefined;
  now: number;
  /** A moderator reads the same strip but cannot open an event, so titles stop being links. */
  canReach: (href: string) => boolean;
}) {
  // One question asked once, rather than per event: every item here lives under /admin/events.
  const canOpenEvents = canReach('/admin/events');
  return (
    <div className="grid gap-px sm:grid-cols-2 rounded-xl overflow-hidden border border-card-border bg-card-border">
      <div className="bg-card-bg p-4">
        {running.length === 0 ? (
          <>
            <div className="text-[10px] uppercase tracking-[0.18em] text-text-muted/70">Running now</div>
            <div className="mt-2 text-sm text-text-muted">
              Nothing is live.{' '}
              <ClanLink href="/admin/schedule" className="text-gold hover:underline">
                Check the schedule →
              </ClanLink>
            </div>
          </>
        ) : (
          running.slice(0, NOW_BAR_SHOWN).map((it, i) => {
            const start = Date.parse(it.startDate!);
            // Open-ended: no finish line to measure against, so no countdown and a full bar.
            const end = it.endDate ? Date.parse(it.endDate) : null;
            const pct = end == null ? 100 : end > start ? Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100)) : 0;
            return (
              <div key={`${it.kind}-${it.id}`} className={i > 0 ? 'mt-4 pt-4 border-t border-card-border' : ''}>
                <div className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-accent-green-light" />
                  <span className="text-[10px] uppercase tracking-[0.18em] text-accent-green-light">
                    Running now
                  </span>
                  <span className="ml-auto text-[10px] text-text-muted">
                    {end == null ? 'no end date' : remaining(end, now)}
                  </span>
                </div>
                {canOpenEvents ? (
                  <ClanLink href={it.href} className="tap-pad block mt-1.5 font-semibold hover:text-gold transition-colors">
                    {it.title}
                  </ClanLink>
                ) : (
                  <div className="mt-1.5 font-semibold">{it.title}</div>
                )}
                <div className="text-xs text-text-muted mt-0.5">
                  {it.badge} · {it.headline}
                </div>
                <div className="h-1.5 rounded-full bg-brown-dark mt-2.5 overflow-hidden">
                  <span className="block h-full rounded-full bg-accent-green" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })
        )}
        {/* The header counts everything running; say where the ones not drawn here are. */}
        {running.length > NOW_BAR_SHOWN && (
          <ClanLink href="/admin/schedule" className="tap-pad mt-3 block text-xs text-gold hover:underline">
            and {runningParts(countRunning(running.slice(NOW_BAR_SHOWN)))} more running: see the schedule →
          </ClanLink>
        )}
      </div>

      <div className="bg-card-bg p-4">
        <div className="flex items-center gap-2">
          <span className="text-[10px] uppercase tracking-[0.18em] text-blue-300">Up next</span>
          {nextUp && (
            <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-300">
              {untilLabel(Date.parse(nextUp.startDate!), now)}
            </span>
          )}
        </div>
        {nextUp ? (
          <>
            {canOpenEvents ? (
              <ClanLink href={nextUp.href} className="tap-pad block mt-1.5 font-semibold hover:text-gold transition-colors">
                {nextUp.title}
              </ClanLink>
            ) : (
              <div className="mt-1.5 font-semibold">{nextUp.title}</div>
            )}
            <div className="text-xs text-text-muted mt-0.5">
              {nextUp.badge} · {nextUp.headline}
            </div>
            <div className="text-[11px] text-text-muted/70 mt-2.5">
              {new Date(nextUp.startDate!).toLocaleDateString()} →{' '}
              {nextUp.endDate ? new Date(nextUp.endDate).toLocaleDateString() : 'no end date'}
            </div>
          </>
        ) : (
          <div className="mt-2 text-sm text-text-muted">
            Nothing queued.{' '}
            {canReach('/admin/events/new') ? (
              <ClanLink href="/admin/events/new" className="text-gold hover:underline">
                Schedule one →
              </ClanLink>
            ) : (
              <span className="text-text-muted/70">An admin schedules the next one.</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The last day an item covers. An open-ended board (no end date) runs until someone ends it, so it
 * reaches `horizon` — the far edge of whatever window is being drawn.
 */
function endDayOf(item: ScheduleItem, horizon: Date): Date {
  return item.endDate ? dayOf(item.endDate) : horizon;
}

function remaining(end: number, now: number): string {
  const ms = end - now;
  if (ms <= 0) return 'ending';
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return `${days}d left`;
  return `${Math.max(1, Math.floor(ms / 3_600_000))}h left`;
}

function untilLabel(start: number, now: number): string {
  const ms = start - now;
  if (ms <= 0) return 'now';
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return `in ${days}d`;
  return `in ${Math.max(1, Math.floor(ms / 3_600_000))}h`;
}

/* ---------------------------------------------------------------------------
   One decision per card: what, why, and the button.
   --------------------------------------------------------------------------- */

const SEVERITY_STYLE: Record<Severity, { rail: string; chip: string; mark: string }> = {
  critical: { rail: 'border-l-accent-red', chip: 'bg-accent-red/15 text-red-300', mark: '!' },
  warn: { rail: 'border-l-yellow-500', chip: 'bg-yellow-500/15 text-yellow-400', mark: '!' },
  info: { rail: 'border-l-blue-500', chip: 'bg-blue-500/15 text-blue-300', mark: 'i' },
  clear: { rail: 'border-l-accent-green', chip: 'bg-accent-green/15 text-accent-green-light', mark: '✓' },
};

/** The one thing to do next — the dashboard's forge panel. */
function LeadCard({ item }: { item: AttentionItem }) {
  return (
    <section className="forge-panel px-6 sm:px-7 py-6 mt-6">
      <div className="text-[13px] text-gold">Your next step</div>
      <h2 className="display text-[28px] sm:text-[32px] font-semibold leading-tight mt-1.5">{item.title}</h2>
      <p className="text-[#cbbfa9] mt-2 max-w-[56ch] leading-relaxed">{item.detail}</p>
      <div className="mt-5 flex flex-wrap items-center gap-4">
        <ClanLink href={item.href} className="molten-btn">
          {item.action}
        </ClanLink>
        {item.snoozable && <SnoozeButton itemKey={item.key} title={item.title} />}
      </div>
    </section>
  );
}

const SHOWN = 4;

function AttentionList({ items }: { items: AttentionItem[] }) {
  if (!items.length) return null;
  const rest = items.slice(SHOWN);
  return (
    <div className="overflow-hidden rounded-xl border border-card-border bg-card-bg">
      <ul className="divide-y divide-card-border">
        {items.slice(0, SHOWN).map((item) => <AttentionRow key={item.key} item={item} />)}
      </ul>
      {rest.length > 0 && (
        <details className="group border-t border-card-border">
          <summary className="cursor-pointer list-none px-4 py-2.5 text-xs text-text-muted hover:text-gold group-open:hidden">
            Show {rest.length} more
          </summary>
          <ul className="divide-y divide-card-border">
            {rest.map((item) => <AttentionRow key={item.key} item={item} />)}
          </ul>
        </details>
      )}
    </div>
  );
}

function AttentionRow({ item }: { item: AttentionItem }) {
  const s = SEVERITY_STYLE[item.severity];
  return (
    <li className={`flex items-center gap-3 px-4 py-2.5 ${item.severity === 'clear' ? 'opacity-70' : 'transition-colors hover:bg-card-bg-hover'}`}>
      <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md text-[11px] font-bold ${s.chip}`} aria-hidden>
        {s.mark}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{item.title}</div>
        <div className="truncate text-xs text-text-muted" title={item.detail}>{item.detail}</div>
      </div>
      {/* "I know" sits BEFORE the action, quieter than it, and only where the queue allows it. */}
      {item.snoozable && <SnoozeButton itemKey={item.key} title={item.title} />}
      <ClanLink
        href={item.href}
        className={`shrink-0 rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
          item.severity === 'critical'
            ? 'bg-gold text-brown-dark hover:bg-gold-light'
            : 'border border-card-border hover:border-gold/40 hover:text-gold'
        }`}
      >
        {item.action}
      </ClanLink>
    </li>
  );
}

/* ---------------------------------------------------------------------------
   Pulse — a number that means something next to the number it moved from.
   --------------------------------------------------------------------------- */

function PulseTile({
  label,
  value,
  delta,
  share,
  sub,
  warn,
  href,
}: {
  label: string;
  value: number;
  delta?: number;
  share?: number;
  sub: string;
  warn?: boolean;
  /** null when this reader cannot open the page — the tile still renders, as plain text. */
  href: string | null;
}) {
  const body = (
    <>
      <div className="text-[10px] uppercase tracking-[0.15em] text-text-muted/70">{label}</div>
      <div className="flex items-baseline gap-2 mt-1">
        <span className={`text-2xl font-semibold tabular-nums ${warn ? 'text-yellow-400' : ''}`}>{value}</span>
        {delta != null && delta !== 0 && (
          <span
            className={`text-xs font-semibold tabular-nums ${
              delta > 0 ? 'text-accent-green-light' : 'text-accent-red'
            }`}
          >
            {delta > 0 ? '+' : ''}
            {delta}
          </span>
        )}
        {share != null && (
          <span className="text-xs text-text-muted tabular-nums">{Math.round(share * 100)}%</span>
        )}
      </div>
      {share != null && (
        <div className="h-1 rounded-full bg-brown-dark mt-2.5 overflow-hidden">
          <span className="block h-full rounded-full bg-gold" style={{ width: `${Math.round(share * 100)}%` }} />
        </div>
      )}
      <div className="text-[10px] text-text-muted/70 mt-2">{sub}</div>
    </>
  );
  const box = 'block border border-card-border rounded-xl bg-card-bg p-4';
  return href ? (
    <ClanLink href={href} className={`${box} hover:border-gold/40 transition-colors`}>
      {body}
    </ClanLink>
  ) : (
    <div className={box}>{body}</div>
  );
}

/* ---------------------------------------------------------------------------
   Runway — six weeks of bars, so overlap and holes are visible at a glance.

   The first cut drew bars into an unlabelled strip that started a week in the
   past, which put every event in the left third of a void: no dates to read a
   position against, bars too narrow to hold their own titles ("Boss of the
   W..."), and a large empty right-hand side that read as a rendering fault
   rather than as the thing it actually was — nothing scheduled.

   So: the window starts today (a dashboard looks forward, and that reclaims a
   seventh of the width), there is a real week axis to read against, a title
   that doesn't fit inside its bar is written beside it instead of being
   truncated, and empty stretches are drawn AS gaps, labelled.
   --------------------------------------------------------------------------- */

/** Below this share of the width a bar cannot hold a readable title, so it goes outside. */
const LABEL_INSIDE_MIN = 0.16;

const RUNWAY_ROW = 30;
/** The strip under the lanes the gap notes sit in. */
const GAP_NOTE_H = 14;

/** A one-day event is a hairline at six weeks' zoom; give every bar something to grab. */
const MIN_BAR_WIDTH = 2.5;

function Runway({ items, today, weeks }: { items: ScheduleItem[]; today: Date; weeks: number }) {
  const from = today;
  const to = addDays(today, weeks * 7);
  const total = daysBetween(from, to) + 1;
  const pct = (days: number) => (days / total) * 100;

  const inWindow = items.filter((i) => endDayOf(i, to) >= from && dayOf(i.startDate!) <= to);

  // Lane packing reserves room for the LABEL, not just the bar.
  //
  // A two-day event is far too narrow to hold its title, so the title is written beside it — but
  // pack on the bar alone and the next event in that lane starts right where the label goes, and
  // the words land on top of a bar. Padding each span to at least label width means anything that
  // would collide gets its own lane instead, and the collision can't occur at all.
  const labelDays = Math.max(1, Math.ceil(total * LABEL_INSIDE_MIN));
  const laid = packLanes(inWindow, (i) => {
    const start = dayOf(i.startDate!);
    const end = endDayOf(i, to);
    // Measure the VISIBLE extent, not the whole event: something already under way is clipped at
    // today, so a week-long competition three days from its end draws as a three-day sliver and
    // still needs label room beside it.
    const visibleStart = start < from ? from : start;
    const needsLabel = daysBetween(visibleStart, end) < labelDays;
    return { start, end: needsLabel ? addDays(visibleStart, labelDays) : end };
  });
  const lanes = Math.max(1, Math.max(0, ...laid.map((l) => l.lane)) + 1);

  // Week ticks to read a bar's position against. Without these the strip is a void.
  const ticks: Date[] = [];
  for (let d = new Date(from); d <= to; d = addDays(d, 7)) ticks.push(new Date(d));

  // Empty stretches, drawn as what they are. Two days of nothing isn't news; a fortnight is.
  const gaps = findGaps(
    inWindow.map((i) => ({ start: dayOf(i.startDate!), end: endDayOf(i, to) })),
    from,
    to,
    3,
  );

  return (
    <section>
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-semibold flex items-center gap-2">
          <span className="molten-bar" />
          Runway
          <span className="text-xs text-text-muted font-normal">next {weeks} weeks</span>
        </h2>
        <ClanLink href="/admin/schedule" className="tap-pad text-xs text-gold hover:text-gold-light">
          Full schedule →
        </ClanLink>
      </div>

      <div className="border border-card-border rounded-xl bg-card-bg p-4 overflow-hidden">
        {/* Axis */}
        <div className="relative h-4 mb-1.5">
          {ticks.map((t, i) => (
            <span
              key={i}
              className="absolute top-0 text-[9px] text-text-muted/70 tabular-nums whitespace-nowrap"
              // A label that starts in the last tenth is hung to the LEFT of its line: it used to run
              // past the card's edge and get cut off on a phone.
              style={{ left: `${pct(daysBetween(from, t))}%`, transform: pct(daysBetween(from, t)) > 88 ? 'translateX(-100%) translateX(-3px)' : undefined }}
            >
              {i === 0 ? 'today' : t.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
            </span>
          ))}
        </div>

        {/* The lanes, plus a strip under them for the gap notes: centred in the lanes they printed
            straight over a short event's title written beside its bar. */}
        <div className="relative" style={{ height: `${lanes * RUNWAY_ROW + (gaps.length ? GAP_NOTE_H : 0)}px` }}>
          {/* Week gridlines, behind everything */}
          {ticks.map((t, i) => (
            <span
              key={i}
              className={`absolute top-0 bottom-0 w-px pointer-events-none ${
                i === 0 ? 'bg-gold/40' : 'bg-card-border/60'
              }`}
              style={{ left: `${pct(daysBetween(from, t))}%` }}
              aria-hidden
            />
          ))}

          {/* Where coverage stops.
              An outlined box, and then a hatched fill, both made emptiness the loudest object on
              the strip — when what it is is nothing being there. The bars already show that; all
              this has to do is name the boundary. A hairline where cover ends, and a label. */}
          {gaps.map((g, i) => {
            const left = pct(daysBetween(from, g.start));
            if (left > 96) return null;
            return (
              <ClanLink
                key={`gap-${i}`}
                href="/admin/schedule"
                title={
                  g.openEnded
                    ? `Nothing scheduled after ${addDays(g.start, -1).toLocaleDateString()}`
                    : `Nothing scheduled for ${g.days} days`
                }
                // Past the middle the words hang to the LEFT of the line: to its right they ran off the
                // card on a phone and were cut off.
                style={left > 55 ? { right: `${100 - left}%` } : { left: `${left}%` }}
                className={`absolute inset-y-0 flex items-end gap-2 pb-0.5 border-dashed ${left > 55 ? 'pr-2 border-r' : 'pl-2 border-l'} border-yellow-500/30 text-[9px] leading-none text-text-muted/60 hover:text-yellow-500/80 transition-colors whitespace-nowrap`}
              >
                {/* An open-ended gap has no honest length — only a start. */}
                {g.openEnded ? 'nothing scheduled beyond here' : `${g.days}d clear`}
              </ClanLink>
            );
          })}

          {inWindow.length === 0 ? (
            <p className="absolute inset-0 grid place-items-center text-sm text-text-muted">
              Nothing runs in the next {weeks} weeks.{' '}
              <ClanLink href="/admin/events/new" className="text-gold hover:underline ml-1">
                Schedule something →
              </ClanLink>
            </p>
          ) : (
            laid.map((l) => {
              // Real dates for drawing; l.end carries the label padding and would overstate it.
              const realStart = dayOf(l.item.startDate!);
              const realEnd = endDayOf(l.item, to);
              const rawLeft = pct(daysBetween(from, realStart));
              const left = Math.max(0, rawLeft);
              const width = Math.max(
                MIN_BAR_WIDTH,
                Math.min(100 - left, pct(daysBetween(realStart, realEnd) + 1) + Math.min(0, rawLeft)),
              );
              // Already under way when the window opens: flatten the left edge rather than
              // pretending it starts today.
              const clipped = rawLeft < 0;
              const tone =
                l.item.status === 'running'
                  ? 'bg-accent-green/20 text-accent-green-light border-accent-green/50'
                  : l.item.status === 'upcoming'
                    ? l.item.kind === 'board'
                      ? 'bg-gold/20 text-gold-light border-gold/50'
                      : l.item.kind === 'clanevent'
                        ? 'bg-teal-400/15 text-teal-300 border-teal-400/50'
                        : 'bg-blue-500/20 text-blue-300 border-blue-500/50'
                    : 'bg-text-muted/10 text-text-muted border-text-muted/30';
              const inside = width / 100 >= LABEL_INSIDE_MIN;
              return (
                <div key={`${l.item.kind}-${l.item.id}`}>
                  <ClanLink
                    href={l.item.href}
                    title={`${l.item.title} · ${l.item.headline}${l.item.endDate ? '' : ' · no end date'}`}
                    style={{ left: `${left}%`, width: `${width}%`, top: `${l.lane * RUNWAY_ROW}px` }}
                    className={`tap-pad absolute h-[24px] border flex items-center px-2 text-[10px] font-semibold overflow-hidden max-sm:overflow-visible whitespace-nowrap hover:brightness-125 transition-[filter] ${tone} ${
                      clipped ? 'rounded-r-md border-l-0' : 'rounded-md'
                    }`}
                  >
                    {inside && <span className="truncate min-w-0">{l.item.title}</span>}
                  </ClanLink>
                  {/* A bar too narrow to hold its title gets it alongside, rather than as "Bo…". */}
                  {!inside && (
                    <ClanLink
                      href={l.item.href}
                      style={{ left: `calc(${left + width}% + 6px)`, top: `${l.lane * RUNWAY_ROW}px` }}
                      className="tap-pad absolute h-[24px] flex items-center text-[10px] text-text-muted hover:text-foreground whitespace-nowrap max-w-[45%] overflow-hidden max-sm:overflow-visible"
                    >
                      <span className="truncate">{l.item.title}</span>
                    </ClanLink>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------------------
   Activity — grouped by day, written as sentences.
   --------------------------------------------------------------------------- */

/** Both timestamp formats, rendered in the reader's own timezone. See lib/dbTime. */
function formatDay(stamp: string): string {
  const ms = parseStamp(stamp);
  return ms == null
    ? '—'
    : new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
}

function formatTime(stamp: string): string {
  const ms = parseStamp(stamp);
  return ms == null ? '' : new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

const AUDIT_TONE: Record<string, string> = {
  joined: 'bg-accent-green/15 text-accent-green-light',
  left: 'bg-accent-red/15 text-red-300',
  verified: 'bg-accent-green/15 text-accent-green-light',
  claimed: 'bg-accent-green/15 text-accent-green-light',
  user_signed_up: 'bg-accent-green/15 text-accent-green-light',
  renamed: 'bg-gold/15 text-gold',
  rank_changed: 'bg-gold/15 text-gold',
};

function Activity({
  rows,
  now,
}: {
  rows: Array<{
    id: number;
    eventType: string;
    notes: string | null;
    occurredAt: string;
    memberRsn: string | null;
    actorName: string | null;
    actorUsername: string | null;
    count: number;
  }>;
  now: number;
}) {
  // Group by calendar day so the feed reads as "today, then yesterday" rather than a wall with
  // a date stamped on every line.
  const groups: { label: string; rows: typeof rows }[] = [];
  const todayKey = dayKey(now);
  const yesterdayKey = dayKey(now, 1);
  for (const row of rows) {
    const key = row.occurredAt.slice(0, 10);
    const label =
      key === todayKey
        ? 'Today'
        : key === yesterdayKey
          ? 'Yesterday'
          : formatDay(row.occurredAt);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.rows.push(row);
    else groups.push({ label, rows: [row] });
  }

  return (
    <section>
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-semibold flex items-center gap-2">
          <span className="molten-bar" />
          Activity
        </h2>
        <ClanLink href="/admin/clan/audit" className="text-xs text-gold hover:text-gold-light">
          Full log →
        </ClanLink>
      </div>

      {rows.length === 0 ? (
        <div className="text-center py-6 border border-dashed border-card-border rounded-xl text-sm text-text-muted">
          Nothing logged yet.
        </div>
      ) : (
        <div className="border border-card-border rounded-xl bg-card-bg overflow-hidden">
          {groups.map((g) => (
            <div key={g.label}>
              <div className="px-4 py-2 bg-brown-dark/40 border-b border-card-border text-[10px] uppercase tracking-[0.14em] text-text-muted/70">
                {g.label}
              </div>
              <ul className="divide-y divide-card-border">
                {g.rows.map((a) => (
                  <li key={a.id} className="px-4 py-2.5 flex items-center gap-3">
                    <span
                      className={`w-6 h-6 shrink-0 rounded-lg grid place-items-center text-[11px] ${
                        AUDIT_TONE[a.eventType] ?? 'bg-brown-light text-text-muted'
                      }`}
                    >
                      {a.eventType === 'left' ? '−' : a.eventType === 'joined' ? '+' : '·'}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm">
                        {a.memberRsn && <span className="font-semibold">{a.memberRsn}</span>}
                        {a.memberRsn && ' '}
                        <span className="text-text-muted">{FEED_WORDS[a.eventType] ?? a.eventType.replace(/_/g, ' ')}</span>
                        {a.count > 1 && (
                          <span className="ml-1.5 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-gold/15 text-gold/90 align-middle">
                            ×{a.count}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-text-muted/70 truncate">
                        {(a.actorName || a.actorUsername) && <>by {a.actorName || a.actorUsername}</>}
                        {(a.actorName || a.actorUsername) && a.notes && ' · '}
                        {a.notes}
                      </div>
                    </div>
                    <span className="text-[11px] text-text-muted/70 shrink-0 tabular-nums">
                      {formatTime(a.occurredAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------------------
   Snapshot — the rest of the clan in one column of links.
   --------------------------------------------------------------------------- */

function Snapshot({
  running,
  activeMembers,
  provisionalCount,
  feeCounts,
  canOpenFees,
  unscheduled,
  creator = false,
}: {
  running: ScheduleItem[];
  activeMembers: number;
  provisionalCount: number;
  feeCounts: { owed: number; toSign: number };
  /** The fee rows link to /admin/fees, which only a treasurer or admin may open. */
  canOpenFees: boolean;
  unscheduled: number;
  /** A creator space: the roster and weekly rows mean nothing there. */
  creator?: boolean;
}) {
  const weekly = running.find((r) => r.kind === 'weekly');
  return (
    <section>
      <h2 className="font-semibold flex items-center gap-2 mb-3">
        <span className="molten-bar" />
        Snapshot
      </h2>
      <div className="border border-card-border rounded-xl bg-card-bg divide-y divide-card-border">
        {!creator && (
          <SnapshotRow
            label="This week's competition"
            value={weekly?.title ?? 'none running'}
            // The competition itself when there is one — /admin/weekly is where you SCHEDULE one now,
            // which is the wrong answer to "what is running".
            href={weekly ? weekly.href : '/admin/weekly'}
          />
        )}
        {!creator && (
          <SnapshotRow
            label="Pending mod review"
            value={`${provisionalCount} member${provisionalCount === 1 ? '' : 's'}`}
            href="/admin/people/joining"
            emphasize={provisionalCount > 0}
          />
        )}
        {!creator && <SnapshotRow label="Roster size" value={`${activeMembers} active`} href="/admin/people" />}
        {canOpenFees && (
          <SnapshotRow
            label="Fees to collect"
            value={`${feeCounts.owed} fee${feeCounts.owed === 1 ? '' : 's'}`}
            href="/admin/fees"
            emphasize={feeCounts.owed > 0}
          />
        )}
        {canOpenFees && feeCounts.toSign > 0 && (
          <SnapshotRow label="Fees awaiting sign-off" value={`${feeCounts.toSign} paid`} href="/admin/fees" />
        )}
        {unscheduled > 0 && (
          <SnapshotRow
            label="Boards without dates"
            value={`${unscheduled} waiting`}
            href="/admin/schedule"
            emphasize
          />
        )}
      </div>
    </section>
  );
}

function SnapshotRow({
  label,
  value,
  href,
  emphasize,
}: {
  label: string;
  value: string;
  href: string;
  emphasize?: boolean;
}) {
  return (
    <ClanLink
      href={href}
      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-card-bg-hover transition-colors"
    >
      <div className="min-w-0">
        <div className="text-[11px] uppercase tracking-wider text-text-muted">{label}</div>
        <div className={`text-sm font-medium truncate ${emphasize ? 'text-yellow-400' : ''}`}>{value}</div>
      </div>
      <span className="text-text-muted text-xs">→</span>
    </ClanLink>
  );
}
