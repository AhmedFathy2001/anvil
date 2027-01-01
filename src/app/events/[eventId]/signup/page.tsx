import { isLinkPreviewBot } from '@/lib/linkPreviewBot';
import type { Metadata } from 'next';
import { eventPageMetadata } from '@/lib/eventPageMetadata';
import { db } from '@/db';
import { inviteSignupWindow } from '@/lib/teamInvites';
import { isEventOver } from '@/lib/eventLock';
import { accountCap } from '@/lib/accountCap';
import { requireEventForParticipantPage } from '@/lib/eventScope';
import { otherCharactersFor, signupSeatsFor } from '@/lib/eventSeats';
import EventApiHost from '@/components/EventApiHost';
import { accounts, clanRoster, eventParticipants, eventSignups, events, signupFees, surveyQuestions, teamInvites, teams } from '@/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { verifyUser } from '@/lib/auth';
import { parseProfile, signupWindowState, signupEditState } from '@/lib/signup';
import { checkInvite, isWellFormedToken } from '@/lib/teamInvites';
import { clanHref } from '@/lib/clanPath';
import { countApprovedSignups, countPaidEntries, computePrizePool } from '@/lib/prizePool';
import { eventPoolGp } from '@/lib/coffer';
import { parseEventRules } from '@/lib/eventRules';
import PrizePoolHero from '@/components/PrizePoolHero';
import SignupForm from './SignupForm';
import { memberAccounts } from '@/lib/entryFee';
import { standardFee } from '@/lib/entryFeeMath';
import { toQuestionView } from '@/lib/survey';
import { clanSidesFor } from '@/lib/perClanTeams';
import { isTeamFull, placementOf } from '@/lib/teamPlacement';
import { loadAccountEvidence } from '@/lib/capabilityDb';
import { activitySpecs } from '@/lib/capabilityData';
import { suggestSignup } from '@/lib/capability';
import { SKILLS } from '@/lib/constants';

const isEditingActiveSignup = (s: { status: string } | null) => !!s && s.status !== 'withdrawn';
import { teamLoads } from '@/lib/teamPlacementDb';
import { resolveClanById } from '@/lib/clanContext';
import { clanKindOf, streamedEvent } from '@/lib/creatorSpaces';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { staffOfClan } from '@/lib/eventAccess';
import { friendsHostOfEvent } from '@/lib/friendEvents';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ eventId: string }> }): Promise<Metadata> {
  return eventPageMetadata((await params).eventId, 'signup');
}

export default async function EventSignupPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<{ invite?: string }>;
}) {
  const { eventId } = await params;
  const { invite: inviteToken } = await searchParams;
  const id = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  const { apiPrefix } = await requireEventForParticipantPage(id);
  if (!Number.isFinite(id)) notFound();

  const session = await verifyUser();
  // A chat app unfurling the link: let it read this page's own card instead of the login page's.
  if (!session && (await isLinkPreviewBot())) return <p className="p-6 text-text-muted">Sign in to sign up for this event.</p>;
  if (!session) {
    // Back to THIS page afterwards, prefix AND invite intact. The prefix because `/login` is the
    // platform's and a bare `/events/<id>/signup` is not a page — the return bounced to the apex and
    // 404'd whoever followed it. The token because dropping it does something quieter and worse: the
    // page still renders, so an invited player lands in the draft pool needing a host's approval,
    // and neither they nor the host can see that a link decided it.
    const back = `/events/${id}/signup${isWellFormedToken(inviteToken) ? `?invite=${inviteToken}` : ''}`;
    redirect(`/login?return=${encodeURIComponent(await clanHref(back))}`);
  }

  const event = await db.query.events.findFirst({ where: eq(events.id, id) });
  if (!event) notFound();
  // A friends host's undated event is open to its invite link's people (lib/signup signupWindowState).
  const friendsKind = (await friendsHostOfEvent(event.id)) != null ? 'friends' : null;

  // Arrived through a team's invite link (lib/teamInvites). The token is re-checked when the form
  // posts — this only decides whether to SAY where they're heading, so a stale link can't promise
  // a seat it no longer has.
  let invite: { token: string; teamId: number; teamName: string } | null = null;
  let lateInvite = false;
  if (isWellFormedToken(inviteToken)) {
    const row = await db.query.teamInvites.findFirst({ where: eq(teamInvites.token, inviteToken!) });
    const window = signupWindowState({
      signupOpensAt: event.signupOpensAt,
      signupDeadline: event.signupDeadline,
      startDate: event.startDate,
      signupsEnabled: event.signupsEnabled,
      hostKind: friendsKind,
    });
    // The invite is the host's consent, so a running event still takes a late joiner (lib/teamInvites).
    const effective = inviteSignupWindow(window, isEventOver(event));
    if (checkInvite(row, { now: new Date().getTime(), eventId: id, signupsOpen: effective.open }).ok && row) {
      lateInvite = !window.open && effective.open;
      const team = await db.query.teams.findFirst({ where: eq(teams.id, row.teamId) });
      if (team) invite = { token: row.token, teamId: team.id, teamName: team.name };
    }
  }

  // SCOPED TO THE EVENT'S CLAN. A sign-up seat (event_signups.clan_member_id) has to be a seat in the
  // event's own clan, so the character options are the person's seats HERE — not across every clan.
  // Without the clanId filter, someone with the same character seated in two clans (a member of one,
  // a guest of another) saw that character listed once per seat: "Playing as … Denoverse, Denoverse".
  // On a co-hosted event an accepted co-host's seats count too (lib/eventSeats), one per character.
  const seatRows = session.playerId == null ? [] : await signupSeatsFor(event, session.playerId);
  // Their characters outside the clans running this, offered after the ones that are in them.
  const others = session.playerId == null ? [] : await otherCharactersFor(event, session.playerId, seatRows);
  const myAccounts = seatRows.map((a) => ({
        id: a.id,
        rsn: a.rsn,
        isPrimary: a.isPrimary,
        verifiedAt: a.verifiedAt,
        verificationMethod: a.verificationMethod,
        provisional: a.provisional,
      }));

  // Characters the plugin has already reported from (accounts.live_stats_at), so the form skips the
  // "run the plugin" line for them.
  const pluginSeenIds = seatRows.length
    ? await (async () => {
        // clan-scope: global -- the subject is a PERSON's own characters, by id.
        const seen = new Set(
          (await db.select({ id: accounts.id, at: accounts.liveStatsAt }).from(accounts).where(inArray(accounts.id, seatRows.map((r) => r.accountId))))
            .filter((r) => r.at != null)
            .map((r) => r.id),
        );
        return seatRows.filter((r) => seen.has(r.accountId)).map((r) => r.id);
      })()
    : [];

  const maxAccounts = accountCap(event.maxAccountsPerPerson);
  // Only asked when there is no seat here: "link a character" vs "not on this clan's list yet".
  const hasAnyCharacter =
    myAccounts.length === 0 && session.playerId != null
      ? // clan-scope: global -- the subject is a PERSON, whose characters span clans by design; scoped to their own.
        !!(await db.query.accounts.findFirst({ where: eq(accounts.playerId, session.playerId), columns: { id: true } }))
      : false;

  // All of this user's sign-up rows for the event (multi-account: possibly several). The profile lives
  // on ONE row (the primary account's); siblings carry '{}'. Pick that row as the representative for
  // prefill + status/withdraw banners, falling back to any active row (or any row when fully withdrawn).
  const allSignups = await db.query.eventSignups.findMany({
    where: and(eq(eventSignups.eventId, id), eq(eventSignups.userId, session.userId)),
  });
  // One turned down stays on record beside a later one with another character: the later one is theirs now.
  const standing = allSignups.filter((s) => s.status !== 'withdrawn');
  const activeSignups = standing.some((s) => s.status !== 'rejected') ? standing.filter((s) => s.status !== 'rejected') : standing;
  const signup =
    activeSignups.find((s) => s.profileData && s.profileData !== '{}') ??
    activeSignups[0] ??
    allSignups[0] ??
    null;
  const signedUpMemberIds = activeSignups.map((s) => s.clanMemberId);

  const fee = signup
    ? await db.query.signupFees.findFirst({ where: eq(signupFees.signupId, signup.id) })
    : null;

  // Multi-account per-account fee mode: a person owes a fee per entered account. Load them all (with
  // the account RSN) so the form can show each one's amount + status. Per-person mode has a single fee
  // (already `fee` above), so this list stays length ≤ 1 and the form hides it.
  const accountFees = activeSignups.length
    ? (
        // clan-scope: global -- the subject is a PERSON, whose seats span clans by design; scoped to their own.
        await db
          .select({ amount: signupFees.amount, status: signupFees.status, rsn: clanRoster.rsn })
          .from(signupFees)
          .innerJoin(eventSignups, eq(signupFees.signupId, eventSignups.id))
          .leftJoin(clanRoster, eq(eventSignups.clanMemberId, clanRoster.id))
          .where(inArray(signupFees.signupId, activeSignups.map((s) => s.id)))
      ).map((f) => ({ rsn: f.rsn ?? 'Account', amount: f.amount, status: f.status }))
    : [];

  let prefillProfile = signup ? parseProfile(signup.profileData) : {};
  let prefillClanMemberId = signup?.clanMemberId ?? null;
  if (!signup) {
    const prior = await db.query.eventSignups.findFirst({
      where: eq(eventSignups.userId, session.userId),
      orderBy: (s, { desc }) => [desc(s.signedUpAt)],
    });
    if (prior) {
      prefillProfile = parseProfile(prior.profileData);
      prefillClanMemberId = prior.clanMemberId;
    }
  }

  // First sign-up for this event: pre-tick what the entered accounts are doing now (lib/capability).
  // Their own answers still win — the form only ADDS suggestions, and labels them.
  let suggested: { bosses: string[]; skills: string[] } | undefined;
  if (!isEditingActiveSignup(signup) && seatRows.length) {
    try {
      const evidence = await loadAccountEvidence(seatRows.map((r) => r.accountId));
      const mine = seatRows.map((r) => evidence.get(r.accountId)).filter((e): e is NonNullable<typeof e> => !!e);
      suggested = suggestSignup(mine, activitySpecs(), SKILLS);
    } catch {
      /* suggestions are a convenience */
    }
  }

  // An existing, non-withdrawn sign-up is in "edit" mode, so it gets the payment-deadline
  // grace window; everyone else (new sign-up, or re-joining after withdrawal) uses the
  // normal sign-up window.
  const isEditingActive = !!signup && signup.status !== 'withdrawn';
  const window = isEditingActive
    ? signupEditState({
        signupOpensAt: event.signupOpensAt,
        signupDeadline: event.signupDeadline,
        startDate: event.startDate,
        signupsEnabled: event.signupsEnabled,
        paymentDeadline: event.paymentDeadline,
        hostKind: friendsKind,
      })
    : lateInvite
      ? { open: true as const, reason: null }
      : signupWindowState({
          signupOpensAt: event.signupOpensAt,
          signupDeadline: event.signupDeadline,
          startDate: event.startDate,
          signupsEnabled: event.signupsEnabled,
          hostKind: friendsKind,
        });

  // Headcount for the page stays "approved"; the pot counts only fees actually in.
  const [approvedCount, paid, cofferFunded] = await Promise.all([countApprovedSignups(id), countPaidEntries(id), eventPoolGp(id)]);
  const prizePool = computePrizePool({
    addedPrizePool: event.addedPrizePool,
    signupFee: event.signupFee,
    approvedCount,
    paidFeesGp: paid.gp,
    cofferFunded,
  });

  const eventRules = parseEventRules(event.rules);

  // The fee THIS viewer owes: what their entry was charged once they've entered, else the member or
  // guest fee by whether any character of theirs holds a member seat in a clan running the board.
  let viewerFee = fee?.amount ?? event.signupFee;
  if (!fee && event.guestSignupFee != null) {
    const theirs =
      session.playerId == null
        ? []
        : // clan-scope: global -- the subject is a PERSON, whose characters span clans by design; scoped to their own.
          (await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.playerId, session.playerId))).map((a) => a.id);
    const members = await memberAccounts(event, theirs);
    viewerFee = standardFee(event, members.size === 0);
  }

  // The board's own questions. Same model as the post-event survey, asked at the other end of the
  // event — scoped to this stage, or the wrap-up survey would appear on the entry form.
  const signupQuestions = (
    await db
      .select()
      .from(surveyQuestions)
      .where(and(eq(surveyQuestions.eventId, event.id), eq(surveyQuestions.stage, 'signup')))
  )
    .sort((a, b) => a.position - b.position)
    .map(toQuestionView);
  // Players-pick boards (lib/teamPlacement) list every team with how full it is: there the choice
  // seats them straight away, so a full team is shown and cannot be picked.
  const placement = placementOf(event);
  const choosableTeams = placement === 'pick'
    ? await teamLoads(event.id).then((ls) => ls.map((t) => ({ id: t.id, name: t.name, color: t.color ?? '', size: t.size, full: isTeamFull(t, event.teamCap, ls) })))
    : eventRules.teamChoice
    ? await db
        .select({ id: teams.id, name: teams.name, color: teams.color })
        .from(teams)
        .where(eq(teams.eventId, event.id))
        .orderBy(teams.name)
    : [];

  // The team they're ALREADY on, when they come back to edit. `requestedTeamId` is the answer to
  // "which team did you ask for", and approving the request clears nothing — but a player seated by
  // an admin, an invite link or a draft never had a request to begin with, so the form opened with
  // no team selected and refused to save until they picked one. Their actual roster spot is the
  // better answer to "which team", so it wins.
  const myAccountIds = myAccounts.map((a) => a.id);
  let seatedTeamId: number | null = null;
  if (myAccountIds.length > 0) {
    const seat = await db
      .select({ teamId: eventParticipants.teamId })
      .from(eventParticipants)
      .where(and(eq(eventParticipants.eventId, event.id), inArray(eventParticipants.clanMemberId, myAccountIds)))
      .limit(1);
    seatedTeamId = seat[0]?.teamId ?? null;
  }

  // Shown on the signed-up card ("Drenvox plays for Team 3"), and lets a full team stay pickable for the
  // person already on it.
  const seatedTeam =
    seatedTeamId != null
      ? ((await db.query.teams.findFirst({ columns: { id: true, name: true, color: true }, where: eq(teams.id, seatedTeamId) })) ?? null)
      : null;

  // Each clan is a team: which one each of their characters plays for, and the choice for a guest.
  const sides = event.teamFormation === 'per_clan' && !invite ? await clanSidesFor(event.id, seatRows.map((s) => s.accountId)) : null;
  const clanSides = sides?.teams.length
    ? {
        own: Object.fromEntries(seatRows.flatMap((s) => { const t = sides.own.get(s.accountId); return t ? [[s.id, t] as const] : []; })),
        // A guest starts on the side the rest of their characters play for, else the host's.
        startTeamId: [...sides.own.values()][0]?.id ?? sides.byClan.get(event.clanId)?.id ?? null,
      }
    : null;

  // A creator space's event: no member list to be missing from, so no "guest" wording either.
  // A streamed event (a creator space's, or a Streaming clan's open to viewers) gets the viewer's join flow.
  const hostClan = await resolveClanById(event.clanId);
  const creatorEvent = streamedEvent(hostClan, event);
  // For naming a character inline on this page (an in-game clan's event only).
  const inlineHost =
    hostClan && clanKindOf(hostClan.kind) === 'clan' && !creatorEvent
      ? {
          slug: hostClan.slug,
          name: hostClan.name,
          path: clanBasePath(hostClan),
          viewerIsStaff: session.playerId != null && (await staffOfClan(event.clanId, session.playerId)),
        }
      : null;

  return (
    <div className="max-w-2xl mx-auto">
      <EventApiHost eventId={event.id} prefix={apiPrefix} />
      <div className={`flex items-center gap-2 ${isEditingActive ? 'mb-5' : 'mb-2'}`}>
        <span className="w-1 h-7 bg-gold rounded-full" />
        <h1 className="text-2xl sm:text-3xl font-bold text-gold break-words min-w-0">{isEditingActive ? event.name : `Sign up: ${event.name}`}</h1>
      </div>
      {!isEditingActive && <p className="text-sm text-text-muted mb-6">
        {maxAccounts > 1
          ? `Pick ${event.maxAccountsPerPerson === 0 ? 'any' : `up to ${maxAccounts}`} of your linked accounts — they all play on the same team, and every one is tracked for this event.`
          : "One sign-up per Discord account. Pick the RSN you'll play with — that's the only account that'll be tracked for this event."}
      </p>}

      <PrizePoolHero
        prizePool={prizePool}
        signupFee={event.signupFee}
        addedPrizePool={event.addedPrizePool}
        approvedCount={paid.count}
        paidFeesGp={paid.gp}
      />

      <SignupForm
        eventId={event.id}
        fields={eventRules.signupFields}
        pluginSeenIds={pluginSeenIds}
        questions={signupQuestions}
        teamChoice={
          // Team-choice events (rules.teamChoice): the host built the teams, applicants name the one
          // they're joining, and approving the sign-up is what seats them. An invite link already
          // decided the team, so it wins — there is nothing left to choose.
          //
          // Players-pick (lib/teamPlacement) uses the same picker, but the pick seats them at once.
          (eventRules.teamChoice || placement === 'pick') && !invite
            ? {
                teams: choosableTeams,
                requestedTeamId: seatedTeamId ?? signup?.requestedTeamId ?? null,
                mode: placement === 'pick' ? 'pick' : 'request',
                cap: placement === 'pick' ? event.teamCap : null,
              }
            : clanSides && sides
              ? { teams: sides.teams, requestedTeamId: signup?.requestedTeamId ?? clanSides.startTeamId, mode: 'clan' }
              : null
        }
        clanSides={clanSides?.own ?? null}
        placement={invite ? null : placement}
        seatedTeam={seatedTeam}
        event={{
          signupFee: viewerFee,
          signupOpensAt: event.signupOpensAt,
          signupDeadline: event.signupDeadline,
          captainSelectionDeadline: event.captainSelectionDeadline,
          startDate: event.startDate,
        }}
        myAccounts={myAccounts}
        otherCharacters={others}
        guestFee={event.guestSignupFee}
        hasAnyCharacter={hasAnyCharacter}
        maxAccounts={maxAccounts}
        signedUpMemberIds={signedUpMemberIds}
        accountFees={accountFees}
        existingSignup={
          signup
            ? {
                id: signup.id,
                clanMemberId: signup.clanMemberId,
                status: signup.status,
                profile: parseProfile(signup.profileData),
                signedUpAt: signup.signedUpAt,
                updatedAt: signup.updatedAt,
                requestedTeamId: signup.requestedTeamId,
              }
            : null
        }
        fee={fee ?? null}
        invite={invite}
        prefillClanMemberId={prefillClanMemberId}
        host={inlineHost}
        prefillProfile={prefillProfile}
        suggested={suggested}
        windowOpen={window.open}
        windowReason={window.reason}
        creator={creatorEvent}
      />
    </div>
  );
}
