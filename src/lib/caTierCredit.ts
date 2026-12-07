// Combat Achievement TIER tiles against the database (rules in lib/caTierTiles): when an account's
// reported tier rises, credit the tier tiles it is on whose bar that report crossed.

import { db } from '@/db';
import { completions, eventParticipants, events, eventStartProofs, submissions, tiles } from '@/db/schema';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { eventHasStarted } from '@/lib/completionGate';
import { isEventOver } from '@/lib/eventLock';
import { isDraftInProgress } from '@/lib/eventReadiness';
import { boardCountsWorld, isTileRevealed, parseEventRules } from '@/lib/eventRules';
import { startProofGate, NO_START_PROOF_FLAG } from '@/lib/startProof';
import { parseJsonArray } from '@/lib/tileKinds';
import { caTierCrossed, caTierGoal } from '@/lib/caTierTiles';
import { caTierName } from '@/lib/memberProgress';

/**
 * The account's tier went from `before` to `after` (stored 0–6; `before` null = first report).
 * `mode`: the report came from a game-mode world, so only boards counting that mode take it.
 * Returns how many tiles it credited. Never throws: the progress write already happened.
 */
export async function creditCaTierTiles(accountId: number, before: number | null, after: number, opts: { mode?: string } = {}): Promise<number> {
  try {
    if (before == null || after <= before) return 0;
    const seats = await db
      .select({ id: eventParticipants.id, eventId: eventParticipants.eventId, teamId: eventParticipants.teamId })
      .from(eventParticipants)
      .where(and(eq(eventParticipants.accountId, accountId), isNotNull(eventParticipants.teamId)));
    if (seats.length === 0) return 0;
    // clan-scope: global -- an account's own seats, across every clan it plays in: its tier is the account's.
    const live = (await db.select().from(events).where(inArray(events.id, [...new Set(seats.map((s) => s.eventId))])))
      .filter((e) => eventHasStarted(e) && !isEventOver(e) && !!e.tilesRevealed && !isDraftInProgress(e.draftStatus))
      .filter((e) => boardCountsWorld(parseEventRules(e.rules), opts.mode));
    if (live.length === 0) return 0;
    const caTiles = await db
      .select()
      .from(tiles)
      .where(and(inArray(tiles.eventId, live.map((e) => e.id)), eq(tiles.tileType, 'ca'), eq(tiles.autoTrackDisabled, 0)));
    const { syncDropTileCompletion } = await import('@/lib/submissions');
    const { queueSubmissionNotification, flushPendingNotifications } = await import('@/lib/notifications');
    let credited = 0;
    for (const tile of caTiles) {
      const goal = caTierGoal(parseJsonArray<string>(tile.targetNpcs));
      if (goal == null || !caTierCrossed(before, after, goal)) continue;
      const event = live.find((e) => e.id === tile.eventId)!;
      const rules = parseEventRules(event.rules);
      if (!isTileRevealed(rules, tile) || tile.closedAt != null) continue;
      for (const seat of seats) {
        if (seat.eventId !== event.id || seat.teamId == null) continue;
        const done = await db.query.completions.findFirst({
          where: and(eq(completions.tileId, tile.id), eq(completions.teamId, seat.teamId)),
          columns: { id: true },
        });
        if (done) continue;
        // STARTING SHOT (lib/startProof), as every other credit applies it.
        let flaggedReason: string | null = null;
        if (rules.startProof && event.startProofDrawnAt) {
          const proof = await db.query.eventStartProofs.findFirst({
            where: and(eq(eventStartProofs.eventId, event.id), eq(eventStartProofs.playerId, seat.id)),
          });
          const gate = startProofGate(rules.startProof, event, proof ?? null);
          if (gate === 'reject') continue;
          if (gate === 'flag') flaggedReason = NO_START_PROOF_FLAG;
        }
        const note = `Reached the ${caTierName(goal)} Combat Achievements tier`;
        await db.insert(submissions).values({
          tileId: tile.id,
          teamId: seat.teamId,
          playerId: seat.id,
          amount: Math.max(1, tile.requiredAmount ?? 1),
          imageUrl: null,
          note,
          flaggedReason,
          source: 'plugin',
        });
        const sync = await syncDropTileCompletion(tile.id, seat.teamId, { notifyCompletion: false });
        await queueSubmissionNotification({
          eventId: event.id,
          tileId: tile.id,
          teamId: seat.teamId,
          amount: 1,
          currentTotal: null,
          requiredAmount: null,
          imageUrl: null,
          note,
          creditPlayerName: null,
          completed: sync?.isComplete ?? false,
        });
        credited++;
      }
    }
    if (credited > 0) flushPendingNotifications().catch(() => {});
    return credited;
  } catch (e) {
    console.error('[ca-tier-tiles] crediting a tier failed', e);
    return 0;
  }
}
