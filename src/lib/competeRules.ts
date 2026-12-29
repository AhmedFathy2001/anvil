/**
 * Competitive tiles: the best result holds the tile, and anyone can take it by beating it.
 *
 * A tile's `compete` measure says what "best" is: the most kills or clears, the fastest clear, the
 * cheapest gear, or the fewest supplies used (bites and sips, or bites alone). Nothing completes during the event; when it ends the leader gets the tile (a tiles
 * board), its points (a points board) or its place (a challenge). Pure, so the board, the plugin
 * panel, the settle step and the tests all rank the same way.
 */
import { clockWords, isRunId, parseConditions, type PartyBar, type TileConditions } from '@/lib/tileConditions';
import { type ScoreRule, scoreWords } from '@/lib/competeScore';

export const COMPETE_MEASURES = ['most', 'fastest', 'cheapest', 'teamgear', 'score', 'supplies', 'food', 'longest'] as const;
export type CompeteMeasure = (typeof COMPETE_MEASURES)[number];

export function isCompeteMeasure(v: unknown): v is CompeteMeasure {
  return typeof v === 'string' && (COMPETE_MEASURES as readonly string[]).includes(v);
}

/** The tile kinds each measure works on: kills count, timed and raid clears have a time and a fight. */
const KINDS: Record<CompeteMeasure, string[]> = {
  // 'drop' (a drop pool or an item set), 'gain' (items gained), 'stat' (XP or KC off the hiscores)
  // and 'valuetotal' (loot value, summed) rank on 'most' alone (lib/competeMore): they have no fight
  // to time or price.
  most: ['kill', 'timed', 'raid', 'drop', 'gain', 'stat', 'valuetotal'],
  fastest: ['timed', 'raid'],
  cheapest: ['timed', 'raid', 'kill'],
  // Everyone's gear in one raid added up: only a raid's clear says who was in it.
  teamgear: ['raid'],
  score: ['timed', 'raid'],
  supplies: ['kill', 'timed', 'raid'],
  food: ['kill', 'timed', 'raid'],
  // How long a boss fight lasted (first hit to the kill or the death): a kill tile's boss.
  longest: ['kill'],
};

/** The supply measures: fewest bites and sips ('supplies'), or fewest bites ('food'), in one fight. */
export function isSupplyMeasure(m: unknown): m is 'supplies' | 'food' {
  return m === 'supplies' || m === 'food';
}

export const COMPETE_LABEL: Record<CompeteMeasure, string> = {
  most: 'Most',
  fastest: 'Fastest',
  cheapest: 'Cheapest gear',
  teamgear: 'Cheapest team gear',
  score: 'Best score',
  supplies: 'Fewest supplies',
  food: 'Least food',
  longest: 'Longest survived',
};

/** Why a tile can't compete on this measure, or null. */
export function competeError(tileType: string | null | undefined, measure: CompeteMeasure): string | null {
  if (KINDS[measure].includes(tileType ?? '')) return null;
  if (measure === 'fastest' || measure === 'score') return 'This needs a timed or raid tile: those have a clear time.';
  if (measure === 'teamgear') return 'This needs a raid tile: everyone’s gear in the raid is added up.';
  if (measure === 'longest') return 'This needs a kill tile on a boss: the fight is timed from your first hit.';
  if (tileType === 'drop' || tileType === 'gain' || tileType === 'stat' || tileType === 'valuetotal') return 'Items, loot value, XP and hiscores kill counts can only be won by Most.';
  if (tileType === 'value') return 'Loot value can be a contest when it adds up hauls (a total), not one haul.';
  return 'A competitive tile has to be a kill, timed, raid, item, loot value (total), XP or kill count tile.';
}

/**
 * Why a gear contest can't run on these raids, or null. "Cheapest gear" ranks each player's own gear,
 * so in a group a carried player in nothing would win: on raids it is for solo clears. "Cheapest team
 * gear" is the group's, and needs each member's own report, so one raid can't be folded into one credit.
 * `timed` is a timed tile's raid party (its activity is a raid): null = any size.
 */
export function competePartyError(measure: string | null | undefined, conditions: TileConditions | null | undefined, timed?: { raid: boolean; party: number | null }): string | null {
  const raids = (conditions?.raids ?? []).filter((p) => !isRunId(p.raid));
  const solo = (p: { party?: PartyBar | null }) => p.party?.n === 1 && p.party.op !== 'gte';
  if (measure === 'cheapest') {
    if (raids.some((p) => !solo(p)) || (timed?.raid && timed.party !== 1)) return 'Cheapest gear on a raid is for solo clears: set the party to exactly 1, or pick Cheapest team gear for a group.';
  }
  if (measure === 'teamgear') {
    if (!raids.length || raids.some(solo) || raids.length !== (conditions?.raids ?? []).length) return 'Cheapest team gear is for group raids: pick Cheapest gear for a solo one.';
    if (conditions?.shared === 'together') return 'Cheapest team gear needs every member’s own report: let each teammate count the raid.';
  }
  return null;
}

/** "Cheapest trio CoX" asks for the team's gear: a gear contest on a raid with a group party is that one. */
export function gearContestFor(measure: CompeteMeasure | null, c: TileConditions | null | undefined): CompeteMeasure | null {
  const group = (c?.raids ?? []).some((p) => !isRunId(p.raid) && p.party != null && p.party.n > 1);
  return measure === 'cheapest' && group ? 'teamgear' : measure;
}

/**
 * A raid tile's raids fitted to its gear contest, for the editor: Cheapest gear sets each raid to solo,
 * Cheapest team gear to a group (a size already chosen stays) counted by every teammate.
 */
export function fitGearContest(measure: string | null | undefined, c: TileConditions): TileConditions {
  if (measure !== 'cheapest' && measure !== 'teamgear') return c;
  const team = measure === 'teamgear';
  const raids = c.raids?.map((p) => {
    if (isRunId(p.raid)) return p;
    const isSolo = p.party?.n === 1 && p.party.op !== 'gte';
    if (team) return p.party && !isSolo && p.party.n > 1 ? p : { ...p, party: { op: 'gte' as const, n: 2 } };
    return isSolo ? p : { ...p, party: { op: 'eq' as const, n: 1 } };
  });
  const out = { ...c, ...(raids ? { raids } : {}) };
  if (team && out.shared === 'together') delete out.shared;
  return out;
}

/** Lower is better for time and gear; higher for counts and for how long a fight was survived. */
export function lowerWins(m: CompeteMeasure): boolean {
  return m !== 'most' && m !== 'longest';
}

/** A result in words: "37 kills", "22:41", "1.2m gear", or a custom score ("24:22"). */
export function resultWords(m: CompeteMeasure, value: number, fmtGp: (n: number) => string, rule?: ScoreRule | null, unit?: { one: string; many: string } | null): string {
  if (m === 'score') return scoreWords(rule ?? {}, value);
  if (m === 'fastest' || m === 'longest') return clockWords(value);
  if (m === 'cheapest') return `${fmtGp(value)} gear`;
  if (m === 'teamgear') return `${fmtGp(value)} team gear`;
  if (m === 'supplies') return `${value.toLocaleString('en-US')} ${value === 1 ? 'supply' : 'supplies'}`;
  if (m === 'food') return `${value.toLocaleString('en-US')} food`;
  if (unit?.one === 'gp') return `${fmtGp(value)} gp`.replace(/ gp gp$/, ' gp');
  return `${value.toLocaleString('en-US')} ${value === 1 ? unit?.one ?? 'kill' : unit?.many ?? 'kills'}`;
}

/** One credited run (a submission) on a competitive tile. */
export interface CompeteRun {
  teamId: number;
  playerId: number | null;
  /** 'most': the amount; 'fastest' / 'longest': seconds; 'cheapest' and 'teamgear': gp. Null = not a result for this measure. */
  value: number | null;
  /** When it was credited, ms. */
  at: number;
  /** Order of filing (the submission id): breaks a tie inside the same second. */
  seq?: number;
  /** Tie-breaks before "first": lower wins, compared in order (a score's cheaper gear, fewer deaths). */
  tie?: number[];
  /** Carried onto the standing it sets (the run's breakdown, for the leaderboard). */
  ref?: unknown;
}

/** A team's standing on one tile: its best result, who set it, and when it was reached. */
export interface CompeteStanding {
  teamId: number;
  value: number;
  playerId: number | null;
  at: number;
  seq?: number;
  tie?: number[];
  ref?: unknown;
}

/**
 * Each team's result, best first. 'most' adds a team's runs up (each player's own, when the tile is
 * Solo: the best player's total stands for the team); the others take a team's single best run.
 * Ties go to whoever got there first.
 */
export function rankCompete(m: CompeteMeasure, runs: CompeteRun[], solo = false): CompeteStanding[] {
  const sorted = [...runs].filter((r) => r.value != null && Number.isFinite(r.value)).sort((a, b) => a.at - b.at || (a.seq ?? 0) - (b.seq ?? 0));
  const ties = (a: CompeteStanding, b: CompeteStanding) => {
    for (let i = 0; i < Math.max(a.tie?.length ?? 0, b.tie?.length ?? 0); i++) {
      const d = (a.tie?.[i] ?? 0) - (b.tie?.[i] ?? 0);
      if (d) return d;
    }
    return 0;
  };
  const first = (a: CompeteStanding, b: CompeteStanding) => ties(a, b) || a.at - b.at || (a.seq ?? 0) - (b.seq ?? 0);
  const best = new Map<number, CompeteStanding>();
  if (m === 'most') {
    // Running totals per team (or per player, Solo), in time order: `at` is when the total was reached.
    const totals = new Map<string, CompeteStanding>();
    for (const r of sorted) {
      const key = solo ? `${r.teamId}:${r.playerId ?? 0}` : String(r.teamId);
      const had = totals.get(key);
      totals.set(key, { teamId: r.teamId, value: (had?.value ?? 0) + (r.value as number), playerId: r.playerId, at: r.at, seq: r.seq });
    }
    for (const s of totals.values()) {
      const had = best.get(s.teamId);
      if (!had || s.value > had.value || (s.value === had.value && first(s, had) < 0)) best.set(s.teamId, s);
    }
  } else {
    const low = lowerWins(m);
    for (const r of sorted) {
      const had = best.get(r.teamId);
      // Sorted by time, so a tie keeps the earlier run.
      const run = { teamId: r.teamId, value: r.value as number, playerId: r.playerId, at: r.at, seq: r.seq, tie: r.tie, ref: r.ref };
      if (!had || (low ? run.value < had.value : run.value > had.value) || (run.value === had.value && ties(run, had) < 0)) best.set(r.teamId, run);
    }
  }
  const low = lowerWins(m);
  return [...best.values()].filter((s) => m !== 'most' || s.value > 0).sort((a, b) => (a.value === b.value ? first(a, b) : low ? a.value - b.value : b.value - a.value));
}

/**
 * A run's supply count from its facts (lib/competeScore RunFacts): every bite and sip ('supplies'),
 * or bites alone ('food'). Null when the fight's eating and drinking weren't seen.
 */
export function supplyValue(m: 'supplies' | 'food', facts: { heal?: number | null; pots?: number | null; food?: number | null } | null | undefined): number | null {
  if (!facts) return null;
  if (m === 'food') return facts.food ?? null;
  return facts.heal != null && facts.pots != null ? facts.heal + facts.pots : null;
}

/** The value a submission row carries for this measure (a supply measure reads the run's facts). */
export function runValue(m: CompeteMeasure, row: { amount: number; durationSeconds: number | null; gearValue: number | null; facts?: { heal?: number | null; pots?: number | null; food?: number | null } | null }): number | null {
  if (m === 'most') return row.amount;
  // The team's total comes from every member's report together (lib/competeRuns), never one row.
  if (m === 'teamgear') return null;
  if (isSupplyMeasure(m)) return supplyValue(m, row.facts);
  if (m === 'fastest' || m === 'longest') return row.durationSeconds && row.durationSeconds > 0 ? row.durationSeconds : null;
  return row.gearValue != null && row.gearValue >= 0 ? row.gearValue : null;
}

/** What a challenge event's tile pays by place when it sets nothing itself. */
export const CHALLENGE_PLACES = [5, 3, 1];

/**
 * Points per place, best first (a points board's competitive tile): whole numbers 0 to 1000, at most 10.
 * The column holds either the bare list or, once the tile also pays coin prizes (lib/challengePrizes),
 * an object whose `points` is that list.
 */
export function parsePlaces(raw: unknown): number[] | null {
  let v = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      v = raw.split(/[\s,]+/).filter(Boolean).map(Number);
    }
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) v = (v as { points?: unknown }).points;
  if (!Array.isArray(v)) return null;
  const out = v.slice(0, 10).map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 1000);
  while (out.length && out[out.length - 1] === 0) out.pop();
  return out.length ? out : null;
}

/**
 * Whether the hiscores sweep may credit this tile. Never a tile with play conditions (a streak, gear,
 * a start count, ToA rules, raids) or a competitive measure: the hiscores only show a total, so those
 * count from judged plugin facts or a screenshot. The save routes refuse the mix; this holds anyway.
 */
export function hiscoresMayCredit(t: { conditions?: string | null; compete?: string | null }): boolean {
  return !parseConditions(t.conditions ?? null) && !isCompeteMeasure(t.compete);
}

/**
 * A time window a tile's results count in (territory war's rotating regions, lib/gameModes/territory):
 * runs logged in [fromMs, toMs) only, and a hiscores stat tile's gains less what each player had
 * gained when the window opened (`gainAtStart`, by participant id).
 */
export interface CompeteWindow {
  fromMs: number;
  toMs: number | null;
  gainAtStart?: Record<string, number> | null;
}

/** Was a run logged at `atMs` inside the window? No window: always. */
export function inCompeteWindow(atMs: number, w: CompeteWindow | null | undefined): boolean {
  return !w || (atMs >= w.fromMs && (w.toMs == null || atMs < w.toMs));
}

/** A player's stat gain counted from the window's opening. No window (or no capture): unchanged. */
export function gainInWindow(gained: number, playerId: number, w: CompeteWindow | null | undefined): number {
  return w?.gainAtStart ? Math.max(0, gained - (w.gainAtStart[String(playerId)] ?? 0)) : gained;
}
