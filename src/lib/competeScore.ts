/**
 * A competitive tile's custom score (tiles.compete = 'score', rules in tiles.scoring): the clear time
 * plus a time cost for each factor the host weighs, so "a 500m setup at 20:00 is like a 10m setup at
 * 25:00" is one number (100m of gear = 1:00). Lower wins. Pure, so the editor's preview, the
 * leaderboard, the settle step and the tests all score the same way.
 */
import { clockWords, isRunId, type RaidId } from '@/lib/tileConditions';

/** What one run brings to the score, as the site judged it. Absent = not known for this run. */
export interface RunFacts {
  /** Clear time in seconds. */
  sec?: number | null;
  /** The player's own gear value, gp. */
  gp?: number | null;
  /** The team's gear for this run, gp: every member in it reported (else null). */
  teamGp?: number | null;
  /** Bites and healing sips (brews, nectar…), and other doses drunk. */
  heal?: number | null;
  pots?: number | null;
  /** Bites alone (food eaten), for a 'food' competitive tile. */
  food?: number | null;
  /** Party deaths in a raid. */
  deaths?: number | null;
  /** ToA raid level. */
  lvl?: number | null;
  /** Players in the run, and CoX: the size it was scaled to. */
  party?: number | null;
  scale?: number | null;
  /** The game's challenge time for this run (CoX CM / ToB HM), seconds. */
  target?: number | null;
}

/**
 * The host's weights. Each rate is SECONDS of score: per 1m gp of gear (own / team), per bite or sip,
 * per dose, per death, per 10 raid levels above `levelFrom` (a bonus), per extra scaled player (a bonus),
 * per player under `sizeFrom` (a bonus), per second under the challenge time (a bonus, a fraction).
 * Absent or 0 = not weighed. `time: false` scores without the clear time (a pure gear contest).
 */
export interface ScoreRule {
  time?: boolean;
  gear?: number;
  team?: number;
  heal?: number;
  pots?: number;
  deaths?: number;
  level?: number;
  levelFrom?: number;
  scale?: number;
  size?: number;
  sizeFrom?: number;
  under?: number;
  /** Tie-breaks after the score, in order. */
  ties?: Tie[];
}

export const TIES = ['gear', 'deaths', 'first'] as const;
export type Tie = (typeof TIES)[number];
export const TIE_LABEL: Record<Tie, string> = { gear: 'Cheaper gear', deaths: 'Fewer deaths', first: 'Finished first' };

/** Score presets (the plain Fastest and Cheapest gear are measures of their own, lib/competeRules). */
export const PRESETS: Record<string, { label: string; note: string; rule: ScoreRule }> = {
  budget: { label: 'Speed on a budget', note: '100m of gear costs a minute: a 500m setup at 20:00 and a 10m one at 25:00 come out nearly level.', rule: { gear: 0.6, ties: ['gear', 'first'] } },
  iron: { label: 'Iron-style', note: 'Supplies hurt: every bite, sip and dose adds time, gear a little.', rule: { gear: 0.3, heal: 10, pots: 5, deaths: 120, ties: ['gear', 'first'] } },
};

/** The factors that make sense for a tile's content: the editor lists only these. */
export function factorsFor(content: { raid?: RaidId | null; group?: boolean; challenge?: boolean }): (keyof ScoreRule)[] {
  const out: (keyof ScoreRule)[] = ['gear', 'heal', 'pots'];
  // A run (lib/runKinds) is solo: no team gear or size.
  const team = !isRunId(content.raid) && (!!content.raid || content.group);
  if (team) out.splice(1, 0, 'team');
  // A run is judged at its depth, which it only reaches alive: deaths say nothing.
  if (content.raid && !isRunId(content.raid)) out.push('deaths');
  if (content.raid === 'toa') out.push('level');
  if (content.raid === 'cox') out.push('scale');
  if (team) out.push('size');
  if (content.challenge) out.push('under');
  return out;
}

/** A run's facts as stored or posted: known numeric fields only, in range. */
export function parseRunFacts(raw: unknown): RunFacts | null {
  let v = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const out: RunFacts = {};
  const caps: Record<keyof RunFacts, number> = { sec: 86_400, gp: 1e12, teamGp: 1e13, heal: 10_000, pots: 10_000, food: 10_000, deaths: 255, lvl: 1_000, party: 255, scale: 255, target: 86_400 };
  for (const k of Object.keys(caps) as (keyof RunFacts)[]) {
    const n = r[k];
    if (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= caps[k]) out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}

const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);

/** Only known fields, in range; null when nothing is weighed and time is on (plain "fastest"). */
export function normalizeScoreRule(raw: unknown): ScoreRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const out: ScoreRule = {};
  if (r.time === false) out.time = false;
  for (const k of ['gear', 'team', 'heal', 'pots', 'deaths', 'level', 'scale', 'size', 'under'] as const) {
    const v = num(r[k], 3600);
    if (v) out[k] = v;
  }
  const lf = num(r.levelFrom, 600);
  if (lf != null) out.levelFrom = Math.floor(lf);
  const sf = num(r.sizeFrom, 100);
  if (sf != null) out.sizeFrom = Math.floor(sf);
  if (Array.isArray(r.ties)) {
    const ties = [...new Set(r.ties.filter((t): t is Tie => (TIES as readonly string[]).includes(t as string)))];
    if (ties.length) out.ties = ties;
  }
  if (out.time === false && !out.gear && !out.team) return null;
  return Object.keys(out).length ? out : null;
}

export interface ScorePart {
  label: string;
  /** Seconds added (negative: taken off). */
  sec: number;
}

/** A run's score and how it was reached; null when a weighed fact is missing (the run can't be ranked). */
export function scoreRun(rule: ScoreRule, f: RunFacts): { total: number; parts: ScorePart[]; missing?: string } | null {
  const parts: ScorePart[] = [];
  const need = (v: number | null | undefined, what: string): number | string => (v == null ? what : v);
  const add = (label: string, sec: number) => {
    if (sec) parts.push({ label, sec });
  };
  if (rule.time !== false) {
    const s = need(f.sec, 'the clear time');
    if (typeof s === 'string') return { total: 0, parts, missing: s };
    add('clear', s);
  }
  const m = (gp: number) => gp / 1_000_000;
  if (rule.gear) {
    const g = need(f.gp, 'your gear');
    if (typeof g === 'string') return { total: 0, parts, missing: g };
    add(`gear (${fmtM(g)})`, m(g) * rule.gear);
  }
  if (rule.team) {
    const g = need(f.teamGp, "the team's gear");
    if (typeof g === 'string') return { total: 0, parts, missing: g };
    add(`team gear (${fmtM(g)})`, m(g) * rule.team);
  }
  if (rule.heal) add(`healing (${f.heal ?? 0})`, (f.heal ?? 0) * rule.heal);
  if (rule.pots) add(`potions (${f.pots ?? 0})`, (f.pots ?? 0) * rule.pots);
  if (rule.deaths) add(`deaths (${f.deaths ?? 0})`, (f.deaths ?? 0) * rule.deaths);
  if (rule.level && f.lvl != null) add(`raid level ${f.lvl}`, -Math.max(0, f.lvl - (rule.levelFrom ?? 0)) / 10 * rule.level);
  if (rule.scale && f.scale != null && f.party != null) add(`scaled ${f.party}+${Math.max(0, f.scale - f.party)}`, -Math.max(0, f.scale - f.party) * rule.scale);
  if (rule.size && f.party != null && rule.sizeFrom) add(`${f.party} ${f.party === 1 ? 'player' : 'players'}`, -Math.max(0, rule.sizeFrom - f.party) * rule.size);
  if (rule.under && f.sec != null && f.target != null) add('under the challenge time', -Math.max(0, f.target - f.sec) * rule.under);
  return { total: parts.reduce((a, p) => a + p.sec, 0), parts };
}

function fmtM(gp: number): string {
  const m = gp / 1_000_000;
  return m >= 1000 ? `${(m / 1000).toFixed(1)}b` : m >= 10 ? `${Math.round(m)}m` : `${m.toFixed(1)}m`;
}

/** A score in words: a clock when the time counts ("26:41"), else points ("12.3"). Negative clamps to 0:00. */
export function scoreWords(rule: ScoreRule, total: number): string {
  if (rule.time === false) return `${Math.round(total * 10) / 10} pts`;
  return clockWords(Math.max(0, Math.round(total)));
}

/** "26:41 = 25:00 clear + 1:20 gear (80m) + 0:20 healing (2)". */
export function scoreSentence(rule: ScoreRule, total: number, parts: ScorePart[]): string {
  const bits = parts.map((p, i) => `${i === 0 ? '' : p.sec < 0 ? '− ' : '+ '}${clockWords(Math.abs(Math.round(p.sec)))} ${p.label}`);
  return `${scoreWords(rule, total)} = ${bits.join(' ')}`;
}

/** The rule in a line for the tile ("Speed on a budget: 1:00 per 100m of gear"). */
export function scoreRuleSentence(rule: ScoreRule): string {
  const bits: string[] = [];
  const per100m = (rate: number) => clockWords(Math.round(rate * 100));
  if (rule.gear) bits.push(`${per100m(rule.gear)} per 100m of gear`);
  if (rule.team) bits.push(`${per100m(rule.team)} per 100m of team gear`);
  if (rule.heal) bits.push(`${rule.heal}s per bite or healing sip`);
  if (rule.pots) bits.push(`${rule.pots}s per potion dose`);
  if (rule.deaths) bits.push(`${clockWords(rule.deaths)} per death`);
  if (rule.level) bits.push(`−${rule.level}s per 10 levels above ${rule.levelFrom ?? 0}`);
  if (rule.scale) bits.push(`−${rule.scale}s per extra scaled player`);
  if (rule.size) bits.push(`−${rule.size}s per player under ${rule.sizeFrom ?? 0}`);
  if (rule.under) bits.push(`−${rule.under}s per second under the challenge time`);
  const lead = rule.time === false ? 'Score' : 'Clear time';
  return bits.length ? `${lead} + ${bits.join(', ')}` : lead;
}
