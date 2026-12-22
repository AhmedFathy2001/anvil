// What a tile's dialog says once its event is over: how it went, not how to earn it. PURE: tests/tile-outcome.test.ts.

export interface OutcomeTeam {
  teamName: string;
  completedAt?: string | null;
}

const OUTCOME_LINES = 12;

/** "Red Dragons completed it on 12 Nov 2026", one line per team, earliest first; or that nobody did. */
export function outcomeLines(completedBy: readonly OutcomeTeam[], fmt: (iso: string) => string): string[] {
  if (completedBy.length === 0) return ['Nobody completed this tile.'];
  const lines = [...completedBy]
    .sort((a, b) => (a.completedAt ?? '\uffff').localeCompare(b.completedAt ?? '\uffff'))
    .map((c) => (c.completedAt ? `${c.teamName} completed it on ${fmt(c.completedAt)}.` : `${c.teamName} completed it.`));
  // A solo event's tile can be done by hundreds: the first five, and how many more.
  return lines.length > OUTCOME_LINES ? [...lines.slice(0, 5), `${(lines.length - 5).toLocaleString()} more completed it.`] : lines;
}
