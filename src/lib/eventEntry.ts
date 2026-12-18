// Entering an event hosted by a clan you are not in — the decision, without the HTTP.
//
// Lifted out of /api/events/[eventId]/enter so the rule can be tested against a real database: the
// route was the only place "may this stranger sit down?" was answered end to end, and a route
// handler cannot be called from a test without faking a session.

import { doorPolicy, mayJoinWith, tierOf } from '@/lib/characterState';
import { isGoalsHost } from '@/lib/goalBoardRules';
import { mayAddressClan } from '@/lib/clanAddress';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanAuditLog, clans, events, teamInvites, teams } from '@/db/schema';
import { isEventOver } from '@/lib/eventLock';
import { signupWindowState } from '@/lib/signup';
import { checkInvite, inviteClosedMessage, inviteSignupWindow, isWellFormedToken } from '@/lib/teamInvites';
import { canEnterEvent, invitedToEvent, staffOfClan, type EntryVerdict } from '@/lib/eventAccess';
import { admit, removedByStaff, requestEventEntry } from '@/lib/guestAdmission';
import { isCreatorSpace, seatsEventPlayers, streamedEvent } from '@/lib/creatorSpaces';
import { friendsHostOfEvent, friendsJoinCheck } from '@/lib/friendEvents';
import { isFriendsHost } from '@/lib/friendEventRules';
import { seatEventPlayer } from '@/lib/eventPlayers';
import { entryGateVerdict } from '@/lib/entryGatesDb';
import { verdictMessage, type GateVerdict } from '@/lib/entryGates';
import { streamPlanId } from '@/lib/creatorPlans';
import { freemiumEnforced } from '@/lib/entitlements';
import { hostRoomVerdict } from '@/lib/creatorPlansDb';
import { withPlanInForce } from '@/lib/planTrials';
import { getSetting } from '@/lib/settings';
import { OUTSIDERS_KEY, outsidersGetEventSeats, parseOutsiders } from '@/lib/guestRules';

export interface InviteStanding {
  ok: boolean;
  /** Why it cannot be used, in plain words. Empty when ok. */
  message: string;
  teamName: string | null;
  eventName: string | null;
  hostName: string | null;
}

/**
 * Where a team's invite stands for this event, right now: the one answer the join card shows before
 * anything is pressed and the one the entry itself re-checks. Null for no token at all. A token that
 * is malformed, unknown, for another event, turned off, expired or used up is refused, and so is a
 * good one while the host has the form off, past the deadline, or after the event has finished
 * (lib/teamInvites inviteSignupWindow, inviteClosedMessage). Names are given only for a good invite.
 */
export async function inviteStanding(eventId: number, token: string | null | undefined): Promise<InviteStanding | null> {
  if (token == null || token === '') return null;
  const none = { teamName: null, eventName: null, hostName: null };
  if (!isWellFormedToken(token)) return { ok: false, message: checkInvite(null, { now: Date.now(), eventId, signupsOpen: true }).message, ...none };
  const row = await db.query.teamInvites.findFirst({ where: eq(teamInvites.token, token) });
  // clan-scope: global -- the event named by the invite's own URL; checkInvite pins the token to it.
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return { ok: false, message: checkInvite(null, { now: Date.now(), eventId, signupsOpen: true }).message, ...none };
  const over = isEventOver(event);
  const base = signupWindowState({
    signupOpensAt: event.signupOpensAt,
    signupDeadline: event.signupDeadline,
    startDate: event.startDate,
    signupsEnabled: event.signupsEnabled,
    hostKind: (await friendsHostOfEvent(event.id)) != null ? 'friends' : null,
  });
  const window = inviteSignupWindow(base, over);
  const verdict = checkInvite(row, { now: Date.now(), eventId, signupsOpen: window.open, closedMessage: inviteClosedMessage(base.reason, over) });
  if (!verdict.ok || !row) return { ok: false, message: verdict.message, ...none };
  const team = await db.query.teams.findFirst({ where: eq(teams.id, row.teamId), columns: { name: true, eventId: true } });
  if (!team || team.eventId !== eventId) return { ok: false, message: 'That invite is for a team that no longer exists.', ...none };
  const host = await db.query.clans.findFirst({ where: eq(clans.id, event.clanId), columns: { name: true } });
  return { ok: true, message: '', teamName: team.name, eventName: event.name, hostName: host?.name ?? null };
}

export type EnterResult =
  | { outcome: 'refused'; reason: 'not-visible' | 'banned' | 'signed-out' | 'closed' | 'full'; status: number; error: string }
  /** A streamed event's entry gate (lib/entryGates) said no; `gate` says what to do about it. */
  | { outcome: 'gated'; status: number; error: string; gate: Extract<GateVerdict, { pass: false }> }
  | { outcome: 'insider' }
  | { outcome: 'bad-account'; status: number; error: string }
  | { outcome: 'pending'; message: string }
  | { outcome: 'seated'; seatId: number };

export async function enterEvent(opts: {
  eventId: number;
  playerId: number;
  accountId: number;
  /** Who pressed it, for the audit line. */
  actorUserId: number | null;
  /** A team's invite token for this event: the host's consent, so no separate approval (lib/teamInvites). */
  inviteToken?: string | null;
}): Promise<EnterResult> {
  const verdict: EntryVerdict = await canEnterEvent({ eventId: opts.eventId, playerId: opts.playerId });

  if (verdict.outcome === 'refused') {
    // 404 for not-visible, so an event nobody may see does not confirm its own existence. A ban is
    // told plainly — the person needs to know it is a decision rather than a glitch.
    if (verdict.reason === 'banned') {
      // clan-scope: global -- the host of the one event being entered, by its id.
      const ev = await db.query.events.findFirst({ where: eq(events.id, opts.eventId), columns: { clanId: true } });
      const host = ev ? await db.query.clans.findFirst({ where: eq(clans.id, ev.clanId), columns: { kind: true } }) : null;
      const error = isCreatorSpace(host) ? 'The host has barred you from their events.' : 'This clan has barred you from its events.';
      return { outcome: 'refused', reason: 'banned', status: 403, error };
    }
    return { outcome: 'refused', reason: verdict.reason, status: 404, error: 'Not found' };
  }
  if (verdict.outcome === 'insider') return { outcome: 'insider' };

  // AN INVITE IS ADMISSION. A good token (this event, not revoked, not expired, not used up) means the
  // host or captain already said yes, so the person is seated as a guest without waiting for an
  // approval that was given when the link was made. Bans are still refused above, and the clan's door
  // stays a GUEST seat: roster membership only ever comes from the in-game list.
  // Re-checked here on every call, never taken from the page: the token, its event, its limits and
  // the event's sign-up window (inviteStanding).
  const invited = (await inviteStanding(opts.eventId, opts.inviteToken))?.ok === true;

  // clan-scope: global -- entering somebody ELSE'S event is the whole point; canEnterEvent has already ruled on access.
  const event = await db.query.events.findFirst({ where: eq(events.id, opts.eventId) });
  if (!event) return { outcome: 'refused', reason: 'not-visible', status: 404, error: 'Not found' };

  if (!Number.isInteger(opts.accountId) || opts.accountId <= 0) {
    return { outcome: 'bad-account', status: 400, error: 'Which character are you signing up with?' };
  }

  // Theirs, and verified. Verification is the same gate the ordinary sign-up applies — it proves the
  // person controls the RSN — and an outsider should not face a lower bar than a member.
  const account = await db.query.accounts.findFirst({
    where: and(eq(accounts.id, opts.accountId), eq(accounts.playerId, opts.playerId)),
  });
  if (!account) return { outcome: 'bad-account', status: 403, error: 'Not your account' };
  if (!mayJoinWith(account)) {
    return { outcome: 'bad-account', status: 403, error: `${account.rsn} has to be verified first.` };
  }

  // A STREAMED event — every creator-space event, and a Streaming clan's event open to viewers
  // (lib/creatorSpaces streamedEvent) — decides admission per EVENT: `open` seats them now,
  // `approval` files a request for this event. Whoever gets in is an EVENT PLAYER (lib/eventPlayers):
  // a seat that opens this event and nothing else, never a guest seat, never on the roster.
  // Any other event is the clan's own guest policy, exactly as before.
  // The plan in force: a running Anvil trial counts (lib/planTrials).
  const host = await withPlanInForce(event.clanId, await db.query.clans.findFirst({
    where: eq(clans.id, event.clanId),
    columns: { name: true, kind: true, plan: true, streaming: true, guestPolicy: true },
  }));
  // A GOALS board (lib/goalBoards) has one player, its character, seated when it was made: nobody enters.
  if (isGoalsHost(host)) return { outcome: 'refused', reason: 'closed', status: 403, error: 'A goals board has one player, its character, and is made from /goals.' };
  const streamed = streamedEvent(host, event);
  // A FRIENDS event (lib/friendEventRules) seats its players the same way, but is not streamed: no
  // gates and no plan meter — its cap is the host's Supporter tier, checked here and at sign-up.
  const eventSeats = seatsEventPlayers(host, event);
  if (!streamed && eventSeats) {
    const room = await friendsJoinCheck(event.id, 1);
    if (room && !room.ok) return { outcome: 'refused', reason: 'full', status: 403, error: room.error };
  }

  // A streamed event's plan caps the players on it — at once, across the host's events whose dates
  // overlap this one (lib/creatorPlans). A no-op until
  // FREEMIUM_ENFORCED is on; then a full event says so before anyone is seated or asks the host.
  if (streamed && freemiumEnforced()) {
    const room = await hostRoomVerdict({ eventId: event.id, clanPlan: streamPlanId(host), adding: 1 });
    if (!room.ok) return { outcome: 'refused', reason: 'full', status: 403, error: room.error };
  }

  // The host's "who can join" (Twitch followers/subs, a Discord role, boosters). Before the approval
  // request too: asking a host to approve somebody their own gate would turn away wastes their time.
  // Staff and people the host invited by name are not gated (entryGateVerdict returns null).
  if (streamed) {
    const gate = await entryGateVerdict({ eventId: event.id, userId: opts.actorUserId, playerId: opts.playerId });
    if (gate && !gate.pass) {
      return { outcome: 'gated', status: gate.transient ? 503 : 403, error: verdictMessage(gate), gate };
    }
  }

  if (eventSeats) {
    const staff = await staffOfClan(event.clanId, opts.playerId);
    // `approval`, for somebody who is neither the host's staff nor invited to this event: ask about
    // THIS event. No seat, no sign-up, until the host says yes (approveRequest then seats them as
    // this event's player and invites them to it).
    if (verdict.needsApproval && !staff && !invited && !(await invitedToEvent(event.id, opts.playerId))) {
      await requestEventEntry({
        clanId: event.clanId,
        eventId: event.id,
        accountId: opts.accountId,
        playerId: opts.playerId,
        message: `Wants to play in ${event.name}.`,
      });
      return { outcome: 'pending', message: 'Sent to the host — you’ll be able to sign up once they accept.' };
    }
    // A creator space that has shut its doors stays shut (as admit() always kept it).
    if (isCreatorSpace(host) && host?.guestPolicy === 'closed' && !staff) {
      return { outcome: 'refused', reason: 'closed', status: 403, error: 'The host isn’t letting you join their events.' };
    }

    // The host's own staff play on a clan seat (admit's staff path): a guest seat in a creator space,
    // a member seat in a clan. Everybody else: this event's seat, and only this event's.
    let seatId: number;
    let eventType = 'entered_event_as_viewer';
    // A friends host's owner plays their own board on an event seat like everyone else (lib/friendEventRules).
    if (staff && !isFriendsHost(host)) {
      const admission = await admit({ clanId: event.clanId, accountId: opts.accountId, source: 'web', policy: 'open' });
      if (admission.outcome !== 'seated') {
        return { outcome: 'refused', reason: 'closed', status: 403, error: 'The host isn’t letting you join their events.' };
      }
      seatId = admission.seatId;
      eventType = 'entered_event_as_guest';
    } else {
      seatId = await seatEventPlayer({ clanId: event.clanId, eventId: event.id, accountId: opts.accountId });
    }
    await audit(event.clanId, seatId, eventType, opts, account.rsn);
    return { outcome: 'seated', seatId };
  }

  // An account that is a MEMBER of another clan may still guest here — that is the whole point of
  // cross-clan play, and the one-member-seat rule is about membership, not visits.
  //
  // Carry the REASON into the request. Staff clearing the queue see one list of strangers, and
  // "wants to play in Summer Bingo" is a different decision from "wants to join the clan".
  // A PROVEN character (plugin or XP check) at a clan the person may address (lib/clanAddress) gets
  // the guest seat now, unless the event asks for approval or staff removed them. A character that
  // is only a claim (asked staff to vouch) never overrides the clan's door, and nobody does at a
  // members-only or hidden clan they have no tie to: there the clan's own guest setting decides.
  // A good invite is the host's own yes, whoever holds it. Closed/ban rules still apply inside admit().
  const tier = tierOf(account);
  const mayAddress = invited || (await mayAddressClan({ clanId: event.clanId, playerId: opts.playerId, userId: opts.actorUserId, countRequests: tier === 'manual' }));
  // An unproven claim at a clan that is not theirs to address: as if the event were not there.
  if (tier === 'manual' && !mayAddress) return { outcome: 'refused', reason: 'not-visible', status: 404, error: 'Not found' };
  const doorFor = async () =>
    invited ? ('open' as const) : doorPolicy({ tier, mayAddress, removedByStaff: await removedByStaff(event.clanId, opts.accountId), eventNeedsApproval: verdict.needsApproval });

  // OUTSIDERS PLAY THE EVENT, NOT THE CLAN (lib/guestRules): unless the clan keeps everyone who
  // plays its events as guests, somebody from outside gets an EVENT seat for this event alone. The
  // clan's door is the same as before (its guest setting, approval, removals, bans): only the kind of
  // seat changes. An approval becomes a request to play THIS event, which approveRequest answers with
  // the same event seat. The clan's own staff still play on their clan seat (admit's staff path).
  const mode = parseOutsiders(await getSetting(event.clanId, OUTSIDERS_KEY));
  if (outsidersGetEventSeats(host, mode) && !(await staffOfClan(event.clanId, opts.playerId))) {
    if (host?.guestPolicy === 'closed') return { outcome: 'refused', reason: 'closed', status: 403, error: 'This clan is not taking guests.' };
    const door = (await doorFor()) ?? (host?.guestPolicy === 'open' ? 'open' : 'approval');
    if (door !== 'open') {
      await requestEventEntry({
        clanId: event.clanId,
        eventId: event.id,
        accountId: opts.accountId,
        playerId: opts.playerId,
        message: tier === 'manual' ? `Asks staff to vouch for ${account.rsn} (no plugin or XP check). Wants to play in ${event.name}.` : `Wants to play in ${event.name}.`,
      });
      return { outcome: 'pending', message: 'Sent to the host — you’ll be able to sign up once they accept.' };
    }
    const seatId = await seatEventPlayer({ clanId: event.clanId, eventId: event.id, accountId: opts.accountId });
    await audit(event.clanId, seatId, 'entered_event_as_player', opts, account.rsn);
    return { outcome: 'seated', seatId };
  }
  const admission = await admit({
    clanId: event.clanId,
    accountId: opts.accountId,
    source: 'web',
    message: tier === 'manual' ? `Asks staff to vouch for ${account.rsn} (no plugin or XP check). Wants to play in ${event.name}.` : `Wants to play in ${event.name}.`,
    policy: await doorFor(),
  });

  if (admission.outcome === 'refused') {
    return { outcome: 'refused', reason: 'closed', status: 403, error: 'This clan is not taking guests.' };
  }

  if (admission.outcome !== 'seated' && tier === 'manual') {
    // Asked staff to vouch, at a clan whose guests need approval: the request is with its staff and
    // there is no seat, so no sign-up yet (event_signups needs a seat to name).
    return { outcome: 'pending', message: `Your request is with ${host?.name ?? 'the host clan'}’s staff. You can sign up as soon as they accept it.` };
  }
  if (admission.outcome !== 'seated' && verdict.needsApproval && !invited) {
    return { outcome: 'pending', message: 'Sent to the host — you’ll be able to sign up once they accept.' };
  }
  if (admission.outcome !== 'seated') {
    // Not seated, but no approval was required — the clan's own guest policy is stricter than the
    // event's entry setting. The clan's word wins: it is their roster.
    return { outcome: 'pending', message: 'Sent to the host clan’s staff for approval.' };
  }

  await audit(event.clanId, admission.seatId, 'entered_event_as_guest', opts, account.rsn);
  return { outcome: 'seated', seatId: admission.seatId };
}

async function audit(
  clanId: number,
  seatId: number,
  eventType: string,
  opts: { eventId: number; accountId: number; actorUserId: number | null },
  rsn: string,
): Promise<void> {
  await db
    .insert(clanAuditLog)
    .values({
      clanId,
      clanMemberId: seatId,
      eventType,
      actorUserId: opts.actorUserId,
      newValue: JSON.stringify({ eventId: opts.eventId, accountId: opts.accountId, rsn }),
    })
    .catch(() => {});
}
