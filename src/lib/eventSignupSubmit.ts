import { NextResponse } from 'next/server';
import { noteHeldInvite } from '@/lib/heldEntries';
import { characterState, mayJoinWith } from '@/lib/characterState';
import { isEventOver } from '@/lib/eventLock';
import { accountCap } from '@/lib/accountCap';
import { db } from '@/db';
import { invitedByName } from '@/lib/eventAccess';
import { entryOf } from '@/lib/eventVisibility';
import { eventSignups, events, signupFees, teamInvites, teams } from '@/db/schema';
import { seatPicks, signupSeatsFor } from '@/lib/eventSeats';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { generatePlayerToken } from '@/lib/auth';
import { parseProfile, sanitizeProfile, serializeProfile, signupWindowState, signupEditState } from '@/lib/signup';
import { checkInvite, inviteClosedMessage, inviteSignupWindow, isWellFormedToken } from '@/lib/teamInvites';
import { parseEventRules } from '@/lib/eventRules';
import { participantForSeat, removeParticipantForWithdrawnSeat } from '@/lib/participants';
import { track } from '@/lib/analytics';
import { standardFeeForAccount } from '@/lib/entryFee';
import { clanTeamForAccount } from '@/lib/perClanTeams';
import { checkPick, placementOf } from '@/lib/teamPlacement';
import { seatSignupAccounts, teamLoads } from '@/lib/teamPlacementDb';
import { entryGateVerdict } from '@/lib/entryGatesDb';
import { verdictMessage } from '@/lib/entryGates';
import { signupNetAdding } from '@/lib/creatorPlans';
import { PlanLimitError, hostRoomVerdict, roomPlanOfEvent } from '@/lib/creatorPlansDb';
import { friendsHostOfEvent, friendsJoinCheck, withHostEventRoom } from '@/lib/friendEvents';

// A board's sign-up, written once for every door: the site's form (api/events/[eventId]/signup) and
// the plugin panel (lib/pluginUi/eventSignupUi). The caller has already proved WHO (a site session or
// a plugin token) and WHICH board (the clan its address names, not a practice board); everything from
// the picked accounts onwards is here, so the two doors cannot drift apart on a rule.

const TURNED_DOWN = 'The host turned down your sign-up. Ask them before signing up with another character.';

export type SignupBody = {
  clanMemberId?: number;      // legacy single-account form (still accepted)
  clanMemberIds?: number[];   // multi-account selection (up to event.maxAccountsPerPerson); minus an account id = a character with no seat here yet
  profile?: Record<string, unknown>;
  inviteToken?: string;       // arrived through a team's invite link (lib/teamInvites)
  requestedTeamId?: number | null; // team-choice events: the team they're asking to join
} | null;

export interface SignupSession {
  userId: number;
  playerId: number | null;
}

/** Sign up (or edit a sign-up) for board `id`. */
export async function submitEventSignup(session: SignupSession, id: number, body: SignupBody): Promise<NextResponse> {
  // Resolve the picked accounts: prefer the multi-account array, fall back to the legacy single id.
  const rawIds = Array.isArray(body?.clanMemberIds)
    ? body!.clanMemberIds
    : typeof body?.clanMemberId === 'number'
      ? [body!.clanMemberId]
      : [];
  let selectedIds = [...new Set(rawIds.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)))];
  if (selectedIds.length === 0) {
    return NextResponse.json({ error: 'Select at least one account' }, { status: 400 });
  }

  // clan-scope: this clan -- the caller proved this board is the addressed clan's (eventForRequest / eventForPluginRequest).
  const event = await db.query.events.findFirst({ where: eq(events.id, id) });
  // A friends host's undated event is open to its invite link's people (lib/signup signupWindowState).
  const friendsKind = event && (await friendsHostOfEvent(event.id)) != null ? 'friends' : null;
  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }

  const maxAccounts = accountCap(event.maxAccountsPerPerson);
  if (selectedIds.length > maxAccounts) {
    return NextResponse.json(
      { error: `This event allows at most ${maxAccounts} account${maxAccounts === 1 ? '' : 's'} per person.` },
      { status: 400 },
    );
  }

  // Every existing sign-up row this user has for the event (multi-account: possibly several).
  const existingRows = await db.query.eventSignups.findMany({
    where: and(eq(eventSignups.eventId, id), eq(eventSignups.userId, session.userId)),
  });
  // Editing (any active row present) gets the payment-deadline grace; a first sign-up or a re-join
  // after full withdrawal must be inside the normal window.
  const isEditingActive = existingRows.some((r) => r.status !== 'withdrawn' && r.status !== 'rejected');
  // The host's no to one of their characters. Only staff take it back: no edit or withdrawal here touches it.
  const turnedDown = existingRows.some((r) => r.status === 'rejected');

  const window = isEditingActive
    ? signupEditState({
        signupOpensAt: event.signupOpensAt,
        signupDeadline: event.signupDeadline,
        startDate: event.startDate,
        signupsEnabled: event.signupsEnabled,
        hostKind: friendsKind,
        paymentDeadline: event.paymentDeadline,
      })
    : signupWindowState({
        signupOpensAt: event.signupOpensAt,
        signupDeadline: event.signupDeadline,
        startDate: event.startDate,
        signupsEnabled: event.signupsEnabled,
        hostKind: friendsKind,
      });
  // A team's invite is the host's consent, so it still seats a late joiner once the event is running
  // (lib/teamInvites inviteSignupWindow). The invite itself is fully re-checked below.
  const lateInviteRow = !window.open && !isEditingActive && isWellFormedToken(body?.inviteToken)
    ? await db.query.teamInvites.findFirst({ where: eq(teamInvites.token, body!.inviteToken!) })
    : null;
  const inviteWindow = lateInviteRow ? inviteSignupWindow(window, isEventOver(event)) : window;
  if (!inviteWindow.open) {
    return NextResponse.json(
      {
        error: isEditingActive ? 'Editing is closed for this sign-up' : lateInviteRow ? inviteClosedMessage(window.reason, isEventOver(event)) : 'Signups are not open',
        reason: window.reason,
      },
      { status: 403 },
    );
  }

  // A creator-space event's entry gate (lib/entryGates), on a NEW sign-up. Entry checks it too, but
  // somebody already seated in the space through another event never passes through entry. Editing
  // an existing sign-up is not re-gated: an unfollow after joining does not throw anyone off a board.
  if (!isEditingActive && session.playerId != null) {
    const gate = await entryGateVerdict({ eventId: id, userId: session.userId, playerId: session.playerId });
    if (gate && !gate.pass) {
      return NextResponse.json({ error: verdictMessage(gate), gate }, { status: gate.transient ? 503 : 403 });
    }
  }

  // AN INVITE (lib/teamInvites) re-checked here, never trusted from the page that rendered it: the
  // link may have been revoked, filled or expired between the form loading and this submit. It
  // decides two things and nothing else — the entry is approved without a host looking at it, and
  // every account in this submission lands on that team instead of the draft pool.
  let invite: typeof teamInvites.$inferSelect | null = null;
  const inviteToken = body?.inviteToken;
  if (isWellFormedToken(inviteToken)) {
    const row = await db.query.teamInvites.findFirst({ where: eq(teamInvites.token, inviteToken!) });
    const verdict = checkInvite(row, { now: Date.now(), eventId: id, signupsOpen: inviteWindow.open });
    if (!verdict.ok) {
      return NextResponse.json({ error: verdict.message, reason: verdict.refusal }, { status: 403 });
    }
    const team = row ? await db.query.teams.findFirst({ where: eq(teams.id, row.teamId) }) : null;
    if (!team || team.eventId !== id) {
      return NextResponse.json({ error: 'That invite is for a team that no longer exists.' }, { status: 403 });
    }
    invite = row!;
  }

  // One of their characters that isn't in a clan running this (lib/eventSeats otherCharactersFor).
  if (selectedIds.some((cid) => cid <= 0)) {
    if (turnedDown) return NextResponse.json({ error: TURNED_DOWN }, { status: 403 });
    const seated = session.playerId == null ? null : await seatPicks(event, session.playerId, selectedIds);
    if (!seated) return NextResponse.json({ error: 'Account not linked to your user' }, { status: 403 });
    selectedIds = seated;
  }

  // Confirm every chosen account belongs to this user, is verified, and still in a clan running
  // this event — the host, or an accepted co-host (lib/eventSeats).
  const myAccounts = session.playerId == null ? [] : await signupSeatsFor(event, session.playerId);
  const accountById = new Map(myAccounts.map((a) => [a.id, a]));
  for (const cid of selectedIds) {
    const acc = accountById.get(cid);
    if (!acc) {
      return NextResponse.json({ error: 'Account not linked to your user' }, { status: 403 });
    }
    // The character they were turned down with, or a seat of this event alone, is no second try. Another
    // character in one of the clans may ask again, and waits for the host below.
    const before = existingRows.find((r) => r.clanMemberId === cid);
    if (turnedDown && (before ? before.status === 'rejected' : acc.kind === 'event')) {
      return NextResponse.json({ error: TURNED_DOWN }, { status: 403 });
    }
    if (!mayJoinWith(acc)) {
      return NextResponse.json({ error: `${acc.rsn} must be verified before signing up` }, { status: 403 });
    }
  }

  // AN UNCONFIRMED CHARACTER (a manual claim staff have not yet vouched for) may sign up, but only as
  // a PENDING entry: no invite approval, no team, no board place, so nothing it earns counts and
  // nothing team-private is open to it. The host sees it waiting like any pending sign-up and
  // approves or removes it; confirming the character in Needs review is what clears it for good.
  const held = selectedIds.some((cid) => characterState(accountById.get(cid)!) === 'awaiting-manual');
  // The invite's yes is not spent while they wait: it is remembered against the entry and used when
  // staff vouch (lib/heldEntries), so the person does not need the link a second time.
  const heldInvite = held && !turnedDown ? invite : null;
  // A team's link is a yes to whoever holds it, so it doesn't outrank the host's no to this person.
  if (held || turnedDown) invite = null;
  // "STRAIGHT IN" (events.signups_auto_approve, lib/joinFlow): the host chose to skip the OK, so a new
  // sign-up is approved as it is made and placed like an invited one. A held character still waits:
  // straight in never seats somebody staff have not vouched for.
  // So does somebody turned down before, and a guest character where the event asks about every outsider,
  // unless the host has said yes to this person for it (an approved request leaves an invitation).
  const asksFirst =
    turnedDown ||
    (entryOf(event.entry) === 'approval' &&
      selectedIds.some((cid) => accountById.get(cid)?.kind === 'event') &&
      !(session.playerId != null && (await invitedByName(id, session.playerId))));
  const straightIn = !!event.signupsAutoApprove && !held && !asksFirst;

  // Deselected accounts (previously signed up, now unchecked) get withdrawn — but only when their fee
  // is untouched. A paid fee means money changed hands, so it needs an admin (mirrors DELETE). Check
  // up front so we never half-apply.
  const deselected = existingRows.filter((r) => !selectedIds.includes(r.clanMemberId) && r.status !== 'withdrawn' && r.status !== 'rejected');
  for (const r of deselected) {
    const fee = await db.query.signupFees.findFirst({ where: eq(signupFees.signupId, r.id) });
    if (fee && fee.status !== 'pending') {
      const rsn = accountById.get(r.clanMemberId)?.rsn ?? 'An account';
      return NextResponse.json(
        { error: `${rsn}'s fee is already paid — contact an admin to remove that account.` },
        { status: 403 },
      );
    }
  }

  // A streamed event's plan caps the players on it (lib/creatorPlans): a creator space's, or a
  // Streaming clan's event open to viewers — counted at once across the host's events whose dates
  // overlap this one's, not this board alone. Only the board places
  // this submission takes NET count — editing a sign-up, or swapping one character for another, never
  // bumps anybody — and both sides count the same statuses (pending/approved), so a rejected row
  // cannot be traded for a place. This is the cheap, early refusal; the one that holds under a rush
  // is repeated under the host's lock after the write (step 2). A no-op until FREEMIUM_ENFORCED is
  // on; an ordinary clan is never metered this way.
  const metered = await roomPlanOfEvent(id);
  const netAdding = signupNetAdding({ existing: existingRows, selectedIds, invite: !!invite });
  if (metered != null && netAdding > 0) {
    const room = await hostRoomVerdict({ eventId: id, clanPlan: metered, adding: netAdding });
    if (!room.ok) return NextResponse.json({ error: room.error, reason: 'full' }, { status: 403 });
  }
  // A FRIENDS event is capped by its host's Supporter tier instead (lib/friendEventRules — the seats
  // all their overlapping friends events hold at once), always, whatever FREEMIUM_ENFORCED says.
  if (netAdding > 0) {
    const friends = await friendsJoinCheck(id, netAdding);
    if (friends && !friends.ok) return NextResponse.json({ error: friends.error, reason: 'full' }, { status: 403 });
  }

  // One profile PER PERSON (option A): the answers live on the PRIMARY account's row; siblings carry
  // '{}' and inherit at read time. Primary = the user's primary account if it's among the picks, else
  // the first pick.
  const primaryId = selectedIds.find((cid) => accountById.get(cid)?.isPrimary === 1) ?? selectedIds[0];
  const profile = sanitizeProfile((body?.profile ?? {}) as Record<string, unknown>);
  const profileJson = serializeProfile(profile);
  const now = new Date().toISOString();
  const existingByMember = new Map(existingRows.map((r) => [r.clanMemberId, r]));
  const feePerAccount = (event.feeMode ?? 'per-person') === 'per-account';

  // 1) Withdraw the deselected accounts: soft-withdraw the row, drop the untouched fee + pool player.
  for (const r of deselected) {
    await db.update(eventSignups).set({ status: 'withdrawn', updatedAt: now }).where(eq(eventSignups.id, r.id));
    await db.delete(signupFees).where(eq(signupFees.signupId, r.id));
    await removeParticipantForWithdrawnSeat(id, r.clanMemberId);
  }

  // The team they asked for, on a team-choice event. Validated against THIS event's teams — an id
  // from another board would otherwise seat them somewhere they were never offered. It stays a
  // request either way: nothing here touches their player row, approval does that.
  //
  // A players-pick board (lib/teamPlacement) takes the same field, but there the choice SEATS them —
  // so it is checked here, before anything is written, against the host's per-team cap. The check is
  // repeated under the event lock when they are actually placed (lib/teamPlacementDb), which is the
  // one that holds under a rush; this one is what lets a full team refuse cleanly up front.
  const postRules = parseEventRules(event.rules);
  const placement = placementOf(event);
  const teamChoiceOn = postRules.teamChoice && placement === 'draft';
  let pickTeamId: number | null = null;
  if (placement === 'pick' && !invite && !held) {
    const loads = await teamLoads(id);
    if (loads.length > 0) {
      const wantedId = typeof body?.requestedTeamId === 'number' ? body.requestedTeamId : null;
      if (wantedId == null) {
        return NextResponse.json({ error: 'Pick the team you want to join.' }, { status: 400 });
      }
      const wanted = loads.find((t) => t.id === wantedId);
      // Accounts of theirs not already on that team are the ones that would take a place on it.
      let adding = 0;
      for (const cid of selectedIds) {
        const p = await participantForSeat(id, cid);
        if (!p || p.teamId !== wantedId) adding++;
      }
      const verdict = checkPick(wanted, event.teamCap, adding, loads);
      if (!verdict.ok) {
        return NextResponse.json(
          verdict.reason === 'full'
            ? { error: `${wanted?.name ?? 'That team'} is full. Pick another team.`, reason: 'team-full' }
            : verdict.reason === 'ahead'
              ? { error: `${wanted?.name ?? 'That team'} is already ahead of the others. Pick a smaller team for now.`, reason: 'team-full' }
              : { error: 'That team is not in this event.' },
          { status: verdict.reason === 'no-such-team' ? 400 : 409 },
        );
      }
      pickTeamId = wantedId;
    }
  }
  // Each clan is a team (events.team_formation 'per_clan'): a member plays for their own clan, whatever
  // was sent, on each of their characters. Anybody else may ask for a team, and staff put them on it.
  const byClan = event.teamFormation === 'per_clan' && !invite;
  const ownTeams = new Map<number, number>();
  if (byClan) {
    for (const cid of selectedIds) {
      const accountId = accountById.get(cid)?.accountId;
      const own = accountId != null ? await clanTeamForAccount(id, accountId) : null;
      if (own != null) ownTeams.set(cid, own);
    }
  }
  const ownTeamId = ownTeams.get(primaryId) ?? null;
  const takesRequest = teamChoiceOn || byClan;
  let requestedTeamId: number | null = null;
  if (takesRequest && ownTeamId == null && typeof body?.requestedTeamId === 'number') {
    const wanted = await db.query.teams.findFirst({ where: eq(teams.id, body!.requestedTeamId!) });
    if (!wanted || wanted.eventId !== id) {
      return NextResponse.json({ error: 'That team is not in this event.' }, { status: 400 });
    }
    requestedTeamId = wanted.id;
  }

  // SPEND THE INVITE'S SEAT FIRST, atomically. It was `uses = invite.uses + 1` after everything else,
  // from the read above — so sign-ups racing through a one-seat link all passed checkInvite on the
  // same count and all got in, approved. The conditional bump lets exactly the seats there are
  // through; a later refusal below hands its seat back (releaseInviteSeat).
  //
  // Once per PERSON, not per account and not per edit: someone entering two accounts through one
  // link takes one seat, and coming back to fix an answer takes none. `isEditingActive` is exactly
  // "they were already in before this request".
  const inviteSeatTaken = !!invite && !isEditingActive;
  if (inviteSeatTaken) {
    const [took] = await db
      .update(teamInvites)
      .set({ uses: sql`${teamInvites.uses} + 1` })
      .where(and(eq(teamInvites.id, invite!.id), or(isNull(teamInvites.maxUses), lt(teamInvites.uses, teamInvites.maxUses))))
      .returning({ id: teamInvites.id });
    if (!took) {
      return NextResponse.json({ error: 'That invite link has been used up. Ask whoever sent it for a new one.', reason: 'used-up' }, { status: 403 });
    }
  }
  const releaseInviteSeat = async () => {
    if (!inviteSeatTaken) return;
    await db
      .update(teamInvites)
      .set({ uses: sql`greatest(${teamInvites.uses} - 1, 0)` })
      .where(eq(teamInvites.id, invite!.id));
  };

  // 2) Upsert each selected account (profile only on the primary), reactivating a withdrawn row.
  //    One transaction (lib/creatorPlansDb withEventRoom): on a metered creator event it holds the
  //    host's lock from before the write to the re-count after it, so two sign-ups racing for the
  //    last place — on this event or an overlapping one — cannot both take it — the second counts the first's row and rolls its own back.
  const rows: { row: typeof eventSignups.$inferSelect; account: (typeof myAccounts)[number] }[] = [];
  try {
    // withEventRoom for a creator host, the friends gate for a friends host (lib/friendEvents): one
    // host, one check, the write once on its locked transaction.
    await withHostEventRoom({ eventId: id, clanPlan: metered }, async (tx) => {
      for (const cid of selectedIds) {
        const account = accountById.get(cid)!;
        const data = cid === primaryId ? profileJson : '{}';
        const prior = existingByMember.get(cid);
        const asks = ownTeams.has(cid) ? null : requestedTeamId;
        let row;
        if (prior) {
          [row] = await tx
            .update(eventSignups)
            .set({
              profileData: data,
              // Only ever written on a team-choice event; null elsewhere leaves a drafted sign-up alone.
              ...(takesRequest ? { requestedTeamId: asks } : {}),
              updatedAt: now,
              ...((invite && prior.status !== 'approved') || (straightIn && (prior.status === 'pending' || prior.status === 'withdrawn'))
                ? { status: 'approved' as const }
                : prior.status === 'withdrawn'
                  ? { status: 'pending' as const }
                  : {}),
            })
            .where(eq(eventSignups.id, prior.id))
            .returning();
        } else {
          [row] = await tx
            .insert(eventSignups)
            .values({
              eventId: id,
              userId: session.userId,
              clanMemberId: cid,
              profileData: data,
              requestedTeamId: asks,
              // The team that invited them already decided; there is nobody left to approve it.
              status: invite || straightIn ? 'approved' : 'pending',
              signedUpAt: now,
              updatedAt: now,
            })
            .returning();
        }
        rows.push({ row, account });
      }
    });
  } catch (e) {
    await releaseInviteSeat();
    if (e instanceof PlanLimitError) return NextResponse.json({ error: e.message, reason: 'full' }, { status: 403 });
    throw e;
  }

  if (heldInvite) {
    for (const { row } of rows) {
      if (row.status !== 'pending') continue;
      await noteHeldInvite({ clanId: event.clanId, seatId: row.clanMemberId, signupId: row.id, eventId: id, inviteId: heldInvite.id }).catch(() => {});
    }
  }

  // 3) Seat every active account (one player row per account): the invite's team, the place the
  //    board's Team placement gives them, or the draft pool — lib/teamPlacementDb.seatSignupAccounts.
  const activeRows = rows.filter(({ row }) => row.status === 'pending' || row.status === 'approved');
  const seated = await seatSignupAccounts({
    event,
    accounts: activeRows.map(({ account }) => ({ seatId: account.id, accountId: account.accountId, rsn: account.rsn })),
    primarySeatId: primaryId,
    // Straight in answers a team-choice request at once, as approving it would (admin signups PATCH). Not
    // where each clan is a team: a guest never seats themselves on a clan's side, they wait in the pool.
    inviteTeamId: invite ? invite.teamId : straightIn && teamChoiceOn && !byClan ? requestedTeamId : null,
    pickTeamId,
    timezone: profile.timezone ?? null,
    now,
    newPlayerToken: generatePlayerToken,
    // Waiting for the host: the pool, not a team, until they're approved.
    poolOnly: !invite && !straightIn && activeRows.some(({ row }) => row.status === 'pending'),
  });
  if (!seated.ok) {
    await releaseInviteSeat();
    return NextResponse.json(
      seated.reason === 'no-such-team'
        ? { error: 'That team is not in this event.' }
        : { error: 'That team just filled up. Pick another team.', reason: 'team-full' },
      { status: seated.reason === 'no-such-team' ? 400 : 409 },
    );
  }
  const placedTeamId = seated.teamId;

  //    And each one's fee per feeMode: per-account → every account owes a fee; per-person → only the
  //    primary's row carries it.
  for (const { row, account } of activeRows) {
    // Member or guest fee, by whether this character holds a member seat in a clan running the board.
    const feeAmount = await standardFeeForAccount(event, account.accountId);
    if (feeAmount && feeAmount > 0) {
      const owesFee = feePerAccount || account.id === primaryId;
      const existingFee = await db.query.signupFees.findFirst({ where: eq(signupFees.signupId, row.id) });
      if (owesFee && !existingFee) {
        await db.insert(signupFees).values({ signupId: row.id, amount: feeAmount, status: 'pending' });
      } else if (!owesFee && existingFee && existingFee.status === 'pending') {
        // per-person mode: a sibling account shouldn't carry a fee — clear an untouched leftover.
        await db.delete(signupFees).where(eq(signupFees.id, existingFee.id));
      }
    }
  }

  if (!isEditingActive) {
    track('signup.submitted', { clanId: event.clanId, userId: session.userId, props: { accounts: rows.length, invited: !!invite } });
  }

  const primaryRow = rows.find((r) => r.account.id === primaryId)?.row ?? rows[0].row;
  const placedTeam = placedTeamId != null ? await db.query.teams.findFirst({ where: eq(teams.id, placedTeamId) }) : null;
  // Still waiting for a yes on a clan-team board: the side they will be on when they get it.
  const headingId = placedTeam || straightIn ? null : (ownTeamId ?? requestedTeamId);
  const heading = headingId != null ? await db.query.teams.findFirst({ where: eq(teams.id, headingId) }) : null;
  return NextResponse.json({
    headingFor: heading ? { id: heading.id, name: heading.name } : null,
    // Where placement put them, so the form can say "You're on Team 3" (null = the pool / a draft).
    team: placedTeam ? { id: placedTeam.id, name: placedTeam.name, color: placedTeam.color } : null,
    signup: { ...primaryRow, profile: parseProfile(primaryRow.profileData) },
    signups: rows.map(({ row }) => ({ ...row, profile: parseProfile(row.profileData) })),
    // True when a character is not confirmed yet: the entry waits for the host and holds no team.
    held,
  });
}

/** Take the whole person off board `id` — every account they entered — while that is still theirs to do. */
export async function withdrawEventSignup(session: SignupSession, id: number): Promise<NextResponse> {
  // clan-scope: this clan -- the caller proved this board is the addressed clan's (eventForRequest / eventForPluginRequest).
  const event = await db.query.events.findFirst({ where: eq(events.id, id) });
  // A friends host's undated event is open to its invite link's people (lib/signup signupWindowState).
  const friendsKind = event && (await friendsHostOfEvent(event.id)) != null ? 'friends' : null;
  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }

  // Withdrawal is only permitted before signups close. After that the user has to
  // talk to a mod — preserves the audit trail when fees are involved.
  const window = signupWindowState({
    signupOpensAt: event.signupOpensAt,
    signupDeadline: event.signupDeadline,
    startDate: event.startDate,
    signupsEnabled: event.signupsEnabled,
    hostKind: friendsKind,
  });
  if (!window.open) {
    return NextResponse.json(
      { error: 'Signups are closed; contact a moderator to withdraw', reason: window.reason },
      { status: 403 },
    );
  }

  // Self-withdrawal is only available until teams get picked. Once the draft is under
  // way (or done), the roster is locked — they have to contact a mod to be removed.
  if (event.draftStatus !== 'none') {
    return NextResponse.json(
      { error: 'Teams have already been picked; contact a moderator to withdraw' },
      { status: 403 },
    );
  }

  // Withdraw pulls the WHOLE person out — every account they entered (multi-account: possibly several).
  const existingRows = await db.query.eventSignups.findMany({
    where: and(eq(eventSignups.eventId, id), eq(eventSignups.userId, session.userId)),
  });
  const active = existingRows.filter((r) => r.status !== 'withdrawn' && r.status !== 'rejected');
  if (active.length === 0) {
    return NextResponse.json({ ok: true });
  }

  // A fee that's been touched (reported/collected/confirmed/disputed) on ANY account means money has
  // changed hands — they can't just self-withdraw and vanish. Check them all first so we never leave
  // the person half-withdrawn. Only untouched 'pending' fees let them bail on their own.
  const feeBySignup = new Map<number, typeof signupFees.$inferSelect>();
  for (const r of active) {
    const fee = await db.query.signupFees.findFirst({ where: eq(signupFees.signupId, r.id) });
    if (fee) {
      if (fee.status !== 'pending') {
        return NextResponse.json(
          { error: 'Your fee has already been paid — contact an admin to withdraw.' },
          { status: 403 },
        );
      }
      feeBySignup.set(r.id, fee);
    }
  }

  const now = new Date().toISOString();
  for (const r of active) {
    // Soft "withdraw" keeps the row for roster/audit history; drop the untouched fee + pool player.
    await db.update(eventSignups).set({ status: 'withdrawn', updatedAt: now }).where(eq(eventSignups.id, r.id));
    const fee = feeBySignup.get(r.id);
    if (fee) {
      await db.delete(signupFees).where(eq(signupFees.id, fee.id));
    }
    await removeParticipantForWithdrawnSeat(id, r.clanMemberId);
  }

  return NextResponse.json({ ok: true });
}
