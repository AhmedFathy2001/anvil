// The "Run an event" guide for one event, read on the server (lib/guidedFlows/runEvent).
//
// The event home draws it as the top of its checklist (OverviewClient). It used to be a strip the
// event layout drew above the home page, stacked over a second card of its own checks; the two are
// one card now, so the facts are read where that card is drawn.

import type { events } from '@/db/schema';
import type { FlowView } from '@/lib/guidedFlow';
import { runEventFlow } from '@/lib/guidedFlows/runEvent';
import { eventAxes } from '@/lib/eventAxes';
import { eventStage } from '@/lib/eventStage';
import { getStageCounts } from '@/lib/eventStageCounts';
import { flaggedProofCount } from '@/lib/flaggedProofs';
import { placementOf } from '@/lib/teamPlacement';
import { authoringModel } from '@/lib/tileAuthoring';
import { isTileRaceFormat } from '@/lib/utils';

export async function runEventGuideFor(event: typeof events.$inferSelect): Promise<FlowView> {
  // Same per-request cache the rail reads, so the two never disagree and never double-query.
  const counts = await getStageCounts(event.id);
  const { noun, nounPlural } = authoringModel(event);
  return runEventFlow({
    eventId: event.id,
    stage: eventStage(event),
    noun: { one: noun, many: nounPlural },
    startDate: event.startDate ?? null,
    endDate: event.endDate ?? null,
    tileCount: counts.tileCount,
    expectedTiles: counts.expectedTiles,
    teamCount: counts.teamCount,
    assignedPlayers: counts.assignedPlayers,
    signupCount: counts.signupCount,
    pendingSignups: counts.pendingSignups,
    flaggedProofs: await flaggedProofCount(event.id),
    payoutCount: counts.payoutCount,
    unpaidPayouts: counts.unpaidPayouts,
    blockers: counts.blockers,
    individual: eventAxes(event).competitors === 'individuals',
    placement: placementOf(event),
    race: isTileRaceFormat(event.format),
    usesSignups: event.signupsEnabled !== false,
  });
}
