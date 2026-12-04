import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { submissions, tiles } from '@/db/schema';
import { syncDropTileCompletion } from '@/lib/submissions';

/**
 * Correcting one credit's amount in place, shared by the clan's own route (PATCH
 * /api/events/:id/submissions 'set-amount') and platform staff (lib/staffBoardEdit). Who may do it is
 * the caller's question; this is the what: the row keeps its picture, player and time, the change is
 * written into its note ("[Staff] amount 3 → 1 by …"), and the tile's completion is worked out again
 * (up to done, or back to not done).
 */

export interface CreditForAmount {
  id: number;
  tileId: number;
  teamId: number;
  amount: number;
  note: string | null;
  playerId: number | null;
  creditPlayerId: number | null;
}

/** The credit, only if it sits on a tile of THIS event: the id came from the caller. */
export async function creditInEvent(eventId: number, submissionId: number): Promise<CreditForAmount | null> {
  // clan-scope: global -- matched to an event the caller has already resolved (the tile join pins it to that event).
  const [row] = await db
    .select({
      id: submissions.id,
      tileId: submissions.tileId,
      teamId: submissions.teamId,
      amount: submissions.amount,
      note: submissions.note,
      playerId: submissions.playerId,
      creditPlayerId: submissions.creditPlayerId,
    })
    .from(submissions)
    .innerJoin(tiles, eq(tiles.id, submissions.tileId))
    .where(and(eq(submissions.id, submissionId), eq(tiles.eventId, eventId)))
    .limit(1);
  return row ?? null;
}

/** The note a correction leaves on the credit, appended to what it already said. */
export function amountTrailNote(note: string | null, before: number, after: number, who: string): string {
  const trail = `[Staff] amount ${before} → ${after} by ${who}`;
  return withTrail(note, trail);
}

/** A note with a staff trail added as its own sentence (no middle-dot joins in what people read). */
export function withTrail(note: string | null, trail: string): string {
  const before = (note ?? '').trim().replace(/[.\s]+$/, '');
  return (before ? `${before}. ${trail}` : trail).slice(0, 1000);
}

/** Set the amount; false when it already was that (nothing written). */
export async function applyCreditAmount(row: CreditForAmount, amount: number, who: string): Promise<boolean> {
  if (row.amount === amount) return false;
  await db
    .update(submissions)
    .set({ amount, note: amountTrailNote(row.note, row.amount, amount, who) })
    .where(eq(submissions.id, row.id));
  await syncDropTileCompletion(row.tileId, row.teamId);
  return true;
}
