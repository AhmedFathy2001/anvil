/**
 * Places for a finished event's standings. Equal scores share a place ("1st, 1st, 3rd"), and an event
 * where nobody scored has no winner: list order is not a result. A game mode that decides places
 * itself (the last team standing, the first over the line) keeps its own order, scores or not.
 *
 * Pure: tests/final-places.test.ts.
 */
export function finalPlaces<T extends { score: number }>(rows: T[], opts: { modeDecides?: boolean } = {}): { row: T; place: number }[] {
  if (opts.modeDecides) return rows.map((row, i) => ({ row, place: i + 1 }));
  if (!rows.some((r) => r.score > 0)) return [];
  const places: { row: T; place: number }[] = [];
  rows.forEach((row, i) => {
    const before = places[i - 1];
    places.push({ row, place: before && before.row.score === row.score ? before.place : i + 1 });
  });
  return places;
}
