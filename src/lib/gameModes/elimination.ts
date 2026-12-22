// Elimination (rules.elimination): the pure half. A points board whose tiles are a POOL, played in
// rounds. Each round opens a few tiles (the reveal engine flips them at their `revealAt`), and at
// the round's end those tiles close, the surviving teams are ranked on what they did in that round
// alone, and the bottom few go out. The last round is the final; its winner wins.
//
// Everything that decides an outcome lives here, with no db, so the tick (lib/gameModes/eliminationDb),
// the board, the settings panel and the tests all read the same maths:
//
//   cutPlan          teams out after each round, from the team count
//   assignRounds     which pool tile opens in which round (hardest first)
//   roundWindow      when each round starts and ends, with staff holds added in
//   rankRound        a round's standings, with the tie-breaks
//   distributeLowest knocked-out players spread over the lowest surviving teams
//   endOrder         the final placings
//
// THE SCHEDULE is written once, when the event starts, as a game mode log row (kind 'round',
// subject `schedule:<json>`): the start, the round length and the cut plan as they stood then. A
// round's number is never stored per tile; it is read back from the tile's `revealAt`, which the
// schedule set to that round's start. A hold ("hold the cut 15 minutes") is another log row
// (`hold:<round>:<minutes>`) that pushes that round's end, and with it every later round.

import type { EliminationRules } from '@/lib/gameModes/rules';

/** One line for players: the gold bar and Discord. */
export const ELIMINATION_HOW_TO_PLAY = "Do this round's tiles and stay above the red line.";

/** At most this many rounds, the final included. */
export const ELIMINATION_MAX_ROUNDS = 8;
/** The hold button's length, in minutes. */
export const ELIMINATION_HOLD_MINUTES = 15;
/** A round can be held at most this long in total. */
export const ELIMINATION_MAX_HOLD_MINUTES = 120;

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

// ---------------------------------------------------------------------------------------------
// The cut plan
// ---------------------------------------------------------------------------------------------

/**
 * Teams out after each round, worked out from the team count. The final (the last round) is never
 * in the list: rounds = cuts.length + 1.
 *
 * The rule: each round, about a quarter of the teams still in go out (rounded up), never leaving
 * fewer than two for the final. 12 teams → [3, 3, 2, 1, 1]: 12, 9, 6, 4, 3, then a final of 2. Big
 * fields would need more than {@link ELIMINATION_MAX_ROUNDS} rounds at a quarter, so the share
 * grows in steps of 5% until the plan fits (40 teams: 30% a round, 8 rounds).
 *
 * Two teams (or fewer) get no cuts: the whole event is the final.
 */
export function cutPlan(teamCount: number): number[] {
  const n = Math.max(0, Math.floor(teamCount));
  if (n <= 2) return [];
  for (let share = 0.25; share < 1; share += 0.05) {
    const cuts: number[] = [];
    let left = n;
    while (left > 2) {
      const out = Math.min(Math.ceil(left * share - 1e-9), left - 2);
      cuts.push(out);
      left -= out;
    }
    if (cuts.length <= ELIMINATION_MAX_ROUNDS - 1) return cuts;
  }
  return [n - 2];
}

/**
 * The cut plan an event plays: the host's own (rules.cuts) when set, made safe (no round cuts below
 * a final of two, at most {@link ELIMINATION_MAX_ROUNDS} rounds), else {@link cutPlan}. A host's
 * zero is kept: a round where nobody goes out is a fair thing to want.
 */
export function effectiveCuts(teamCount: number, rules: Pick<EliminationRules, 'cuts'>): number[] {
  if (!rules.cuts.length) return cutPlan(teamCount);
  let left = Math.max(0, Math.floor(teamCount));
  return rules.cuts.slice(0, ELIMINATION_MAX_ROUNDS - 1).map((c) => {
    const out = Math.max(0, Math.min(Math.floor(c), left - 2));
    left -= out;
    return out;
  });
}

/** Teams still in at the start of each round: [12, 9, 6, 4, 3, 2] for 12 teams. */
export function teamsPerRound(teamCount: number, cuts: number[]): number[] {
  const out = [Math.max(0, teamCount)];
  for (const c of cuts) out.push(Math.max(0, out[out.length - 1] - c));
  return out;
}

/** "12 teams: 12, 9, 6, 4, 3, then a final of 2". */
export function planSentence(teamCount: number, cuts: number[], noun = 'teams'): string {
  if (teamCount < 2) return `Needs at least 2 ${noun}.`;
  const per = teamsPerRound(teamCount, cuts);
  const final = per[per.length - 1];
  if (per.length === 1) return `${teamCount} ${noun}: one round, the final.`;
  return `${teamCount} ${noun}: ${per.slice(0, -1).join(', ')}, then a final of ${final}`;
}

/** How long the rounds take, start to final whistle, at the rules' round length. */
export function eliminationLengthHours(teamCount: number, rules: Pick<EliminationRules, 'cuts' | 'roundHours'>): number {
  return (effectiveCuts(teamCount, rules).length + 1) * rules.roundHours;
}

// ---------------------------------------------------------------------------------------------
// The schedule
// ---------------------------------------------------------------------------------------------

export interface EliminationHold {
  round: number;
  minutes: number;
}

/** What the tick fixed at the start, plus the holds since. */
export interface EliminationSchedule {
  startMs: number;
  roundMs: number;
  cuts: number[];
  /** Teams at the start. */
  teams: number;
  holds: EliminationHold[];
}

export function roundCount(s: Pick<EliminationSchedule, 'cuts'>): number {
  return s.cuts.length + 1;
}

/**
 * The round length the schedule uses. The rules' round length, unless the event's end comes before
 * the last round would: then every round shrinks evenly (to the minute) so the final still ends by
 * the end date. A board never ends with its final half-played.
 */
export function squeezeRoundMs(startMs: number, endMs: number | null, rounds: number, roundHours: number): number {
  const want = Math.max(1, roundHours) * HOUR_MS;
  if (endMs == null || !Number.isFinite(endMs) || rounds < 1) return want;
  const fit = Math.floor((endMs - startMs) / rounds / MINUTE_MS) * MINUTE_MS;
  if (fit <= 0) return want;
  return Math.min(want, Math.max(MINUTE_MS * 10, fit));
}

function holdMs(s: Pick<EliminationSchedule, 'holds'>, upToRound: number): number {
  let m = 0;
  for (const h of s.holds) if (h.round <= upToRound) m += h.minutes;
  return m * MINUTE_MS;
}

/** When round r (1-based) starts and ends. A hold on round r pushes its end and every later round. */
export function roundWindow(s: EliminationSchedule, r: number): { startMs: number; endMs: number } {
  return {
    startMs: s.startMs + (r - 1) * s.roundMs + holdMs(s, r - 1),
    endMs: s.startMs + r * s.roundMs + holdMs(s, r),
  };
}

/**
 * The round being played at `nowMs`: 0 before the start, 1..R while it runs, R + 1 once the final
 * has ended.
 */
export function currentRound(s: EliminationSchedule, nowMs: number): number {
  if (nowMs < s.startMs) return 0;
  const R = roundCount(s);
  for (let r = 1; r <= R; r++) if (nowMs < roundWindow(s, r).endMs) return r;
  return R + 1;
}

/**
 * Which round a tile belongs to, from its `revealAt` (the schedule set it to the round's start).
 * Null when it isn't on the schedule (a spare pool tile, or a time outside every round).
 */
export function roundOfRevealAt(s: EliminationSchedule, revealAtMs: number | null): number | null {
  if (revealAtMs == null || !Number.isFinite(revealAtMs)) return null;
  const R = roundCount(s);
  // Half a minute of slack either side: a time written to the second still lands in its round.
  const t = revealAtMs + 30_000;
  for (let r = 1; r <= R; r++) {
    const w = roundWindow(s, r);
    if (t >= w.startMs && t < w.endMs) return r;
  }
  return null;
}

/** May staff hold round r's cut now? Only the round being played, and only up to the cap. */
export function canHold(s: EliminationSchedule, r: number, nowMs: number): boolean {
  if (r < 1 || r > roundCount(s)) return false;
  if (currentRound(s, nowMs) !== r) return false;
  const held = s.holds.filter((h) => h.round === r).reduce((n, h) => n + h.minutes, 0);
  return held + ELIMINATION_HOLD_MINUTES <= ELIMINATION_MAX_HOLD_MINUTES;
}

/** May staff still undo a cut made at `cutAtMs`? */
export function canUndo(cutAtMs: number, undoMinutes: number, nowMs: number): boolean {
  return undoMinutes > 0 && nowMs >= cutAtMs && nowMs - cutAtMs <= undoMinutes * MINUTE_MS;
}

/** A schedule as stored in the log subject. */
export function scheduleSubject(s: Omit<EliminationSchedule, 'holds'>): string {
  return `schedule:${JSON.stringify({ startMs: s.startMs, roundMs: s.roundMs, cuts: s.cuts, teams: s.teams })}`;
}

/** Read the schedule and holds back from the mode's 'round' log subjects. Null when not set yet. */
export function parseSchedule(subjects: (string | null)[]): EliminationSchedule | null {
  let base: Omit<EliminationSchedule, 'holds'> | null = null;
  const holds: EliminationHold[] = [];
  for (const sub of subjects) {
    if (!sub) continue;
    if (sub.startsWith('schedule:') && !base) {
      try {
        const o = JSON.parse(sub.slice('schedule:'.length)) as Record<string, unknown>;
        const cuts = Array.isArray(o.cuts) ? o.cuts.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : [];
        if (typeof o.startMs === 'number' && typeof o.roundMs === 'number' && o.roundMs > 0) {
          base = { startMs: o.startMs, roundMs: o.roundMs, cuts, teams: typeof o.teams === 'number' ? o.teams : 0 };
        }
      } catch {
        /* a broken row reads as no schedule */
      }
      continue;
    }
    const h = /^hold:(\d+):(\d+)$/.exec(sub);
    if (h) holds.push({ round: Number(h[1]), minutes: Number(h[2]) });
  }
  return base ? { ...base, holds } : null;
}

/** What a round end left behind: the round's standings (best first, the teams cut included). */
export interface RoundEndMarker {
  round: number;
  /** 'join-lowest' | 'draft' | 'sit-out' for a cut round; 'final' for the last. */
  mode: string;
  order: number[];
}

export function roundEndSubject(m: RoundEndMarker): string {
  return `end:${m.round}:${m.mode}:${JSON.stringify(m.order)}`;
}

export function parseRoundEnds(subjects: (string | null)[]): Map<number, RoundEndMarker> {
  const out = new Map<number, RoundEndMarker>();
  for (const sub of subjects) {
    const m = sub ? /^end:(\d+):([a-z-]+):(.*)$/.exec(sub) : null;
    if (!m) continue;
    let order: number[] = [];
    try {
      const v = JSON.parse(m[3]);
      if (Array.isArray(v)) order = v.filter((n): n is number => typeof n === 'number');
    } catch {
      /* keep empty */
    }
    if (!out.has(Number(m[1]))) out.set(Number(m[1]), { round: Number(m[1]), mode: m[2], order });
  }
  return out;
}

/** Rounds whose draft window has been closed (resolved or undone). */
export function parseDraftEnds(subjects: (string | null)[]): Set<number> {
  const out = new Set<number>();
  for (const sub of subjects) {
    const m = sub ? /^draft-end:(\d+)$/.exec(sub) : null;
    if (m) out.add(Number(m[1]));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Which tile in which round
// ---------------------------------------------------------------------------------------------

export interface PoolTile {
  id: number;
  points: number;
  position: number;
}

/** How many tiles each round opens: tilesPerRound each, or what the pool has spread evenly (early rounds first). */
export function tilesPerRoundCounts(poolSize: number, rounds: number, perRound: number): number[] {
  if (rounds < 1) return [];
  const total = Math.min(Math.max(0, poolSize), rounds * Math.max(1, perRound));
  const base = Math.floor(total / rounds);
  const extra = total % rounds;
  return Array.from({ length: rounds }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * Tile id → round. The HARDEST tiles (most points; board order breaks ties) go in the early rounds,
 * so the late rounds are short and frantic and a team can't sit on a lead in the final. A pool
 * bigger than rounds × tilesPerRound leaves its easiest tiles unused (they never open).
 */
export function assignRounds(pool: PoolTile[], rounds: number, perRound: number): Map<number, number> {
  const counts = tilesPerRoundCounts(pool.length, rounds, perRound);
  const ordered = [...pool].sort((a, b) => b.points - a.points || a.position - b.position || a.id - b.id);
  const out = new Map<number, number>();
  let i = 0;
  counts.forEach((n, idx) => {
    for (let k = 0; k < n; k++) out.set(ordered[i++].id, idx + 1);
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Round standings
// ---------------------------------------------------------------------------------------------

export interface RoundCompletion {
  teamId: number;
  tileId: number;
  atMs: number;
  /** The completion's awardedPoints when set, else the tile's points. */
  points: number;
}

export interface RoundStanding {
  teamId: number;
  /** 1 = top of the round. */
  place: number;
  points: number;
  /** When the team reached its round score (its last counted completion). Null = scored nothing. */
  reachedAtMs: number | null;
  /** All the team's points in the event so far: the first tie-break. */
  cumulative: number;
}

/**
 * Rank the surviving teams on one round: points from completions of that round's tiles inside the
 * window. Ties go to the higher event total, then to whoever reached their round score first, then
 * to the lower team id (so the answer never depends on row order).
 */
export function rankRound(
  teamIds: number[],
  completions: RoundCompletion[],
  roundTileIds: ReadonlySet<number>,
  window: { startMs: number; endMs: number },
  cumulative: ReadonlyMap<number, number>,
): RoundStanding[] {
  const teams = new Set(teamIds);
  const seen = new Set<string>();
  const pts = new Map<number, number>();
  const reached = new Map<number, number>();
  const sorted = [...completions].sort((a, b) => a.atMs - b.atMs);
  for (const c of sorted) {
    if (!teams.has(c.teamId) || !roundTileIds.has(c.tileId)) continue;
    if (c.atMs < window.startMs || c.atMs > window.endMs) continue;
    const key = `${c.teamId}:${c.tileId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pts.set(c.teamId, (pts.get(c.teamId) ?? 0) + c.points);
    reached.set(c.teamId, c.atMs);
  }
  return [...teams]
    .map((teamId) => ({ teamId, place: 0, points: pts.get(teamId) ?? 0, reachedAtMs: reached.get(teamId) ?? null, cumulative: cumulative.get(teamId) ?? 0 }))
    .sort(
      (a, b) =>
        b.points - a.points ||
        b.cumulative - a.cumulative ||
        (a.reachedAtMs ?? Infinity) - (b.reachedAtMs ?? Infinity) ||
        a.teamId - b.teamId,
    )
    .map((s, i) => ({ ...s, place: i + 1 }));
}

/** The bottom `n` of a round's standings: the teams that go out. Never the whole field. */
export function teamsToCut(standings: RoundStanding[], n: number): RoundStanding[] {
  const k = Math.max(0, Math.min(n, standings.length - 1));
  return k ? standings.slice(standings.length - k) : [];
}

/**
 * The viewer's line under the standings: "5th, 2 go out, 14 behind" (or "8 clear of the line").
 * `behind` is the points to draw level with the last team above the line.
 */
export function cutLineGap(standings: RoundStanding[], out: number, teamId: number): { place: number; danger: boolean; gap: number } | null {
  const me = standings.find((s) => s.teamId === teamId);
  if (!me) return null;
  const k = Math.max(0, Math.min(out, standings.length - 1));
  const safeCount = standings.length - k;
  const danger = k > 0 && me.place > safeCount;
  if (k === 0) return { place: me.place, danger: false, gap: 0 };
  if (danger) {
    const lastSafe = standings[safeCount - 1];
    return { place: me.place, danger, gap: Math.max(0, lastSafe.points - me.points) };
  }
  const firstOut = standings[safeCount];
  return { place: me.place, danger, gap: Math.max(0, me.points - firstOut.points) };
}

// ---------------------------------------------------------------------------------------------
// Knocked-out players
// ---------------------------------------------------------------------------------------------

/**
 * How many knocked-out players each surviving team takes, lowest team first: dealt one at a time
 * from the bottom up, so the lowest teams get the most and the field evens out. Also the draft's
 * pick slots.
 */
export function slotsLowestFirst(players: number, lowestFirst: number[]): Map<number, number> {
  const out = new Map<number, number>(lowestFirst.map((t) => [t, 0]));
  if (!lowestFirst.length) return out;
  for (let i = 0; i < players; i++) {
    const t = lowestFirst[i % lowestFirst.length];
    out.set(t, (out.get(t) ?? 0) + 1);
  }
  return out;
}

/** Player id → the surviving team they join: dealt from the lowest team up. */
export function distributeLowest(playerIds: number[], lowestFirst: number[]): Map<number, number> {
  const out = new Map<number, number>();
  if (!lowestFirst.length) return out;
  playerIds.forEach((p, i) => out.set(p, lowestFirst[i % lowestFirst.length]));
  return out;
}

/**
 * The end of a draft window: every player still unpicked goes to a team with a free slot, lowest
 * team first, each team's most-backed players first; anyone left after that is dealt from the
 * bottom up. `backed` = team → player ids in backing order.
 */
export function settleDraft(
  unpicked: number[],
  freeSlots: ReadonlyMap<number, number>,
  lowestFirst: number[],
  backed: ReadonlyMap<number, number[]>,
): Map<number, number> {
  const out = new Map<number, number>();
  const left = new Set(unpicked);
  const free = new Map(freeSlots);
  // Rounds of backed picks: each lowest-first team takes its top backed free player, one per pass.
  let progressed = true;
  while (progressed && left.size) {
    progressed = false;
    for (const t of lowestFirst) {
      if ((free.get(t) ?? 0) <= 0) continue;
      const pick = (backed.get(t) ?? []).find((p) => left.has(p));
      if (pick == null) continue;
      out.set(pick, t);
      left.delete(pick);
      free.set(t, (free.get(t) ?? 0) - 1);
      progressed = true;
    }
  }
  // Then the rest, into free slots lowest first, then dealt from the bottom up.
  const rest = unpicked.filter((p) => left.has(p));
  let i = 0;
  for (const t of lowestFirst) {
    while ((free.get(t) ?? 0) > 0 && i < rest.length) {
      out.set(rest[i++], t);
      free.set(t, (free.get(t) ?? 0) - 1);
    }
  }
  const tail = rest.slice(i);
  for (const [p, t] of distributeLowest(tail, lowestFirst)) out.set(p, t);
  return out;
}

// ---------------------------------------------------------------------------------------------
// The end
// ---------------------------------------------------------------------------------------------

export interface CutRecord {
  teamId: number;
  round: number;
  place: number;
}

/**
 * Final placings: the survivors in their final-round order, then the knocked-out teams, later
 * rounds first and, within a round, by where they finished it. A team in neither list is left out.
 */
export function endOrder(survivorsInOrder: number[], cuts: CutRecord[]): number[] {
  const out: number[] = [];
  const seen = new Set<number>();
  const add = (t: number) => {
    if (seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };
  for (const t of survivorsInOrder) add(t);
  const sorted = [...cuts].sort((a, b) => b.round - a.round || a.place - b.place || a.teamId - b.teamId);
  for (const c of sorted) add(c.teamId);
  return out;
}

/** A round length for people: "8 hours", "1 hour", "7h 30m". */
export function roundLengthLabel(ms: number): string {
  const mins = Math.round(ms / MINUTE_MS);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (m === 0) return `${h} hour${h === 1 ? '' : 's'}`;
  if (h === 0) return `${m} minutes`;
  return `${h}h ${m}m`;
}

/** "1 goes out" / "3 go out" / "nobody goes out". */
export function outWords(n: number): string {
  if (n <= 0) return 'nobody goes out';
  return `${n} ${n === 1 ? 'goes' : 'go'} out`;
}

/** "1st", "2nd", "3rd", "11th". */
export function ordinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;
}

/** "A", "A and B", "A, B and C". */
export function joinNames(names: string[]): string {
  if (names.length > 8) return `${names.slice(0, 5).join(', ')} and ${names.length - 5} others`;
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// ---------------------------------------------------------------------------------------------
// The host's round count, and the rules in words
// ---------------------------------------------------------------------------------------------

/** The round counts a host may pick for this many teams (the final included): 1 for two teams, else 2 up to one team out a round. */
export function roundChoices(teamCount: number): number[] {
  const n = Math.max(0, Math.floor(teamCount));
  if (n <= 2) return [1];
  const most = Math.min(ELIMINATION_MAX_ROUNDS, n - 1);
  return Array.from({ length: most - 1 }, (_, i) => i + 2);
}

/**
 * A cut plan with exactly `rounds` rounds (the final included), for the host's Rounds picker. The
 * same shape as {@link cutPlan} (a share of the teams still in goes out each round, early rounds
 * cut the most) with the share picked so the plan comes out at the asked length. When no share
 * lands on it exactly, the cuts are spread as evenly as they go, early rounds first.
 */
export function cutPlanForRounds(teamCount: number, rounds: number): number[] {
  const n = Math.max(0, Math.floor(teamCount));
  const choices = roundChoices(n);
  const R = Math.max(choices[0], Math.min(choices[choices.length - 1], Math.floor(rounds)));
  if (R <= 1) return [];
  const want = R - 1;
  // The share that lands closest to the auto plan's feel: try the gentlest share first.
  for (let pct = 5; pct <= 95; pct++) {
    const share = pct / 100;
    const cuts: number[] = [];
    let left = n;
    while (left > 2 && cuts.length <= want) {
      const out = Math.max(1, Math.min(Math.ceil(left * share - 1e-9), left - 2));
      cuts.push(out);
      left -= out;
    }
    if (left === 2 && cuts.length === want) return cuts;
  }
  const total = n - 2;
  const base = Math.floor(total / want);
  const extra = total % want;
  return Array.from({ length: want }, (_, i) => base + (i < extra ? 1 : 0));
}

export interface EliminationRuleInput {
  /** 'team' or 'clan'. */
  noun: string;
  teamCount: number;
  cuts: number[];
  roundLabel: string;
  tilesPerRound: number;
  knockedOut: EliminationRules['knockedOut'];
  draftMinutes: number;
  undoMinutes: number;
}

/** How an elimination plays, one plain sentence a line: the board's "How it plays" and the host's preview. */
export function eliminationRuleLines(r: EliminationRuleInput): { key: string; text: string }[] {
  const many = `${r.noun}s`;
  const R = r.cuts.length + 1;
  const lines: { key: string; text: string }[] = [];
  lines.push({
    key: 'rounds',
    text:
      // No teams yet: the cuts (so the number of rounds) follow from how many play, so don't call it one round.
      r.teamCount < 2
        ? `Each round lasts ${r.roundLabel}. How many rounds there are follows from how many ${many} play.`
        : R === 1
        ? `It is one round of ${r.roundLabel}: the final. The top ${r.noun} when the clock hits zero wins.`
        : `${R} rounds of ${r.roundLabel}. Each round opens about ${r.tilesPerRound} ${r.tilesPerRound === 1 ? 'tile' : 'tiles'} and closes them when its clock hits zero.`,
  });
  lines.push({ key: 'reset', text: `Points reset every round. Only what your ${r.noun} does in this round, on this round's tiles, counts towards the cut.` });
  if (R > 1) {
    lines.push({
      key: 'cut',
      text: `When a round's clock hits zero, the ${many} below the red line are knocked out. ${planSentence(r.teamCount, r.cuts, many)}${r.teamCount >= 2 ? '.' : ''}`,
    });
  }
  lines.push({ key: 'ties', text: 'Ties go to the higher event total, then to whoever got there first.' });
  lines.push({ key: 'hardest', text: 'The hardest tiles open in the early rounds, so the late rounds are short and frantic. Later rounds stay sealed until they start.' });
  if (R > 1) {
    lines.push({
      key: 'out',
      text:
        r.knockedOut === 'draft'
          ? `Knocked out? You keep playing. Teammates back players and captains pick them, lowest ${many} first. Anyone unpicked after ${r.draftMinutes} minutes joins the lowest ${many}.`
          : r.knockedOut === 'sit-out'
            ? `A knocked-out ${r.noun} sits out the rest, but still gets its placing.`
            : `Knocked out? You keep playing. You join one of the lowest ${many} straight after the cut, so the field evens out.`,
    });
  }
  lines.push({ key: 'final', text: `The last round is the final: the top ${r.noun} wins. Everyone else is placed by when they went out.` });
  if (r.undoMinutes > 0 && R > 1) lines.push({ key: 'staff', text: `Staff can hold a cut for ${ELIMINATION_HOLD_MINUTES} minutes, or undo it for ${r.undoMinutes} minutes after it lands.` });
  return lines;
}

/** "2 players" / "1 player". */
export function playersWord(n: number): string {
  return `${n} ${n === 1 ? 'player' : 'players'}`;
}

// ---------------------------------------------------------------------------------------------
// The recap's awards
// ---------------------------------------------------------------------------------------------

/** One finished round, as the recap reads it back. */
export interface EliminationRoundResult {
  round: number;
  /** The teams that played it, best first (the round-end marker's order). */
  order: number[];
  /** The teams cut at its end; empty for the final. */
  out: number[];
  /** Each team's points in the round alone. */
  points: ReadonlyMap<number, number>;
  /** The last round, the final: its order is the result. */
  final: boolean;
}

/** A knocked-out player moving to a surviving team (a standing move, not an undone one). */
export interface EliminationMoveResult {
  participantId: number;
  toTeamId: number;
  /** The round whose cut sent them. */
  round: number;
}

export interface EliminationAwards {
  /** The last team above the line at a cut, closest first: one line per team, its closest shave. */
  clutch: { teamId: number; round: number; margin: number }[];
  /** Each team's best single round, biggest first. */
  biggestRound: { teamId: number; round: number; points: number }[];
  /** Knocked-out players by how many rounds they played on after joining, furthest first. */
  travelled: { participantId: number; teamId: number; joinedRound: number; rounds: number; reach: 'won' | 'final' | 'out'; reachRound: number }[];
}

/**
 * Elimination's awards from its finished rounds and its moves. Pure.
 *
 *   clutch        at each cut, the margin between the last team through and the best team out
 *                 (0 = through on the tie-break); the smallest wins
 *   biggestRound  the most points any team made in one round
 *   travelled     a knocked-out player's rounds played after their first move, to wherever their
 *                 last team went out (or the final); ties go to the winner, then the earlier move
 */
export function eliminationAwards(rounds: EliminationRoundResult[], moves: EliminationMoveResult[]): EliminationAwards {
  const sorted = [...rounds].sort((a, b) => a.round - b.round);
  const finalRound = sorted.length ? sorted[sorted.length - 1] : null;
  const isFinal = (r: EliminationRoundResult) => r.final;
  const pts = (r: EliminationRoundResult, t: number) => r.points.get(t) ?? 0;

  const clutchBest = new Map<number, { teamId: number; round: number; margin: number }>();
  for (const r of sorted) {
    if (!r.out.length || isFinal(r)) continue;
    const out = new Set(r.out);
    const through = r.order.filter((t) => !out.has(t));
    const firstOut = r.order.find((t) => out.has(t));
    if (!through.length || firstOut == null) continue;
    const last = through[through.length - 1];
    const margin = Math.max(0, pts(r, last) - pts(r, firstOut));
    const prev = clutchBest.get(last);
    // The closer shave wins; on a tie the later round, where more was at stake.
    if (!prev || margin < prev.margin || (margin === prev.margin && r.round > prev.round)) clutchBest.set(last, { teamId: last, round: r.round, margin });
  }
  const clutch = [...clutchBest.values()].sort((a, b) => a.margin - b.margin || b.round - a.round || a.teamId - b.teamId);

  const bestRound = new Map<number, { teamId: number; round: number; points: number }>();
  for (const r of sorted) {
    for (const t of r.order) {
      const p = pts(r, t);
      if (p <= 0) continue;
      const prev = bestRound.get(t);
      if (!prev || p > prev.points) bestRound.set(t, { teamId: t, round: r.round, points: p });
    }
  }
  const biggestRound = [...bestRound.values()].sort((a, b) => b.points - a.points || a.round - b.round || a.teamId - b.teamId);

  // Where each team got to: the round it went out in, or the final.
  const exitRound = new Map<number, number>();
  for (const r of sorted) for (const t of r.out) if (!exitRound.has(t)) exitRound.set(t, r.round);
  const winner = finalRound && isFinal(finalRound) ? finalRound.order[0] ?? null : null;
  const lastRound = finalRound?.round ?? 0;

  const byPlayer = new Map<number, { first: number; last: EliminationMoveResult }>();
  for (const m of [...moves].sort((a, b) => a.round - b.round)) {
    const p = byPlayer.get(m.participantId);
    byPlayer.set(m.participantId, { first: p?.first ?? m.round, last: m });
  }
  const travelled: EliminationAwards['travelled'] = [];
  for (const [participantId, { first, last }] of byPlayer) {
    const cut = exitRound.get(last.toTeamId);
    const reachRound = cut ?? lastRound;
    const rounds = reachRound - first;
    if (rounds < 1) continue;
    const reach = cut != null ? 'out' : winner === last.toTeamId ? 'won' : 'final';
    travelled.push({ participantId, teamId: last.toTeamId, joinedRound: first, rounds, reach, reachRound });
  }
  const reachRank = { won: 0, final: 1, out: 2 } as const;
  travelled.sort((a, b) => b.rounds - a.rounds || reachRank[a.reach] - reachRank[b.reach] || a.joinedRound - b.joinedRound || a.participantId - b.participantId);

  return { clutch, biggestRound, travelled };
}
