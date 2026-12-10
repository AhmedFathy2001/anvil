// Elimination's pure maths (lib/gameModes/elimination): the cut plan, the round schedule and
// holds, round standings and their tie-breaks, where knocked-out players go, and the end order.
//
// Run: npx tsx --test tests/game-mode-elimination.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ELIMINATION_MAX_ROUNDS,
  assignRounds,
  canHold,
  canUndo,
  currentRound,
  cutLineGap,
  cutPlan,
  distributeLowest,
  effectiveCuts,
  eliminationLengthHours,
  endOrder,
  parseDraftEnds,
  parseRoundEnds,
  parseSchedule,
  planSentence,
  rankRound,
  roundEndSubject,
  roundOfRevealAt,
  roundWindow,
  scheduleSubject,
  settleDraft,
  slotsLowestFirst,
  squeezeRoundMs,
  teamsPerRound,
  teamsToCut,
  tilesPerRoundCounts,
  type EliminationSchedule,
} from '../src/lib/gameModes/elimination';
import { DEFAULT_ELIMINATION } from '../src/lib/gameModes/rules';

const H = 3_600_000;
const M = 60_000;

test('cutPlan: 12 teams is the mockup plan', () => {
  assert.deepEqual(cutPlan(12), [3, 3, 2, 1, 1]);
  assert.deepEqual(teamsPerRound(12, cutPlan(12)), [12, 9, 6, 4, 3, 2]);
});

test('cutPlan: small fields', () => {
  assert.deepEqual(cutPlan(0), []);
  assert.deepEqual(cutPlan(1), []);
  assert.deepEqual(cutPlan(2), []);
  assert.deepEqual(cutPlan(3), [1]);
  assert.deepEqual(cutPlan(4), [1, 1]);
  assert.deepEqual(cutPlan(5), [2, 1]);
  assert.deepEqual(cutPlan(6), [2, 1, 1]);
});

test('cutPlan: every field from 3 to 40 ends in a final of 2 within 2 to 8 rounds', () => {
  for (let n = 3; n <= 40; n++) {
    const cuts = cutPlan(n);
    const rounds = cuts.length + 1;
    assert.ok(rounds >= 2 && rounds <= ELIMINATION_MAX_ROUNDS, `${n} teams: ${rounds} rounds`);
    assert.ok(cuts.every((c) => c >= 1), `${n} teams: every round cuts someone`);
    assert.equal(n - cuts.reduce((a, b) => a + b, 0), 2, `${n} teams: final of 2`);
    // Cuts never grow as the field shrinks.
    for (let i = 1; i < cuts.length; i++) assert.ok(cuts[i] <= cuts[i - 1], `${n} teams: ${cuts}`);
  }
});

test('cutPlan: 40 teams fits in 8 rounds', () => {
  const cuts = cutPlan(40);
  assert.equal(cuts.length, 7);
  assert.deepEqual(teamsPerRound(40, cuts).at(-1), 2);
});

test('effectiveCuts: the host plan is kept but made safe', () => {
  assert.deepEqual(effectiveCuts(12, { cuts: [] }), [3, 3, 2, 1, 1]);
  assert.deepEqual(effectiveCuts(12, { cuts: [4, 4] }), [4, 4]);
  // Never below a final of two.
  assert.deepEqual(effectiveCuts(6, { cuts: [3, 3] }), [3, 1]);
  // Zero rounds are kept.
  assert.deepEqual(effectiveCuts(4, { cuts: [0, 1, 1] }), [0, 1, 1]);
  // At most 8 rounds.
  assert.equal(effectiveCuts(40, { cuts: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] }).length, ELIMINATION_MAX_ROUNDS - 1);
});

test('eliminationLengthHours and planSentence', () => {
  assert.equal(eliminationLengthHours(12, DEFAULT_ELIMINATION), 6 * 8);
  assert.equal(eliminationLengthHours(12, { ...DEFAULT_ELIMINATION, roundHours: 12 }), 72);
  assert.equal(eliminationLengthHours(2, DEFAULT_ELIMINATION), 8);
  assert.equal(planSentence(12, cutPlan(12), 'squads'), '12 squads: 12, 9, 6, 4, 3, then a final of 2');
  assert.equal(planSentence(2, [], 'teams'), '2 teams: one round, the final.');
});

test('tilesPerRoundCounts: full pool, short pool, empty', () => {
  assert.deepEqual(tilesPerRoundCounts(30, 6, 5), [5, 5, 5, 5, 5, 5]);
  assert.deepEqual(tilesPerRoundCounts(40, 6, 5), [5, 5, 5, 5, 5, 5]);
  assert.deepEqual(tilesPerRoundCounts(14, 6, 5), [3, 3, 2, 2, 2, 2]);
  assert.deepEqual(tilesPerRoundCounts(4, 6, 5), [1, 1, 1, 1, 0, 0]);
  assert.deepEqual(tilesPerRoundCounts(0, 3, 5), [0, 0, 0]);
});

test('assignRounds: hardest tiles in the early rounds', () => {
  const pool = Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, points: i + 1, position: i }));
  const map = assignRounds(pool, 3, 4);
  assert.equal(map.size, 12);
  assert.deepEqual([...map.entries()].filter(([, r]) => r === 1).map(([id]) => id).sort(), [108, 109, 110, 111]);
  assert.deepEqual([...map.entries()].filter(([, r]) => r === 3).map(([id]) => id).sort(), [100, 101, 102, 103]);
});

test('assignRounds: ties by board order; a big pool leaves the easiest unused', () => {
  const pool = [
    { id: 1, points: 5, position: 3 },
    { id: 2, points: 5, position: 1 },
    { id: 3, points: 1, position: 0 },
    { id: 4, points: 2, position: 2 },
  ];
  const map = assignRounds(pool, 3, 1);
  assert.equal(map.get(2), 1);
  assert.equal(map.get(1), 2);
  assert.equal(map.get(4), 3);
  assert.equal(map.has(3), false);
});

const sched = (over: Partial<EliminationSchedule> = {}): EliminationSchedule => ({
  startMs: 1_000 * H,
  roundMs: 8 * H,
  cuts: [3, 3, 2, 1, 1],
  teams: 12,
  holds: [],
  ...over,
});

test('roundWindow and currentRound', () => {
  const s = sched();
  assert.deepEqual(roundWindow(s, 1), { startMs: s.startMs, endMs: s.startMs + 8 * H });
  assert.deepEqual(roundWindow(s, 6), { startMs: s.startMs + 40 * H, endMs: s.startMs + 48 * H });
  assert.equal(currentRound(s, s.startMs - 1), 0);
  assert.equal(currentRound(s, s.startMs), 1);
  assert.equal(currentRound(s, s.startMs + 8 * H), 2);
  assert.equal(currentRound(s, s.startMs + 48 * H), 7);
});

test('holds push the held round and everything after it', () => {
  const s = sched({ holds: [{ round: 2, minutes: 15 }, { round: 2, minutes: 15 }] });
  assert.equal(roundWindow(s, 1).endMs, s.startMs + 8 * H);
  assert.equal(roundWindow(s, 2).startMs, s.startMs + 8 * H);
  assert.equal(roundWindow(s, 2).endMs, s.startMs + 16 * H + 30 * M);
  assert.equal(roundWindow(s, 3).startMs, s.startMs + 16 * H + 30 * M);
  assert.equal(roundWindow(s, 6).endMs, s.startMs + 48 * H + 30 * M);
  // Still round 2 just after its planned end.
  assert.equal(currentRound(s, s.startMs + 16 * H + 10 * M), 2);
});

test('roundOfRevealAt reads the round back from a tile time, holds included', () => {
  const s = sched();
  assert.equal(roundOfRevealAt(s, s.startMs), 1);
  assert.equal(roundOfRevealAt(s, s.startMs + 8 * H), 2);
  assert.equal(roundOfRevealAt(s, s.startMs + 8 * H - 1000), 2); // a second early still lands
  assert.equal(roundOfRevealAt(s, s.startMs + 40 * H), 6);
  assert.equal(roundOfRevealAt(s, s.startMs + 48 * H), null);
  assert.equal(roundOfRevealAt(s, null), null);
  const held = sched({ holds: [{ round: 1, minutes: 15 }] });
  // Round 2's tiles were pushed along with the hold.
  assert.equal(roundOfRevealAt(held, held.startMs + 8 * H + 15 * M), 2);
});

test('canHold: only the round being played, up to the cap', () => {
  const s = sched();
  assert.equal(canHold(s, 1, s.startMs + H), true);
  assert.equal(canHold(s, 2, s.startMs + H), false);
  const many = sched({ holds: Array.from({ length: 8 }, () => ({ round: 1, minutes: 15 })) });
  assert.equal(canHold(many, 1, many.startMs + H), false);
});

test('canUndo: inside the window only', () => {
  assert.equal(canUndo(0, 15, 14 * M), true);
  assert.equal(canUndo(0, 15, 15 * M), true);
  assert.equal(canUndo(0, 15, 15 * M + 1), false);
  assert.equal(canUndo(0, 0, 0), false);
});

test('squeezeRoundMs: shrinks rounds to fit the end date, never grows them', () => {
  const start = 0;
  assert.equal(squeezeRoundMs(start, null, 6, 8), 8 * H);
  assert.equal(squeezeRoundMs(start, 100 * H, 6, 8), 8 * H);
  assert.equal(squeezeRoundMs(start, 36 * H, 6, 8), 6 * H);
  assert.equal(squeezeRoundMs(start, 37 * H, 6, 8), Math.floor((37 * H) / 6 / M) * M);
});

test('schedule and markers round-trip through log subjects', () => {
  const s = sched();
  const subjects = [scheduleSubject(s), 'hold:2:15', null, roundEndSubject({ round: 1, mode: 'join-lowest', order: [4, 2, 9] }), 'draft-end:3'];
  const back = parseSchedule(subjects);
  assert.ok(back);
  assert.equal(back.startMs, s.startMs);
  assert.deepEqual(back.cuts, s.cuts);
  assert.deepEqual(back.holds, [{ round: 2, minutes: 15 }]);
  assert.deepEqual(parseRoundEnds(subjects).get(1), { round: 1, mode: 'join-lowest', order: [4, 2, 9] });
  assert.deepEqual([...parseDraftEnds(subjects)], [3]);
  assert.equal(parseSchedule(['schedule:{broken']), null);
  assert.equal(parseSchedule([]), null);
});

test('rankRound: points in the window from this round only', () => {
  const w = { startMs: 1000, endMs: 2000 };
  const tilesSet = new Set([10, 11]);
  const rows = rankRound(
    [1, 2, 3],
    [
      { teamId: 1, tileId: 10, atMs: 1500, points: 5 },
      { teamId: 1, tileId: 12, atMs: 1500, points: 50 }, // another round's tile
      { teamId: 2, tileId: 10, atMs: 2500, points: 5 }, // after the cut
      { teamId: 2, tileId: 11, atMs: 1200, points: 3 },
      { teamId: 9, tileId: 11, atMs: 1200, points: 30 }, // a team already out
      { teamId: 1, tileId: 10, atMs: 1600, points: 5 }, // a duplicate
    ],
    tilesSet,
    w,
    new Map(),
  );
  assert.deepEqual(rows.map((r) => [r.teamId, r.points, r.place]), [[1, 5, 1], [2, 3, 2], [3, 0, 3]]);
});

test('rankRound: ties go to the event total, then whoever got there first', () => {
  const w = { startMs: 0, endMs: 10_000 };
  const set = new Set([1, 2]);
  const comps = [
    { teamId: 1, tileId: 1, atMs: 500, points: 5 },
    { teamId: 2, tileId: 2, atMs: 300, points: 5 },
    { teamId: 3, tileId: 1, atMs: 900, points: 5 },
  ];
  const byTotal = rankRound([1, 2, 3], comps, set, w, new Map([[1, 40], [2, 10], [3, 40]]));
  // 1 and 3 tie on total 40: 1 got there first.
  assert.deepEqual(byTotal.map((r) => r.teamId), [1, 3, 2]);
  const byTime = rankRound([1, 2, 3], comps, set, w, new Map());
  assert.deepEqual(byTime.map((r) => r.teamId), [2, 1, 3]);
});

test('teamsToCut and cutLineGap', () => {
  const st = rankRound([1, 2, 3, 4, 5, 6], [
    { teamId: 1, tileId: 1, atMs: 1, points: 74 },
    { teamId: 2, tileId: 1, atMs: 1, points: 61 },
    { teamId: 3, tileId: 1, atMs: 1, points: 55 },
    { teamId: 4, tileId: 1, atMs: 1, points: 48 },
    { teamId: 5, tileId: 1, atMs: 1, points: 31 },
    { teamId: 6, tileId: 1, atMs: 1, points: 22 },
  ], new Set([1]), { startMs: 0, endMs: 10 }, new Map());
  assert.deepEqual(teamsToCut(st, 2).map((s) => s.teamId), [5, 6]);
  assert.deepEqual(teamsToCut(st, 10).length, 5); // never the whole field
  assert.deepEqual(cutLineGap(st, 2, 5), { place: 5, danger: true, gap: 17 });
  assert.deepEqual(cutLineGap(st, 2, 4), { place: 4, danger: false, gap: 17 });
  assert.deepEqual(cutLineGap(st, 0, 6), { place: 6, danger: false, gap: 0 });
  assert.equal(cutLineGap(st, 2, 99), null);
});

test('join-lowest: the lowest teams get the most', () => {
  const lowestFirst = [40, 30, 20, 10];
  const map = distributeLowest([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], lowestFirst);
  const count = (t: number) => [...map.values()].filter((v) => v === t).length;
  assert.deepEqual([count(40), count(30), count(20), count(10)], [3, 3, 3, 2]);
  assert.deepEqual([...slotsLowestFirst(11, lowestFirst).values()], [3, 3, 3, 2]);
  assert.deepEqual([...slotsLowestFirst(2, lowestFirst).entries()], [[40, 1], [30, 1], [20, 0], [10, 0]]);
  assert.equal(distributeLowest([1], []).size, 0);
});

test('settleDraft: backed picks first, then free slots, then dealt', () => {
  const lowestFirst = [3, 2, 1];
  const free = new Map([[3, 2], [2, 1], [1, 0]]);
  const backed = new Map([[2, [101]], [3, [101, 102]]]);
  const out = settleDraft([101, 102, 103, 104], free, lowestFirst, backed);
  // Team 3 (lowest) takes its top backed (101) first; team 2's backed 101 is gone, so it waits.
  assert.equal(out.get(101), 3);
  assert.equal(out.get(102), 3);
  assert.equal(out.get(103), 2);
  // Slots full: the last one is dealt from the bottom up.
  assert.equal(out.get(104), 3);
});

test('endOrder: survivors, then later rounds first, then place', () => {
  const order = endOrder([7, 8], [
    { teamId: 1, round: 1, place: 10 },
    { teamId: 2, round: 1, place: 11 },
    { teamId: 3, round: 2, place: 8 },
    { teamId: 4, round: 2, place: 7 },
    { teamId: 5, round: 3, place: 5 },
  ]);
  assert.deepEqual(order, [7, 8, 5, 4, 3, 1, 2]);
});

test('roundChoices and cutPlanForRounds: any picked length ends in a final of 2', async () => {
  const { roundChoices, cutPlanForRounds } = await import('../src/lib/gameModes/elimination');
  assert.deepEqual(roundChoices(2), [1]);
  assert.deepEqual(roundChoices(3), [2]);
  assert.deepEqual(roundChoices(12), [2, 3, 4, 5, 6, 7, 8]);
  for (let n = 3; n <= 40; n++) {
    for (const R of roundChoices(n)) {
      const cuts = cutPlanForRounds(n, R);
      assert.equal(cuts.length + 1, R, `n=${n} R=${R}`);
      assert.ok(cuts.every((c) => c >= 1), `n=${n} R=${R} ${cuts}`);
      assert.equal(teamsPerRound(n, cuts).at(-1), 2, `n=${n} R=${R} ${cuts}`);
    }
  }
  // The auto plan's length gives back a plan that cuts hardest early.
  const six = cutPlanForRounds(12, 6);
  assert.ok(six[0] >= six[six.length - 1]);
});

test('eliminationRuleLines: says the plan, the reset and where knocked-out players go', async () => {
  const { eliminationRuleLines } = await import('../src/lib/gameModes/elimination');
  const lines = eliminationRuleLines({ noun: 'team', teamCount: 12, cuts: cutPlan(12), roundLabel: '8 hours', tilesPerRound: 5, knockedOut: 'join-lowest', draftMinutes: 30, undoMinutes: 15 });
  const all = lines.map((l) => l.text).join('\n');
  assert.match(all, /6 rounds of 8 hours/);
  assert.match(all, /12 teams: 12, 9, 6, 4, 3, then a final of 2/);
  assert.match(all, /join one of the lowest teams/);
  assert.ok(!all.includes(' · '));
  const one = eliminationRuleLines({ noun: 'clan', teamCount: 2, cuts: [], roundLabel: '12 hours', tilesPerRound: 5, knockedOut: 'draft', draftMinutes: 30, undoMinutes: 15 });
  assert.ok(one.every((l) => l.key !== 'cut' && l.key !== 'out'));
});
