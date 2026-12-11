// A tile's difficulty as one word (easy / medium / hard / luck) for a board square, read from the
// board-balance effort model (lib/balanceEffort): the same hours and realizability the Tiles tab's
// balance panel prices the board on. Tiles store no difficulty of their own; this derives it.
//
// PURE: no database, no datasets, so the board, the tests and the server share it.
//
//   luck    a drop the model calls a lottery (unlikely to land inside the event however long you camp)
//   hard    out of reach in the window, a long shot, or the board's top third by effort-hours
//   medium  the middle third
//   easy    the bottom third
//
// Thirds are taken over this board's own graded tiles, so a board always reads as a mix, but two
// floors keep the words honest on a lopsided board: nothing under an hour is ever "hard", and
// nothing over a long day is ever "easy". A tile the model can't price gets no word at all.

export type EffortGrade = 'easy' | 'medium' | 'hard' | 'luck';

export const EFFORT_GRADE_WORD: Record<EffortGrade, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard', luck: 'Luck' };

/** Never "hard" under this many effort-hours. */
const HARD_MIN_HOURS = 1;
/** Never "easy" over this many. */
const EASY_MAX_HOURS = 8;

export interface EffortGradeInput {
  tileId: number;
  /** Hours the tile is priced against (lib/balanceEffort TileEffort.pricingHours); null = unmodelled. */
  pricingHours: number | null;
  /** The skill premium on those hours. */
  difficulty: number;
  pClass: 'grind' | 'long-shot' | 'lottery' | 'unreachable' | null;
}

export function gradeEfforts(perTile: readonly EffortGradeInput[]): Map<number, EffortGrade> {
  const out = new Map<number, EffortGrade>();
  const graded: { tileId: number; hours: number }[] = [];
  for (const t of perTile) {
    if (t.pClass === 'lottery') {
      out.set(t.tileId, 'luck');
      continue;
    }
    if (t.pricingHours == null || Number.isNaN(t.pricingHours)) continue;
    if (t.pClass === 'unreachable' || t.pClass === 'long-shot' || !Number.isFinite(t.pricingHours)) {
      out.set(t.tileId, 'hard');
      continue;
    }
    graded.push({ tileId: t.tileId, hours: Math.max(0, t.pricingHours) * (t.difficulty > 0 ? t.difficulty : 1) });
  }
  graded.sort((a, b) => a.hours - b.hours || a.tileId - b.tileId);
  const n = graded.length;
  graded.forEach((g, i) => {
    // Thirds by rank: the bottom third easy, the top third hard.
    let grade: EffortGrade = i < n / 3 ? 'easy' : i >= (2 * n) / 3 ? 'hard' : 'medium';
    if (grade === 'hard' && g.hours < HARD_MIN_HOURS) grade = 'medium';
    if (grade === 'easy' && g.hours > EASY_MAX_HOURS) grade = 'medium';
    out.set(g.tileId, grade);
  });
  return out;
}
