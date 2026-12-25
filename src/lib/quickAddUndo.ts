// Taking back an add (Quick add, the generator). The import route says how many tiles it made, not which, so the board
// works out which ones are new by comparing its tile ids before and after. Pure: tests/quick-add-undo.

/**
 * Board tiles (not combo parts) present now that were not there before, in board order. An undo
 * is only offered when this matches what the import said it created, so a tile somebody else
 * added at the same moment is never swept up in it.
 */
export function tilesAddedSince(before: Iterable<number>, after: { id: number; position: number; parentTileId?: number | null }[]): number[] {
  const had = new Set(before);
  return after
    .filter((t) => !had.has(t.id) && t.parentTileId == null)
    .sort((a, b) => a.position - b.position)
    .map((t) => t.id);
}

/** A blank square an add filled: what it says now, and what the blank was worth. */
export interface FilledSquare {
  id: number;
  label: string;
  points: number;
}

/** The squares that were blank before and hold a tile now, in board order. */
export function squaresFilledSince(
  blanksBefore: { id: number; points?: number | null }[],
  after: { id: number; position: number; label: string }[],
  isBlank: (t: { label: string }) => boolean,
): FilledSquare[] {
  const were = new Map(blanksBefore.map((t) => [t.id, t.points ?? 1]));
  return after
    .filter((t) => were.has(t.id) && !isBlank(t))
    .sort((a, b) => a.position - b.position)
    .map((t) => ({ id: t.id, label: t.label, points: were.get(t.id)! }));
}

/** Offer the undo only when what changed is exactly what the import says it did. */
export function undoableAdd(import_: { created: number; applied: number }, added: number[], filled: FilledSquare[]): boolean {
  return import_.created + import_.applied > 0 && added.length === import_.created && filled.length === import_.applied;
}

/** The line over Undo: what the last add did. Undo takes all of it back. */
export function quickAddUndoLine(created: number, filled: number): string {
  const n = created + filled;
  return `You just added ${n} ${n === 1 ? 'tile' : 'tiles'}.`;
}
