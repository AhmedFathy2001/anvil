// The counts behind an event's stage: what the rail badges, the lifecycle bar and the Build
// checklist all read from.
//
// Wrapped in React's `cache` so the admin shell (which draws the rail) and the event layout (which
// draws the lifecycle bar) share ONE set of queries per request instead of each running their own.

import { cache } from 'react';
import { db } from '@/db';
import { events, eventSignups, payouts, surveyQuestions, surveyResponses, teams, tiles, eventParticipants } from '@/db/schema';
import { and, count, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { eventTileCount } from '@/lib/utils';
import { writtenTile } from '@/lib/writtenTiles';
import { computeStartReadiness, startBlockerLabel } from '@/lib/eventReadiness';
import { placementOf } from '@/lib/teamPlacement';
import type { StageCounts } from '@/lib/eventStage';

export const getEventRow = cache(async (eventId: number) =>
  // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
  db.query.events.findFirst({ where: eq(events.id, eventId) }),
);

export const getStageCounts = cache(async (eventId: number): Promise<StageCounts> => {
  const event = await getEventRow(eventId);

  const [
    [tileRow],
    [teamRow],
    [assignedRow],
    [totalPlayerRow],
    [approvedRow],
    [pendingRow],
    [payoutRow],
    [unpaidRow],
    [questionRow],
    [responseRow],
  ] = await Promise.all([
    // BOARD tiles only. A mission isn't a cell on the board — it's announced mid-event and scores
    // as a bonus outside the board total (lib/boardScoring) — so counting it here would report a
    // 5×5 as a 27-tile board and read as "2 tiles over" against expectedTiles. Untouched
    // placeholders don't count either (lib/writtenTiles).
    db
      .select({ n: count() })
      .from(tiles)
      .where(and(eq(tiles.eventId, eventId), or(isNull(tiles.mission), eq(tiles.mission, 0)), isNull(tiles.parentTileId), writtenTile)),
    db.select({ n: count() }).from(teams).where(eq(teams.eventId, eventId)),
    db
      .select({ n: count() })
      .from(eventParticipants)
      .where(and(eq(eventParticipants.eventId, eventId), isNotNull(eventParticipants.teamId))),
    db.select({ n: count() }).from(eventParticipants).where(eq(eventParticipants.eventId, eventId)),
    db
      .select({ n: count() })
      .from(eventSignups)
      .where(and(eq(eventSignups.eventId, eventId), eq(eventSignups.status, 'approved'))),
    db
      .select({ n: count() })
      .from(eventSignups)
      .where(and(eq(eventSignups.eventId, eventId), eq(eventSignups.status, 'pending'))),
    db.select({ n: count() }).from(payouts).where(eq(payouts.eventId, eventId)),
    db
      .select({ n: count() })
      .from(payouts)
      .where(and(eq(payouts.eventId, eventId), eq(payouts.status, 'pending'))),
    // The wrap-up stage counts the POST survey's questions; sign-up questions belong to entry.
    db.select({ n: count() }).from(surveyQuestions).where(and(eq(surveyQuestions.eventId, eventId), eq(surveyQuestions.stage, 'post'))),
    db.select({ n: count() }).from(surveyResponses).where(eq(surveyResponses.eventId, eventId)),
  ]);

  const readiness = computeStartReadiness({
    draftStatus: event?.draftStatus ?? 'none',
    teamCount: teamRow.n,
    assignedPlayerCount: assignedRow.n,
    totalPlayerCount: totalPlayerRow.n,
    placement: event ? placementOf(event) : null,
  });

  return {
    tileCount: tileRow.n,
    expectedTiles: event ? eventTileCount(event.format, event.scoringMode, event.boardSize, event.boardCols) : 0,
    teamCount: teamRow.n,
    assignedPlayers: assignedRow.n,
    signupCount: approvedRow.n,
    pendingSignups: pendingRow.n,
    unpaidPayouts: unpaidRow.n,
    payoutCount: payoutRow.n,
    surveyResponses: responseRow.n,
    hasSurvey: questionRow.n > 0,
    blockers: readiness.blockers.map(startBlockerLabel),
    placement: event ? placementOf(event) : null,
  };
});
