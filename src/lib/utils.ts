import { modeKeyFor } from '@/lib/eventModes';
import { gridDims, gridLabel } from '@/lib/gridDims';

export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

/**
 * A placing, written the way a person says it: 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st.
 *
 * The teens are the whole reason this is not a lookup on the last digit — "11st" is the bug every
 * hand-rolled version of this has. Lived privately in lib/weeklyPrizeSettle, which is a strange
 * place for it and one nobody else could find; a third copy was about to be written for the clan
 * standing before this moved here.
 *
 * Note lib/../ApexSignals has a same-named helper with a DIFFERENT contract — it returns the suffix
 * alone, for a design that renders the number at a different size. That one is deliberately not
 * this, and merging them would silently change what it prints.
 */
export function ordinal(n: number): string {
  const rest = n % 100;
  if (rest >= 11 && rest <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}

/**
 * Format large numbers with K/M/B suffixes
 * e.g., 4000000 -> "4M", 200000 -> "200K", 1500 -> "1.5K"
 */
/**
 * The exact figures behind formatNumber's "19M / 20.1M", for a hover title: "19,023,122 / 20,142,002".
 * Undefined when nothing was abbreviated, so short counts get no redundant tooltip.
 */
export function exactTitle(...nums: number[]): string | undefined {
  return nums.some((n) => n >= 1_000) ? nums.map((n) => n.toLocaleString('en-US')).join(' / ') : undefined;
}

export function formatNumber(num: number, decimals: number = 1): string {
  if (num >= 1_000_000_000) {
    const val = num / 1_000_000_000;
    return val % 1 === 0 ? `${val}B` : `${val.toFixed(decimals)}B`;
  }
  if (num >= 1_000_000) {
    const val = num / 1_000_000;
    return val % 1 === 0 ? `${val}M` : `${val.toFixed(decimals)}M`;
  }
  if (num >= 1_000) {
    const val = num / 1_000;
    return val % 1 === 0 ? `${val}K` : `${val.toFixed(decimals)}K`;
  }
  return num.toString();
}

/**
 * The weight a single tile contributes to a team's score.
 * In 'points' mode it's the tile's configured `points` (default 1); in classic
 * 'tiles' mode every tile is worth 1. This is the one place the two scoring modes
 * diverge — everything else (completion mechanics, blackout detection) is shared.
 */
export function tileWeight(
  scoringMode: string | null | undefined,
  points: number | null | undefined,
): number {
  if (scoringMode === 'points') return points ?? 0;
  return 1;
}

/** True when the event tallies standings by summed point weights rather than tile counts. */
export function isPointsMode(scoringMode: string | null | undefined): boolean {
  return scoringMode === 'points';
}

/**
 * True when the event is the ordered linear "tile race" track rather than a grid.
 * In this format tiles are completed in sequence (sequential lock) and a team's
 * standing is the furthest tile it has reached. Mirrors {@link isPointsMode}.
 */
export function isTileRaceFormat(format: string | null | undefined): boolean {
  return format === 'tilerace';
}

/**
 * A ladder event: a points-scored task list rendered as an individual leaderboard (teams optional).
 * Same engine as Point Hunt (dynamic points-scored tile list) — only the render differs.
 */
export function isLadderFormat(format: string | null | undefined): boolean {
  return format === 'ladder';
}

/**
 * Total tiles for an event, accounting for all three shapes:
 *   • classic bingo (bingo + tiles) → a grid, cols × rows (lib/gridDims)
 *   • Point Hunt (bingo + points) → an arbitrary task list → N
 *   • tile race (tilerace)           → a linear track       → N
 * `boardSize` is N, or a grid's rows; `boardCols` a grid's columns (null = square).
 */
export function eventTileCount(
  format: string | null | undefined,
  scoringMode: string | null | undefined,
  boardSize: number,
  boardCols?: number | null,
): number {
  if (isTileRaceFormat(format)) return boardSize;
  if (isLadderFormat(format)) return boardSize; // dynamic task list, like points
  if (isPointsMode(scoringMode)) return boardSize;
  const { cols, rows } = gridDims({ boardSize, boardCols });
  return cols * rows;
}

/** Short mode label for badges/headers. Pass the event's rules JSON to name reveal modes. */
export function eventModeLabel(
  format: string | null | undefined,
  scoringMode: string | null | undefined,
  rules?: string | null,
): string {
  switch (modeKeyFor(format, scoringMode, rules)) {
    case 'race': return 'Tile race';
    case 'showdown': return 'Showdown';
    case 'luckydraw': return 'Lucky draw';
    case 'bounty': return 'Bounty hunt';
    case 'ladder': return 'Ladder';
    case 'leagues': return 'Point Hunt';
    case 'battleship': return 'Battleship';
    case 'territory': return 'Territory war';
    case 'elimination': return 'Elimination';
    case 'snakes': return 'Shortcuts and skulls';
    default: return 'Bingo';
  }
}

/**
 * What to CALL this event in a sentence — "Start the ladder now", "the race hasn't started".
 * A ladder and a race aren't bingos, and admin copy that calls everything a bingo reads as a bug.
 */
export function eventNoun(format: string | null | undefined): 'bingo' | 'race' | 'ladder' {
  if (isTileRaceFormat(format)) return 'race';
  if (isLadderFormat(format)) return 'ladder';
  return 'bingo';
}

/** Compact shape badge, e.g. "5×5", "7×4" (columns × rows), "Race of 12", "Leagues of 30", "Showdown of 12". */
export function eventShapeBadge(
  format: string | null | undefined,
  scoringMode: string | null | undefined,
  /** Null on a PUBLIC view of a board the host hasn't revealed: its size is part of what is hidden. */
  boardSize: number | null,
  rules?: string | null,
  /** A classic grid's columns (events.board_cols); null/absent = square. */
  boardCols?: number | null,
): string {
  const key = modeKeyFor(format, scoringMode, rules);
  if (boardSize == null) {
    if (key === 'classic') return 'Bingo';
    if (key === 'race') return 'Race';
    return eventModeLabel(format, scoringMode, rules);
  }
  if (key === 'classic') return gridLabel(gridDims({ boardSize, boardCols }));
  if (key === 'race') return `Race of ${boardSize}`;
  return `${eventModeLabel(format, scoringMode, rules)} of ${boardSize}`;
}
