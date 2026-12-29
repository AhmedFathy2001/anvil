/**
 * A competitive tile's credited rows turned into ranked runs (pure): each run's value for the tile's
 * measure, its team gear (every member of one raid added up), the team budget, the custom score and
 * its breakdown, and the runs that didn't count with why.
 */
import { type CompeteMeasure, type CompeteRun, isSupplyMeasure, runValue, supplyValue } from '@/lib/competeRules';
import { type RunFacts, type ScoreRule, type ScorePart, scoreRun } from '@/lib/competeScore';

export interface RunRow {
  id: number;
  teamId: number;
  playerId: number | null;
  amount: number;
  durationSeconds: number | null;
  gearValue: number | null;
  facts: RunFacts | null;
  at: number;
}

/** What a standing carries for the leaderboard: the run's facts, its score's parts, the rows behind it. */
export interface RunRef {
  facts: RunFacts;
  parts?: ScorePart[];
  rows: number[];
}

export interface RunOut {
  teamId: number;
  playerId: number | null;
  at: number;
  why: string;
}

/** Two reports of one raid by teammates: same team, the same clear time (within 2s), filed close together. */
const SAME_RUN_SEC = 2;
const SAME_RUN_MS = 20 * 60_000;

export function buildRuns(measure: CompeteMeasure, rule: ScoreRule | null, teamCap: number | null, rows: RunRow[], fmtGp: (n: number) => string, raid = false): { runs: CompeteRun[]; out: RunOut[] } {
  const sorted = [...rows].sort((a, b) => a.at - b.at || a.id - b.id);
  // The runs of one raid, by team: each member's own report of it.
  const groups: RunRow[][] = [];
  for (const r of sorted) {
    const sec = r.durationSeconds ?? r.facts?.sec ?? null;
    // One raid holds each member once and no more than its party: a second run at the same time (two
    // solo clears, two trios) is its own. Reports that don't agree on the party, or didn't see it, are
    // still one raid, held to the largest party reported. Only a clear seen as solo stands alone.
    const party = r.facts?.party ?? null;
    const room = (x: RunRow[]) => {
      const seen = [party, ...x.map((y) => y.facts?.party ?? null)].filter((n): n is number => n != null);
      return seen.length > 0 && !seen.some((n) => n < 2) && x.length < Math.max(...seen);
    };
    const g = sec == null ? undefined : groups.find((x) => x[0].teamId === r.teamId && room(x) && !x.some((y) => y.playerId != null && y.playerId === r.playerId) && (x[0].facts?.lvl ?? null) === (r.facts?.lvl ?? null) && Math.abs((x[0].durationSeconds ?? x[0].facts?.sec ?? -99) - sec) <= SAME_RUN_SEC && r.at - x[0].at <= SAME_RUN_MS);
    if (g) g.push(r);
    else groups.push([r]);
  }
  const teamGpOf = new Map<RunRow, number | null>();
  const missingOf = new Map<RunRow, number>();
  const groupOf = new Map<RunRow, RunRow[]>();
  for (const g of groups) {
    const byPlayer = new Map<number | string, RunRow>();
    for (const r of g) byPlayer.set(r.playerId ?? `row${r.id}`, r);
    const party = Math.max(1, ...g.map((r) => r.facts?.party ?? 1));
    const gps = [...byPlayer.values()].map((r) => r.gearValue);
    // In a raid an unseen party is unknown, never a solo: one report would pass for the whole team's gear.
    const known = gps.every((v) => v != null) && !(raid && g.every((r) => r.facts?.party == null));
    const total = known && byPlayer.size >= party ? gps.reduce((a: number, b) => a + (b ?? 0), 0) : null;
    for (const r of g) {
      groupOf.set(r, g);
      teamGpOf.set(r, total);
      missingOf.set(r, Math.max(0, party - byPlayer.size));
    }
  }

  const runs: CompeteRun[] = [];
  const out: RunOut[] = [];
  const ties = rule?.ties ?? ['gear', 'first'];
  for (const r of sorted) {
    const teamGp = teamGpOf.get(r) ?? null;
    const facts: RunFacts = { ...(r.facts ?? {}), sec: r.durationSeconds ?? r.facts?.sec ?? null, gp: r.gearValue ?? r.facts?.gp ?? null, teamGp };
    const reject = (why: string) => out.push({ teamId: r.teamId, playerId: r.playerId, at: r.at, why });
    if (teamCap != null || measure === 'teamgear') {
      if (teamGp == null) {
        const missing = missingOf.get(r) ?? 0;
        reject(missing > 0 ? `team gear unknown: ${missing} of the team didn't report their gear` : raid && r.facts?.party == null ? "team gear unknown: the party size wasn't seen" : 'team gear unknown');
        continue;
      }
      if (teamCap != null && teamGp > teamCap) {
        reject(`team gear was ${fmtGp(teamGp)}, over the ${fmtGp(teamCap)} team cap`);
        continue;
      }
    }
    let value: number | null;
    let parts: ScorePart[] | undefined;
    if (measure === 'score' && rule) {
      const s = scoreRun(rule, facts);
      if (!s || s.missing) {
        reject(`couldn't be scored: ${s?.missing ?? 'a fact'} wasn't seen`);
        continue;
      }
      value = s.total;
      parts = s.parts;
    } else if (isSupplyMeasure(measure)) {
      // Fewest supplies: only a run whose eating and drinking the plugin saw can rank on it.
      value = supplyValue(measure, facts);
      if (value == null) {
        reject(measure === 'food' ? "can't rank on least food: what you ate in the fight wasn't seen (update the Anvil plugin)" : "can't rank on fewest supplies: what you ate and drank in the fight wasn't seen (update the Anvil plugin)");
        continue;
      }
    } else if (measure === 'teamgear') {
      value = teamGp;
    } else {
      value = runValue(measure, { amount: r.amount, durationSeconds: r.durationSeconds, gearValue: r.gearValue });
    }
    if (value == null) continue;
    // Tie-breaks in the host's order ("first" is always last, from the time it was filed).
    // Fewest supplies and team gear: an equal result goes to whoever got there first, nothing else.
    const tie = isSupplyMeasure(measure) || measure === 'teamgear' ? [] : ties.filter((t) => t !== 'first').map((t) => (t === 'gear' ? facts.gp ?? Number.MAX_SAFE_INTEGER : facts.deaths ?? 0));
    const ref: RunRef = { facts, ...(parts ? { parts } : {}), rows: measure === 'teamgear' ? (groupOf.get(r) ?? [r]).map((x) => x.id) : [r.id] };
    runs.push({ teamId: r.teamId, playerId: r.playerId, value, at: r.at, seq: r.id, ...(measure !== 'most' ? { tie } : {}), ref });
  }
  return { runs, out };
}
