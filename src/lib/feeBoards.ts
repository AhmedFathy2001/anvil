import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { events, eventSignups, signupFees, weeklyCompetitions, weeklyParticipants } from '@/db/schema';
import { eventStage, type EventStage } from '@/lib/eventStage';
import { getRequiredConfirmations } from '@/lib/feeConfirmations';

export interface FeeBoard {
  eventId: number;
  name: string;
  stage: EventStage;
  /** Past its end date or force-ended — the only state where closing out is offered. */
  ended: boolean;
  endDate: string | null;
  /** Nobody has the money yet (pending or player-reported). */
  unpaid: number;
  /** A mod has it; it needs a second pair of eyes. */
  toSign: number;
  disputed: number;
  /** Money still to come in. A collected fee is already in hand, so it isn't counted. */
  outstandingGp: number;
}

export interface FeeCompetition {
  id: number;
  title: string;
  status: string;
  owes: number;
  owedGp: number;
  toConfirm: number;
}

/**
 * Every board and competition in this clan still holding entry fees, and how many confirmations
 * settling a paid fee takes. Read by the Coffer page's "Needs you" list and by a creator space's
 * Money page (admin/fees/FeesSection). The caller has already checked the fee-collector gate.
 *
 * Counts and sums come back from Postgres as strings (bigint), so every one goes through Number():
 * added as strings they concatenated, and a board showed "100000005.0M gp still out".
 */
export async function loadFeeBoards(clanId: number): Promise<{ boards: FeeBoard[]; competitions: FeeCompetition[]; required: number }> {
  // One row per (event, status). Withdrawn and rejected sign-ups are excluded the same way every
  // other fee surface excludes them: nothing was collected and nobody is chasing it.
  const rows = await db
    .select({
      eventId: events.id,
      name: events.name,
      startDate: events.startDate,
      endDate: events.endDate,
      forceEndedAt: events.forceEndedAt,
      status: signupFees.status,
      c: sql<number>`count(*)`,
      gp: sql<number>`coalesce(sum(${signupFees.amount}), 0)`,
    })
    .from(signupFees)
    .innerJoin(eventSignups, eq(signupFees.signupId, eventSignups.id))
    .innerJoin(events, eq(eventSignups.eventId, events.id))
    .where(
      and(
        eq(events.clanId, clanId),
        inArray(signupFees.status, ['pending', 'reported', 'collected', 'disputed']),
        notInArray(eventSignups.status, ['withdrawn', 'rejected']),
      ),
    )
    .groupBy(events.id, signupFees.status);

  const now = Date.now();
  const byEvent = new Map<number, FeeBoard>();
  for (const r of rows) {
    const stage = eventStage(r, now);
    const board =
      byEvent.get(r.eventId) ??
      ({
        eventId: r.eventId,
        name: r.name,
        stage,
        // 'wrap' is the only stage where closing out is offered: while a board runs, an unpaid fee
        // is a debt someone is still chasing.
        ended: stage === 'wrap',
        endDate: r.forceEndedAt ?? r.endDate,
        unpaid: 0,
        toSign: 0,
        disputed: 0,
        outstandingGp: 0,
      } satisfies FeeBoard);
    const c = Number(r.c);
    if (r.status === 'collected') board.toSign += c;
    else if (r.status === 'disputed') board.disputed += c;
    else board.unpaid += c;
    // Money nobody has yet — a collected fee is already in someone's hands, so it isn't outstanding.
    if (r.status !== 'collected') board.outstandingGp += Number(r.gp);
    byEvent.set(r.eventId, board);
  }

  // Ended boards first, oldest end date first: the stale ledgers are the ones nobody comes back to.
  const boards = [...byEvent.values()].sort(
    (a, b) =>
      Number(b.ended) - Number(a.ended) ||
      (a.endDate ?? '').localeCompare(b.endDate ?? '') ||
      a.name.localeCompare(b.name),
  );

  // Competitions with entry fees still open (lib/weeklySignups): owed, or collected and waiting for
  // its confirmation. Collecting happens on each competition's Participants page.
  const compRows = await db
    .select({
      id: weeklyCompetitions.id,
      title: weeklyCompetitions.title,
      status: weeklyCompetitions.status,
      feeStatus: weeklyParticipants.feeStatus,
      c: sql<number>`count(*)`,
      gp: sql<number>`coalesce(sum(${weeklyParticipants.feeAmount}), 0)`,
    })
    .from(weeklyParticipants)
    .innerJoin(weeklyCompetitions, eq(weeklyParticipants.competitionId, weeklyCompetitions.id))
    .where(and(eq(weeklyCompetitions.clanId, clanId), inArray(weeklyParticipants.feeStatus, ['pending', 'collected'])))
    .groupBy(weeklyCompetitions.id, weeklyParticipants.feeStatus);
  const comps = new Map<number, FeeCompetition>();
  for (const r of compRows) {
    const c = comps.get(r.id) ?? { id: r.id, title: r.title, status: r.status, owes: 0, owedGp: 0, toConfirm: 0 };
    if (r.feeStatus === 'pending') {
      c.owes += Number(r.c);
      c.owedGp += Number(r.gp);
    } else c.toConfirm += Number(r.c);
    comps.set(r.id, c);
  }
  const competitions = [...comps.values()].sort(
    (a, b) => Number(b.status === 'completed') - Number(a.status === 'completed') || a.title.localeCompare(b.title),
  );

  return { boards, competitions, required: await getRequiredConfirmations(clanId) };
}
