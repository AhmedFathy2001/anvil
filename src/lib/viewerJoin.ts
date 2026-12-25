import { and, eq, inArray, or } from 'drizzle-orm';

import { db } from '@/db';
import {
  accounts,
  clanRoster,
  clans,
  eventParticipants,
  events,
  eventSignups,
  eventStartProofs,
  signupFees,
  teams,
  weeklyCompetitionClans,
  weeklyCompetitions,
  weeklyParticipants,
} from '@/db/schema';
import { canSeeClan } from '@/lib/clanAccess';
import type { ClanEventView } from '@/lib/clanEvents';
import { streamedEvent } from '@/lib/creatorSpaces';
import { countPicksTaken, draftTurnOrder, getTeamForPick } from '@/lib/draft';
import { standardFee } from '@/lib/entryFeeMath';
import { canEnterEvent, involvedInEvent } from '@/lib/eventAccess';
import { boardJoin, clanEventJoin, rowTags, weekJoin, type ClanSeat, type EntryAnswer, type RowJoin } from '@/lib/eventJoin';
import { parseEventRules } from '@/lib/eventRules';
import { signupWindowState } from '@/lib/signup';
import { startProofState } from '@/lib/startProof';
import { guestMode } from '@/lib/weeklyGuests';
import { signupOpen } from '@/lib/weeklySignups';

/**
 * For every running or scheduled row of a clan's events page: may this viewer join, what is waiting
 * on them, and whether they captain it or play it as a guest (lib/eventJoin words all three).
 *
 * BATCHED like lib/viewerEvents: a fixed number of reads for the whole list, whatever its length. The
 * exception is asking lib/eventAccess whether they may enter, which is per event because it is the
 * authority the entry routes obey; it is asked only of boards whose sign-ups are open right now and
 * that they are not in, which is a handful.
 *
 * Keys are the rows' own: `e<id>`, `w<id>`, and `c<id>` for a clan event.
 */
export async function viewerJoins(opts: {
  clanId: number;
  viewer: { userId: number; playerId: number | null } | null;
  /** `mine`: already theirs by lib/viewerEvents, which also counts a team they only help run. */
  boards: { id: number; live: boolean; mine: boolean }[];
  weekIds: number[];
  clanEvents: ClanEventView[];
  now?: number;
}): Promise<Map<string, RowJoin>> {
  const { clanId, viewer, boards, weekIds, clanEvents } = opts;
  const now = opts.now ?? Date.now();
  const out = new Map<string, RowJoin>();
  const boardIds = boards.map((b) => b.id);
  const playerId = viewer?.playerId ?? null;

  // clan-scope: global -- a PERSON's own seats and characters, which span clans by design.
  const seatsRead = playerId != null ? db.select({ id: clanRoster.id, clanId: clanRoster.clanId, kind: clanRoster.kind, leftAt: clanRoster.leftAt, status: clanRoster.status }).from(clanRoster).where(eq(clanRoster.playerId, playerId)) : [];
  const accountsRead = playerId != null ? db.select({ id: accounts.id }).from(accounts).where(eq(accounts.playerId, playerId)) : [];
  const [seats, myAccounts, insider] = await Promise.all([
    seatsRead,
    accountsRead,
    viewer && clanEvents.length > 0 ? canSeeClan({ clanId, visibility: 'private', playerId, userId: viewer.userId }) : false,
  ]);
  const kindOf = new Map(seats.map((s) => [s.id, s.kind]));
  const here = seats.filter((s) => s.clanId === clanId && !s.leftAt && s.kind !== 'event');
  const seat: ClanSeat = here.some((s) => s.kind === 'member') ? 'member' : here.length > 0 ? 'guest' : null;
  // The seats the roster sweep takes (lib/weekly enrollAllPlayers): an active one of the kind that is entered.
  const swept = (guests: ReturnType<typeof guestMode>) =>
    here.some((s) => s.status === 'active' && (s.kind === 'member' || guests === 'all' || (guests === 'alts' && seat === 'member')));
  const seatIds = seats.map((s) => s.id);
  const liveSeatIds = seats.filter((s) => !s.leftAt).map((s) => s.id);
  const accountIds = myAccounts.map((a) => a.id);
  const playsAs = or(
    liveSeatIds.length ? inArray(eventParticipants.clanMemberId, liveSeatIds) : undefined,
    accountIds.length ? inArray(eventParticipants.accountId, accountIds) : undefined,
  );

  const [eventRows, plays, captained, signups, weekRows, weekSides, weekEntries] = await Promise.all([
    boardIds.length
      ? // clan-scope: global -- ids are the page's own listed boards (lib/eventCards), hosted or co-hosted.
        db.select({ event: events, hostKind: clans.kind, hostStreaming: clans.streaming }).from(events).innerJoin(clans, eq(clans.id, events.clanId)).where(inArray(events.id, boardIds))
      : [],
    boardIds.length && playsAs
      ? // clan-scope: global -- the viewer's own entries, in the listed boards only.
        db
          .select({ id: eventParticipants.id, eventId: eventParticipants.eventId, seatId: eventParticipants.clanMemberId })
          .from(eventParticipants)
          .where(and(inArray(eventParticipants.eventId, boardIds), playsAs))
      : [],
    boardIds.length && viewer
      ? // clan-scope: global -- the viewer's own captaincies, in the listed boards only.
        db.select({ id: teams.id, eventId: teams.eventId }).from(teams).where(and(inArray(teams.eventId, boardIds), eq(teams.captainUserId, viewer.userId)))
      : [],
    boardIds.length && viewer
      ? // clan-scope: global -- the viewer's own sign-ups, in the listed boards only.
        db
          .select({ eventId: eventSignups.eventId, status: eventSignups.status, seatId: eventSignups.clanMemberId, feeStatus: signupFees.status, feeAmount: signupFees.amount })
          .from(eventSignups)
          .leftJoin(signupFees, eq(signupFees.signupId, eventSignups.id))
          .where(and(inArray(eventSignups.eventId, boardIds), eq(eventSignups.userId, viewer.userId)))
      : [],
    weekIds.length
      ? // clan-scope: global -- ids are the page's own listed competitions (lib/weeklyCards).
        db.select().from(weeklyCompetitions).where(inArray(weeklyCompetitions.id, weekIds))
      : [],
    weekIds.length
      ? db
          .select({ competitionId: weeklyCompetitionClans.competitionId, entrants: weeklyCompetitionClans.entrants })
          .from(weeklyCompetitionClans)
          .where(and(inArray(weeklyCompetitionClans.competitionId, weekIds), eq(weeklyCompetitionClans.clanId, clanId)))
      : [],
    weekIds.length && seatIds.length
      ? db
          .select({ competitionId: weeklyParticipants.competitionId, seatId: weeklyParticipants.clanMemberId, feeStatus: weeklyParticipants.feeStatus, feeAmount: weeklyParticipants.feeAmount })
          .from(weeklyParticipants)
          .where(and(inArray(weeklyParticipants.competitionId, weekIds), inArray(weeklyParticipants.clanMemberId, seatIds)))
      : [],
  ]);

  // ── Boards ──────────────────────────────────────────────────────────────
  const captainIn = new Map(captained.map((t) => [t.eventId, t.id]));
  const proofIds = plays
    .filter((p) => eventRows.some((r) => r.event.id === p.eventId && r.event.startProofDrawnAt != null))
    .map((p) => p.id);
  const draftIds = eventRows.filter((r) => r.event.draftStatus === 'active' && captainIn.has(r.event.id)).map((r) => r.event.id);
  const [proofs, draftPlayers, draftTeams] = await Promise.all([
    proofIds.length ? db.select().from(eventStartProofs).where(inArray(eventStartProofs.playerId, proofIds)) : [],
    draftIds.length
      ? // clan-scope: global -- the drafts this viewer captains, from the listed boards.
        db.select({ eventId: eventParticipants.eventId, teamId: eventParticipants.teamId, pickNumber: eventParticipants.pickNumber }).from(eventParticipants).where(inArray(eventParticipants.eventId, draftIds))
      : [],
    draftIds.length
      ? // clan-scope: global -- the same drafts.
        db.select({ id: teams.id, eventId: teams.eventId }).from(teams).where(inArray(teams.eventId, draftIds))
      : [],
  ]);
  const proofOf = new Map(proofs.map((p) => [p.playerId, p]));
  const liveById = new Map(boards.map((b) => [b.id, b.live]));
  const listedAsMine = new Set(boards.filter((b) => b.mine).map((b) => b.id));

  await Promise.all(
    eventRows.map(async ({ event, hostKind, hostStreaming }) => {
      const id = event.id;
      const mine = plays.filter((p) => p.eventId === id);
      const mySignups = signups.filter((s) => s.eventId === id);
      const has = (status: string) => mySignups.find((s) => s.status === status);
      const status = (has('approved') ?? has('pending') ?? has('rejected') ?? mySignups[0])?.status ?? null;
      const captainOf = captainIn.get(id) ?? null;
      const inIt = listedAsMine.has(id) || mine.length > 0 || captainOf != null || status === 'approved' || status === 'pending';
      const window = signupWindowState({ ...event, hostKind });
      const live = liveById.get(id) ?? false;

      let answer: EntryAnswer | null = null;
      let involved = false;
      let outsider = false;
      if (viewer && !inIt && window.open && !live && status !== 'rejected') {
        const verdict = await canEnterEvent({ eventId: id, playerId });
        outsider = verdict.outcome === 'outsider';
        answer =
          verdict.outcome === 'insider' ? 'yes'
          : verdict.outcome === 'outsider' ? (verdict.needsApproval ? 'ask' : 'yes')
          : verdict.reason === 'banned' ? 'banned'
          : verdict.reason === 'signed-out' ? 'ask'
          : 'invite-only';
        if (playerId != null && (answer === 'yes' || answer === 'ask')) involved = await involvedInEvent({ eventId: id, clanId: event.clanId, playerId });
      }

      let shotLeftMs: number | null = null;
      const shotCfg = mine.length > 0 && event.startProofDrawnAt != null ? parseEventRules(event.rules).startProof : null;
      if (shotCfg) {
        for (const p of mine) {
          const state = startProofState({ cfg: shotCfg, event, playerId: p.id, proof: proofOf.get(p.id), nowMs: now });
          if (state.needsUpload && state.windowEndsAt) shotLeftMs = Date.parse(state.windowEndsAt) - now;
        }
      }

      let draft: { onClock: boolean; href: string } | null = null;
      if (captainOf != null && event.draftStatus === 'active') {
        const people = draftPlayers.filter((p) => p.eventId === id);
        const order = draftTurnOrder(event.draftOrder, draftTeams.filter((t) => t.eventId === id).map((t) => t.id), event.draftStatus);
        const pool = people.some((p) => p.teamId == null);
        // 'dynamic-order' gives the turn to the weakest team, which takes the whole balance to work out:
        // there the row says the draft is on, not whose turn it is.
        const snake = parseEventRules(event.rules).balanceMode !== 'dynamic-order';
        if (pool && order.includes(captainOf)) {
          draft = { onClock: snake && getTeamForPick(order, countPicksTaken(people)) === captainOf, href: `/events/${id}/teams/${captainOf}` };
        }
      }

      const owed = mySignups.filter((s) => s.status === 'approved' && (s.feeStatus === 'pending' || s.feeStatus === 'disputed') && (s.feeAmount ?? 0) > 0);
      const { join, todos } = boardJoin(
        {
          href: `/events/${id}`,
          live,
          signedIn: viewer != null,
          inIt,
          signupStatus: status,
          window,
          signupOpensAt: event.signupOpensAt,
          answer,
          involved,
          gated: outsider && event.entryGates != null && streamedEvent({ kind: hostKind, streaming: hostStreaming }, event),
          autoAdds: event.autoEnroll != null && (!live || event.autoEnrollLate),
          fee: standardFee(event, outsider || (event.clanId === clanId && seat !== 'member')),
          owes: owed.length ? { amount: owed.reduce((n, s) => n + (s.feeAmount ?? 0), 0), disputed: owed.some((s) => s.feeStatus === 'disputed') } : null,
          shotLeftMs,
          draft,
        },
        now,
      );
      const usedSeats = [...mine.map((p) => p.seatId), ...mySignups.filter((s) => s.status === 'approved' || s.status === 'pending').map((s) => s.seatId)];
      out.set(`e${id}`, { join, todos, tags: rowTags(captainOf != null, kindsOf(usedSeats, kindOf)) });
    }),
  );

  // ── Weekly competitions ─────────────────────────────────────────────────
  const sideOf = new Map(weekSides.map((s) => [s.competitionId, s.entrants]));
  for (const w of weekRows) {
    const mine = weekEntries.filter((e) => e.competitionId === w.id);
    const own = w.clanId === clanId;
    const { join, todos } = weekJoin({
      href: `/weekly/${w.id}`,
      signedIn: viewer != null,
      entered: mine.length > 0,
      seat,
      selfSignup: own && signupOpen(w),
      entrants: (own ? w.hostEntrants : sideOf.get(w.id)) === 'selected' ? 'selected' : 'all',
      guests: guestMode(w.includeGuests),
      swept: swept(guestMode(w.includeGuests)),
      fee: w.entryFee,
      owes: mine.filter((e) => e.feeStatus === 'pending').reduce((n, e) => n + (e.feeAmount ?? 0), 0) || null,
    });
    out.set(`w${w.id}`, { join, todos, tags: rowTags(false, kindsOf(mine.map((e) => e.seatId), kindOf)) });
  }

  // ── Clan events ─────────────────────────────────────────────────────────
  for (const ce of clanEvents) {
    const m = ce.modules;
    const { join, todos } = clanEventJoin({
      href: `/clan-events/${ce.id}`,
      signedIn: viewer != null,
      insider,
      seat,
      rsvp: m.rsvp,
      going: ce.mine,
      signup: ce.signup
        ? { open: ce.signup.open, full: ce.signup.cap != null && ce.going >= ce.signup.cap, status: ce.signup.myStatus, owes: ce.signup.myFee === 'pending' }
        : null,
      fee: m.fee.on ? m.fee.amount : null,
    });
    out.set(`c${ce.id}`, { join, todos, tags: rowTags(false, ce.mine && seat ? [seat] : []) });
  }
  return out;
}

function kindsOf(seatIds: (number | null)[], kindOf: ReadonlyMap<number, string>): string[] {
  return seatIds.flatMap((id) => (id != null && kindOf.has(id) ? [kindOf.get(id)!] : []));
}
