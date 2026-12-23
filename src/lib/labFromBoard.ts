// "Copy to lab" on /staff/boards: any clan's board, copied whole onto a fresh lab session.
//
// The session is an ordinary lab board (lib/lab createLabSession) on the staffer's main character,
// of the same event type, then given the source board's own tiles (combo parts, race easier options
// and race links included, through lib/practice copyTiles) and its rules. Nothing is read back from
// the copy and nothing is written to the source: no teams, entrants or progress come along.

import { mapRuleTileIds } from '@/lib/rulesTileIds';
import { and, asc, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { events, tiles } from '@/db/schema';
import { parseStamp } from '@/lib/dbTime';
import { modeKeyFor } from '@/lib/eventModes';
import { createLabSession, ownLabCharacters } from '@/lib/lab';
import { copyTiles } from '@/lib/practice';

export async function labSessionFromEvent(actorUserId: number, source: typeof events.$inferSelect): Promise<number | null> {
  const [main] = await ownLabCharacters(actorUserId);
  if (!main) return null;
  const mode = modeKeyFor(source.format, source.scoringMode, source.rules);
  const solo = source.teamPlacement === 'solo';
  const eventId = await createLabSession(actorUserId, {
    name: `Lab: ${source.name}`.slice(0, 80),
    hours: 2,
    boardSize: source.boardSize,
    accounts: [{ accountId: main.id, name: main.rsn }],
    format: solo && mode === 'classic' ? 'solo' : mode,
    placement: solo ? 'solo' : undefined,
  });
  await db.transaction(async (tx) => {
    // clan-scope: this clan -- the lab session just created, by its id.
    const [lab] = await tx.select({ startDate: events.startDate }).from(events).where(eq(events.id, eventId)).limit(1);
    // The seeded sample tiles make way for the real ones.
    await tx.delete(tiles).where(eq(tiles.eventId, eventId));
    // clan-scope: global -- platform staff copying a board into the lab; the source is only read.
    const board = await tx
      .select({ id: tiles.id })
      .from(tiles)
      .where(and(eq(tiles.eventId, source.id), isNull(tiles.parentTileId)))
      .orderBy(asc(tiles.position), asc(tiles.id));
    const newIdOf = await copyTiles(tx, source, board.map((t) => t.id), eventId, 0, parseStamp(lab?.startDate ?? null) ?? Date.now());
    // The board's own shape and rules, not the lab format's defaults: those are what is being tested.
    await tx
      .update(events)
      .set({ boardSize: source.boardSize, boardCols: source.boardCols, format: source.format, scoringMode: source.scoringMode, rules: mapRuleTileIds(source.rules, (id) => newIdOf.get(id)), chatFeed: source.chatFeed })
      .where(eq(events.id, eventId));
  });
  return eventId;
}
