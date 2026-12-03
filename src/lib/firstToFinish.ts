/**
 * "First to finish" (tiles.first_only, 0321): only the first team to finish a tile scores it. On a
 * normal board every team that finishes a tile gets it ("Just do it"); here the first completion
 * claims it and every later team is refused, with a note that says so. A mission has its own
 * lockout (lib/eventRules), and an event-wide lockout covers every tile already.
 *
 * Pure: the completion gate (lib/completionGate) asks it, and the tests do.
 */

export const FIRST_TO_FINISH_TAKEN = 'Another team finished this tile first: only the first team to finish it scores it.';

/** Why this team can't complete the tile, or null when it may. */
export function firstToFinishRefusal(
  tile: { firstOnly?: number | boolean | null; mission?: number | boolean | null },
  completedBy: readonly number[],
  teamId: number,
): string | null {
  if (!tile.firstOnly || tile.mission) return null;
  return completedBy.some((t) => t !== teamId) ? FIRST_TO_FINISH_TAKEN : null;
}
