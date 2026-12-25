import { and, eq, isNotNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { eventParticipants } from '@/db/schema';

/**
 * Loot hauled on a board: the plugin's running loot value per player (`lootGpGained`, every drop it
 * priced this event, lib/eventRecap's Loot Lord number) added up for the whole event and per team.
 * Shown as what was seen, never part of scoring.
 */
export async function eventLootTotals(eventId: number): Promise<{ total: number; byTeam: Map<number, number> }> {
  // clan-scope: global -- one event's own player rows, by its id; the page resolved the event.
  const rows = await db
    .select({ teamId: eventParticipants.teamId, gp: sql<string>`coalesce(sum(${eventParticipants.lootGpGained}), 0)` })
    .from(eventParticipants)
    .where(and(eq(eventParticipants.eventId, eventId), isNotNull(eventParticipants.teamId)))
    .groupBy(eventParticipants.teamId);
  const byTeam = new Map<number, number>();
  let total = 0;
  for (const r of rows) {
    const gp = Number(r.gp) || 0;
    total += gp;
    if (r.teamId != null) byTeam.set(r.teamId, gp);
  }
  return { total, byTeam };
}
