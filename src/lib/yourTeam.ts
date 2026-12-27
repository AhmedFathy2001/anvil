/**
 * The "Your team" bar at the top of a board: where the viewer's own team stands and the tiles worth
 * going for next. Pure, so the wording and the picks are tested without a page.
 */

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;
}

export interface TeamStanding {
  /** "1st", or "Joint 1st" for level teams. Null while nobody has scored: that is no place at all. */
  place: string | null;
  of: number;
  gap: string;
}

export function teamStanding(
  teams: { id: number; name: string }[],
  scoreOf: (teamId: number) => number,
  teamId: number,
  pointsMode: boolean,
  /** The event is over: say how it finished, not how it is going. */
  ended = false,
): TeamStanding | null {
  if (!teams.some((t) => t.id === teamId)) return null;
  const mine = scoreOf(teamId);
  const others = teams.filter((t) => t.id !== teamId);
  const ahead = others.filter((t) => scoreOf(t.id) > mine);
  const top = Math.max(mine, ...others.map((t) => scoreOf(t.id)));
  if (top <= 0) return { place: null, of: teams.length, gap: ended ? 'Nobody scored' : 'Nobody has scored yet' };
  const level = others.filter((t) => scoreOf(t.id) === mine);
  const place = `${level.length > 0 ? 'Joint ' : ''}${ordinal(ahead.length + 1)}`;
  let gap: string;
  if (ahead.length === 0) {
    if (level.length === 0) {
      // Alone in front: how far, and from whom.
      const next = others.length > 0 ? others.reduce((a, b) => (scoreOf(b.id) > scoreOf(a.id) ? b : a)) : null;
      gap = ended ? 'Finished first' : next ? `${(mine - scoreOf(next.id)).toLocaleString()}${pointsMode ? ' pts' : ''} ahead of ${next.name}` : 'In the lead';
    }
    else gap = `${ended ? 'Finished level' : 'Level'} with ${level.length === 1 ? level[0].name : `${level.length} others`}`;
  } else {
    // The team directly above: the smallest score that still beats ours.
    const above = ahead.reduce((a, b) => (scoreOf(b.id) < scoreOf(a.id) ? b : a));
    const by = `${(scoreOf(above.id) - mine).toLocaleString()}${pointsMode ? ' pts' : ''} behind ${above.name}`;
    gap = ended ? `Finished ${by}` : by;
  }
  return { place, of: teams.length, gap };
}

export interface TileProgress {
  id: number;
  current: number;
  goal: number;
}

/** Started but not finished, nearest to done first. */
export function closestToDone<T extends TileProgress>(tiles: T[], limit = 3): T[] {
  return tiles
    .filter((t) => t.goal > 0 && t.current > 0 && t.current < t.goal)
    .sort((a, b) => b.current / b.goal - a.current / a.goal)
    .slice(0, limit);
}

/** What a tile would do for a line: finish it, or leave one more to go. Finishing wins. */
export function lineNotes(nearly: { line: { name: string }; missing: number[] }[]): Map<number, string> {
  const notes = new Map<number, string>();
  for (const n of nearly.filter((x) => x.missing.length === 1)) {
    if (!notes.has(n.missing[0])) notes.set(n.missing[0], `Finishes ${n.line.name.toLowerCase()}`);
  }
  for (const n of nearly.filter((x) => x.missing.length === 2)) {
    for (const pos of n.missing) {
      if (!notes.has(pos)) notes.set(pos, `${n.line.name} needs this and one more`);
    }
  }
  return notes;
}

export interface Leader {
  /** "Blue", "Blue and Red", or "3 teams" when more than two are level. */
  name: string;
  /** The leader's colour; null when several are level. */
  color: string | null;
  score: number;
  line: string;
}

/** Who is in front, for a viewer with no team of their own. Null until somebody has scored. */
export function leaderOf(
  teams: { id: number; name: string; color: string }[],
  scoreOf: (teamId: number) => number,
  noun: 'teams' | 'players',
  ended = false,
): Leader | null {
  if (teams.length < 2) return null;
  const score = teams.reduce((top, t) => Math.max(top, scoreOf(t.id)), 0);
  if (score <= 0) return null;
  const top = teams.filter((t) => scoreOf(t.id) === score);
  if (top.length === 1) return { name: top[0].name, color: top[0].color, score, line: ended ? 'Finished first' : 'In the lead' };
  return {
    name: top.length === 2 ? `${top[0].name} and ${top[1].name}` : `${top.length.toLocaleString()} ${noun}`,
    color: null,
    score,
    line: ended ? 'Finished level at the top' : 'Level at the top',
  };
}

/** The rival closest to taking a line: one tile short, the highest scorer first. */
export function rivalOneAway<L>(
  rivals: { name: string; score: number; nearly: { line: L; missing: number[] }[] }[],
): { name: string; position: number; line: L } | null {
  for (const r of [...rivals].sort((a, b) => b.score - a.score)) {
    const near = r.nearly.find((n) => n.missing.length === 1);
    if (near) return { name: r.name, position: near.missing[0], line: near.line };
  }
  return null;
}
