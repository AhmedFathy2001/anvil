import type { GoalKind } from '@/lib/goalRules';
import { goalLabel, type GoalRow, type GoalStats } from '@/lib/goalProgress';
import { bossKillsPerHour, hoursForXp, type RateTable } from '@/lib/efficiency';
import { levelFromXp, XP_TABLE } from '@/lib/xp';

// What a character is nearest to finishing, as goals it could keep: a level, a round kill count, a log
// page. Nearest means the least play left, not the fullest bar: 95% of the way to a 99 can still be
// days. Pure (tests/closest-goals.test.ts).

export interface ClosestGoal {
  kind: GoalKind;
  metric: string;
  target: number;
  label: string;
  /** "138k XP", "12 kills", "1 slot". */
  left: string;
  /** Hours at an efficient pace; null for a log page, which is luck. */
  hours: number | null;
}

export interface ClosestStats extends Omit<GoalStats, 'pages'> {
  /** `rarest`: the longest odds among the slots still missing (1 in N), null where a slot's odds aren't known. */
  pages: { name: string; obtained: number; total: number; rarest?: number | null }[] | null;
}

const LEVELS = [50, 60, 70, 80, 90, 99];
const KILLS = [50, 100, 250, 500, 1_000, 2_000, 3_000, 5_000, 10_000];
/** A kill count is in sight once this share of it is done. */
const KILLS_FROM = 0.6;
/** A page is in sight with this many slots left, none of them rarer than this. */
const PAGE_SLOTS = 3;
const PAGE_ODDS = 1_000;

const short = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}m` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(Math.ceil(n)));
const sameMetric = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The nearest of each kind first (a level, a kill count, a page), so three rows are three different
 * things to do; the next nearest fill in where a kind has nothing. Anything already a goal is left out.
 */
export function closestGoals(stats: ClosestStats, goals: readonly Pick<GoalRow, 'kind' | 'metric'>[], table: RateTable = 'main', limit = 3): ClosestGoal[] {
  const taken = (kind: GoalKind, metric: string) => goals.some((g) => g.kind === kind && sameMetric(g.metric, metric));
  const make = (kind: GoalKind, metric: string, target: number, left: string, hours: number | null): ClosestGoal => ({
    kind,
    metric,
    target,
    label: goalLabel({ id: 0, kind, metric, target }),
    left,
    hours,
  });

  const levels: ClosestGoal[] = [];
  for (const s of stats.skills) {
    if (s.key === 'overall' || s.xp <= 0 || taken('skill', s.key)) continue;
    const level = levelFromXp(s.xp);
    const next = LEVELS.find((l) => l > level);
    if (!next) continue;
    const hours = hoursForXp(s.key, s.xp, XP_TABLE[next] - s.xp, table);
    // No rate for it (Hitpoints comes with other training): nothing to rank it by.
    if (hours > 0) levels.push(make('skill', s.key, next, `${short(XP_TABLE[next] - s.xp)} XP`, hours));
  }

  const kills: ClosestGoal[] = [];
  for (const b of stats.bosses) {
    const next = KILLS.find((k) => k > b.kc);
    const rate = bossKillsPerHour(b.key, table);
    if (!next || !rate || b.kc < next * KILLS_FROM || taken('boss', b.key)) continue;
    const left = next - b.kc;
    kills.push(make('boss', b.key, next, `${left.toLocaleString('en-US')} ${left === 1 ? 'kill' : 'kills'}`, left / rate));
  }

  const pages: (ClosestGoal & { slots: number; rarest: number })[] = [];
  for (const p of stats.pages ?? []) {
    const slots = p.total - p.obtained;
    if (p.obtained <= 0 || slots <= 0 || slots > PAGE_SLOTS || p.rarest == null || p.rarest > PAGE_ODDS || taken('clog', p.name)) continue;
    pages.push({ ...make('clog', p.name, 0, `${slots} ${slots === 1 ? 'slot' : 'slots'}`, null), slots, rarest: p.rarest });
  }

  const byHours = (a: ClosestGoal, b: ClosestGoal) => (a.hours ?? 0) - (b.hours ?? 0);
  levels.sort(byHours);
  kills.sort(byHours);
  pages.sort((a, b) => a.slots - b.slots || a.rarest - b.rarest);
  const kinds: ClosestGoal[][] = [levels, kills, pages.map(({ slots: _s, rarest: _r, ...g }) => g)];
  const out: ClosestGoal[] = [];
  for (let i = 0; out.length < limit && kinds.some((k) => k.length > i); i++) {
    for (const k of kinds) if (k[i] && out.length < limit) out.push(k[i]);
  }
  return out;
}
