import { db } from '@/db';
import { accounts, eliminationCuts, eventParticipants, events, surveyQuestions, teams, users } from '@/db/schema';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { requireEventForPage } from '@/lib/eventScope';
import { verifyAdminOrModerator } from '@/lib/auth';
import { clanHref } from '@/lib/clanPath';
import { eventEditLocked } from '@/lib/eventLock';
import { placementOf } from '@/lib/teamPlacement';
import { idParam } from '@/lib/routeIds';
import { eventHasStarted } from '@/lib/completionGate';
import { parseEventRules } from '@/lib/eventRules';
import { requireClan } from '@/lib/clanContext';
import { getRequiredConfirmations } from '@/lib/feeConfirmations';
import { toQuestionView } from '@/lib/survey';
import PlayersTeamsClient, { type PTEvent, type PTPlayer, type PTTeam } from './PlayersTeamsClient';

export const dynamic = 'force-dynamic';

/**
 * Players & teams: everybody on their way onto this board, and where they ended up.
 *
 * Replaces flipping between the Sign-ups tab (who asked, who paid) and the Teams & Draft tab (who is
 * on which team). Both of those pages stay, one click away, for the long tail: sign-up answers, fee
 * proof, draft order and balancing.
 */
export default async function PlayersAndTeamsPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const id = idParam(eventId);

  const session = await verifyAdminOrModerator();
  if (!session) redirect(await clanHref(`/admin/events/${id}/signups`));

  await requireEventForPage(id);
  const event = await db.query.events.findFirst({ where: eq(events.id, id) });
  if (!event) notFound();

  const [teamRows, playerRows] = await Promise.all([
    db.select({ id: teams.id, name: teams.name, color: teams.color, captainUserId: teams.captainUserId }).from(teams).where(eq(teams.eventId, id)),
    db
      .select({ id: eventParticipants.id, name: eventParticipants.name, teamId: eventParticipants.teamId, pickNumber: eventParticipants.pickNumber, clanMemberId: eventParticipants.clanMemberId, accountId: eventParticipants.accountId, frozenAt: eventParticipants.frozenAt, discord: eventParticipants.discord, timezone: eventParticipants.timezone })
      .from(eventParticipants)
      .where(eq(eventParticipants.eventId, id)),
  ]);

  // Who each player is on the site, so "Make captain" can hand a team to them. A captain picks from
  // their own login, so only a claimed character with a login can be one.
  const accountIds = [...new Set(playerRows.map((p) => p.accountId).filter((v): v is number => v != null))];
  const logins = accountIds.length
    ? await db
        .select({ accountId: accounts.id, userId: users.id })
        .from(accounts)
        .innerJoin(users, eq(users.playerId, accounts.playerId))
        .where(and(inArray(accounts.id, accountIds), isNotNull(accounts.claimedAt)))
    : [];
  const userByAccount = new Map(logins.map((l) => [l.accountId, l.userId]));

  const players: PTPlayer[] = playerRows.map((p) => ({
    id: p.id,
    name: p.name,
    teamId: p.teamId,
    pickNumber: p.pickNumber,
    clanMemberId: p.clanMemberId,
    accountId: p.accountId,
    userId: p.accountId != null ? userByAccount.get(p.accountId) ?? null : null,
    benched: p.frozenAt != null,
    discord: p.discord,
    timezone: p.timezone,
  }));
  // Elimination (lib/gameModes): which teams are out, so their columns say so and take nobody new.
  const cuts = parseEventRules(event.rules).elimination
    ? await db.select({ teamId: eliminationCuts.teamId, round: eliminationCuts.round }).from(eliminationCuts).where(and(eq(eliminationCuts.eventId, id), isNull(eliminationCuts.undoneAt)))
    : [];
  const outRound = new Map(cuts.map((c) => [c.teamId, c.round]));
  const teamList: PTTeam[] = teamRows
    .sort((a, b) => a.id - b.id)
    .map((t) => ({ id: t.id, name: t.name, color: t.color, captainUserId: t.captainUserId, outRound: outRound.get(t.id) ?? null }));

  let draftOrder: number[] = [];
  try {
    const parsed = event.draftOrder ? JSON.parse(event.draftOrder) : [];
    if (Array.isArray(parsed)) draftOrder = parsed.filter((x): x is number => typeof x === 'number');
  } catch {
    draftOrder = [];
  }

  const ev: PTEvent = {
    id: event.id,
    name: event.name,
    signupsEnabled: event.signupsEnabled,
    signupsAutoApprove: event.signupsAutoApprove,
    autoEnroll: event.autoEnroll,
    signupFee: event.signupFee,
    guestSignupFee: event.guestSignupFee,
    teamPlacement: placementOf(event),
    teamFormation: event.teamFormation,
    startDate: event.startDate,
    rules: event.rules,
    draftStatus: event.draftStatus,
    draftOrder,
    started: !!event.forceEndedAt || eventHasStarted(event),
  };

  // A player's panel reads their answers under this board's own prompts, and settles fees the way
  // the clan counts them (lib/feeConfirmations).
  const clan = await requireClan();
  const [questions, confirmationsRequired] = await Promise.all([
    db
      .select()
      .from(surveyQuestions)
      .where(and(eq(surveyQuestions.eventId, id), eq(surveyQuestions.stage, 'signup')))
      .then((rows) => rows.sort((a, b) => a.position - b.position).map(toQuestionView)),
    getRequiredConfirmations(clan.id),
  ]);

  return (
    <PlayersTeamsClient
      event={ev}
      teams={teamList}
      players={players}
      locked={eventEditLocked(event)}
      questions={questions}
      viewer={{ role: session.role, id: session.userId, confirmationsRequired }}
    />
  );
}
