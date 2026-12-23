// How a person did in past events, on one scale whatever each event's points were worth.
//
// Raw points cannot be compared across events: on a board that counts tiles an average night is 2, on
// a points board it is 2,000, and one organizer prices the same tile ten times what another does. So
// each event is read against itself: a person's points over what the average SCORER got in that event.
// 1 is an average night, 2 is twice that, whatever the board.
//
// Scorers, not everyone enrolled: a roster padded with people who never showed would otherwise make
// turning up look like brilliance.
//
// PURE — no database import. lib/playerProfile feeds it; tests/event-evidence.test.ts pins the rules.

/** One huge night counts as this many average ones at most, so it cannot carry a rating alone. */
export const MAX_EVENT_SCORE = 4;

/** Event id → the average points of the people who scored in it. No entry when nobody scored. */
export function scorerAverages(facts: readonly { eventId: number; points: number }[]): Map<number, number> {
  const sums = new Map<number, { total: number; n: number }>();
  for (const f of facts) {
    if (!(f.points > 0)) continue;
    const s = sums.get(f.eventId) ?? { total: 0, n: 0 };
    s.total += f.points;
    s.n += 1;
    sums.set(f.eventId, s);
  }
  return new Map([...sums].map(([id, s]) => [id, s.total / s.n]));
}

/** Points as a multiple of that event's average scorer. Null when the event says nothing about anyone. */
export function eventScore(points: number, average: number | undefined): number | null {
  if (!average) return null;
  return Math.min(MAX_EVENT_SCORE, Math.max(0, points) / average);
}

/** The weighted mean of a person's event scores, and how many events could be scored at all. */
export function foldEvidence(
  rows: readonly { eventId: number; points: number; weight: number }[],
  averages: ReadonlyMap<number, number>,
): { evidence: number; events: number } {
  let sum = 0;
  let weight = 0;
  let events = 0;
  for (const r of rows) {
    const score = eventScore(r.points, averages.get(r.eventId));
    if (score == null) continue;
    sum += r.weight * score;
    weight += r.weight;
    events += 1;
  }
  return { evidence: weight > 0 ? sum / weight : 0, events };
}
