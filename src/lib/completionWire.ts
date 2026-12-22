/**
 * Completions as the event page sends them to the browser. A solo event with a thousand entrants has
 * thousands, and spelling out every field name on each row made them most of the page. Rows keep
 * their order; the points are left off when there is no frozen award.
 */
export type PackedCompletion = [id: number, teamId: number, tileId: number, completedAt: string, awardedPoints?: number];

export interface WireCompletion {
  id: number;
  teamId: number;
  tileId: number;
  completedAt: string;
  awardedPoints?: number | null;
}

export function packCompletions(rows: readonly WireCompletion[]): PackedCompletion[] {
  return rows.map((c) =>
    c.awardedPoints == null ? [c.id, c.teamId, c.tileId, c.completedAt] : [c.id, c.teamId, c.tileId, c.completedAt, c.awardedPoints],
  );
}

export function unpackCompletions(rows: readonly PackedCompletion[]): WireCompletion[] {
  return rows.map(([id, teamId, tileId, completedAt, awardedPoints]) => ({ id, teamId, tileId, completedAt, awardedPoints: awardedPoints ?? null }));
}
