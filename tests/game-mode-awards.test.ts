// The game modes' end-of-event awards (lib/gameModes/modeAwards and the pickers beside each mode),
// the icon mark recap awards now carry (lib/recapAward), and the squares' difficulty words
// (lib/effortGrade). Pure: no database.
//
// Run: npx tsx --test tests/game-mode-awards.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { eliminationAwards, type EliminationRoundResult } from '@/lib/gameModes/elimination';
import { battleshipAwards, battleshipCredits, type Ship, type ShotRow } from '@/lib/gameModes/battleship';
import { battleshipTeamAwards, eliminationRecapAwards, holdLength, territoryRecapAwards } from '@/lib/gameModes/modeAwards';
import { awardMark, awardTextPrefix } from '@/lib/recapAward';
import { gradeEfforts } from '@/lib/effortGrade';

const round = (r: number, order: number[], out: number[], points: Record<number, number>, final = false): EliminationRoundResult => ({
  round: r,
  order,
  out,
  points: new Map(Object.entries(points).map(([k, v]) => [Number(k), v])),
  final,
});

// Six teams: round 1 cuts 2, round 2 cuts 2, round 3 is the final of 2.
const ROUNDS = [
  round(1, [1, 2, 3, 4, 5, 6], [5, 6], { 1: 50, 2: 40, 3: 30, 4: 22, 5: 20, 6: 5 }),
  round(2, [2, 1, 3, 4], [3, 4], { 2: 90, 1: 60, 3: 60, 4: 10 }),
  round(3, [1, 2], [], { 1: 35, 2: 30 }, true),
];

test('elimination: clutch survivor is the smallest margin over the line, a tie-break counts as zero', () => {
  const a = eliminationAwards(ROUNDS, []);
  // Round 2: team 1 (60) through, team 3 (60) out on the tie-break. Round 1: team 4 by 2.
  assert.deepEqual(a.clutch.map((c) => [c.teamId, c.round, c.margin]), [[1, 2, 0], [4, 1, 2]]);
});

test('elimination: biggest round is one team-round, each team once at its best', () => {
  const a = eliminationAwards(ROUNDS, []);
  assert.deepEqual(a.biggestRound[0], { teamId: 2, round: 2, points: 90 });
  assert.equal(a.biggestRound.filter((b) => b.teamId === 1).length, 1);
  assert.equal(a.biggestRound.find((b) => b.teamId === 1)?.points, 60);
});

test('elimination: travelled furthest counts rounds played after the first move, winners first on a tie', () => {
  const a = eliminationAwards(ROUNDS, [
    { participantId: 50, toTeamId: 1, round: 1 }, // team 1 wins the final: 2 more rounds
    { participantId: 60, toTeamId: 4, round: 1 }, // team 4 out in round 2: 1 more round
    { participantId: 61, toTeamId: 4, round: 1 },
    { participantId: 61, toTeamId: 2, round: 2 }, // moved again, ends in the final with team 2: 2 rounds
    { participantId: 30, toTeamId: 2, round: 2 }, // joined for the final only: 1 round
  ]);
  assert.deepEqual(a.travelled.map((t) => [t.participantId, t.rounds, t.reach]), [
    [50, 2, 'won'],
    [61, 2, 'final'],
    [30, 1, 'final'],
    [60, 1, 'out'],
  ]);
  assert.equal(a.travelled.find((t) => t.participantId === 61)?.joinedRound, 1);
});

test('elimination: nothing to give with no rounds, and a player who never played on gets nothing', () => {
  assert.deepEqual(eliminationAwards([], [{ participantId: 1, toTeamId: 2, round: 1 }]), { clutch: [], biggestRound: [], travelled: [] });
  const cutAtOnce = [round(1, [1, 2, 3], [3], { 1: 5, 2: 4, 3: 1 }), round(2, [1, 2], [2], { 1: 3, 2: 1 })];
  // Moved to team 2 after round 1, team 2 out in round 2: one round played.
  assert.equal(eliminationAwards(cutAtOnce, [{ participantId: 9, toTeamId: 2, round: 1 }]).travelled[0].rounds, 1);
  // Moved after round 2 to a team that went out at that very cut: none.
  assert.equal(eliminationAwards(cutAtOnce, [{ participantId: 9, toTeamId: 2, round: 2 }]).travelled.length, 0);
});

test('elimination: the recap awards read in plain words with icons and no emoji', () => {
  const teams = new Map([[1, { name: 'Red', color: '#f00' }], [2, { name: 'Blue', color: '#00f' }], [4, { name: 'Gold', color: '#fc0' }]]);
  const awards = eliminationRecapAwards(eliminationAwards(ROUNDS, [{ participantId: 50, toTeamId: 1, round: 1 }]), {
    finalRound: 3,
    teamOf: (id) => teams.get(id),
    personOf: (id) => (id === 50 ? { name: 'Zezima' } : undefined),
  });
  assert.deepEqual(awards.map((a) => a.key), ['clutch-survivor', 'biggest-round', 'travelled-furthest']);
  for (const a of awards) {
    assert.equal(a.emoji, undefined);
    assert.match(a.icon ?? '', /^\/img\/wiki\//);
    assert.ok(!`${a.title} ${a.blurb} ${a.winner.valueLabel} ${a.winner.detail ?? ''}`.includes(' · '));
  }
  assert.equal(awards[0].winner.name, 'Red');
  assert.equal(awards[0].winner.valueLabel, 'through on the tie-break');
  assert.equal(awards[0].runnersUp[0].valueLabel, '2 points clear');
  assert.equal(awards[1].winner.detail, 'Round 2');
  assert.equal(awards[2].winner.name, 'Zezima');
  assert.equal(awards[2].winner.teamName, 'Red');
  assert.equal(awards[2].winner.valueLabel, '2 more rounds');
  assert.equal(awards[2].winner.detail, 'Joined Red after round 1, won the final');
});

// ── Battleship ─────────────────────────────────────────────────────────────────────────────────

const shot = (p: Partial<ShotRow>): ShotRow => ({
  shooterTeamId: 1, targetTeamId: 2, tileId: 100, cell: 0, result: 'miss', via: 'shot', firedAt: '2026-01-01T00:00:00Z', repairedAt: null, ...p,
});

test('battleship credits: hits go to the finisher of the firing tile, repairs to the finisher of the patched square', () => {
  const finisherOf = new Map<string, number | null>([['1:100', 7], ['1:101', 8], ['2:100', 9], ['2:102', null]]);
  const tileOfCell = new Map([[0, 100], [1, 101], [2, 102]]);
  const credits = battleshipCredits([
    shot({ tileId: 100, cell: 0, result: 'hit', targetTeamId: 2, repairedAt: '2026-01-02T00:00:00Z' }),
    shot({ tileId: 100, cell: 0, result: 'hit', targetTeamId: 3 }),
    shot({ tileId: 101, cell: 1, result: 'sunk' }),
    shot({ tileId: 101, cell: 1, result: 'miss' }),
    shot({ tileId: 101, cell: 1, result: 'hit', via: 'sonar' }),
    // Team 3 also hit team 2's square 0; one completion patched both: one repair.
    shot({ shooterTeamId: 3, tileId: 100, cell: 0, result: 'hit', targetTeamId: 2, repairedAt: '2026-01-02T00:00:00Z' }),
    // Nobody credited with team 2's finish of square 2: the repair credits no one.
    shot({ tileId: 101, cell: 2, result: 'hit', via: 'strike', targetTeamId: 2, repairedAt: '2026-01-03T00:00:00Z' }),
  ], finisherOf, tileOfCell);
  assert.deepEqual(credits.get(7), { hits: 2, repairs: 0 });
  assert.deepEqual(credits.get(8), { hits: 2, repairs: 0 });
  assert.deepEqual(credits.get(9), { hits: 0, repairs: 1 });
  assert.equal(credits.size, 3);
});

test('battleship: last ship standing only when one fleet is left, or the last to sink when none are', () => {
  const N = 4;
  const ship: Ship = { len: 2, cell: 0, vertical: false };
  const fleets = new Map<number, Ship[]>([[1, [ship]], [2, [ship]], [3, [ship]]]);
  const teamOf = (id: number) => ({ name: `Team ${id}`, color: null });
  const sink = (target: number, at: string) => [
    shot({ shooterTeamId: 9, targetTeamId: target, cell: 0, result: 'hit', firedAt: at }),
    shot({ shooterTeamId: 9, targetTeamId: target, cell: 1, result: 'sunk', firedAt: at }),
  ];
  // Two fleets afloat: no "last ship".
  assert.deepEqual(battleshipTeamAwards(battleshipAwards(sink(1, '2026-01-01T00:00:00Z'), fleets, N), { teamOf }), []);
  // One left.
  const one = battleshipTeamAwards(battleshipAwards([...sink(1, '2026-01-01T00:00:00Z'), ...sink(2, '2026-01-02T00:00:00Z')], fleets, N), { teamOf });
  assert.equal(one[0].key, 'last-ship-standing');
  assert.equal(one[0].winner.name, 'Team 3');
  assert.equal(one[0].winner.valueLabel, '1 ship afloat');
  assert.equal(one[0].emoji, undefined);
  // All down: whoever went down last.
  const none = battleshipTeamAwards(battleshipAwards([...sink(1, '2026-01-01T00:00:00Z'), ...sink(2, '2026-01-03T00:00:00Z'), ...sink(3, '2026-01-02T00:00:00Z')], fleets, N), { teamOf });
  assert.equal(none[0].winner.name, 'Team 2');
  assert.equal(none[0].winner.valueLabel, 'last to go down');
});

// ── Territory ──────────────────────────────────────────────────────────────────────────────────

test('territory: the board-only awards become recap awards', () => {
  const awards = territoryRecapAwards(
    { longestHold: { teamId: 1, region: 'misthalin' as never, hours: 50 }, mostCaptures: { teamId: 2, count: 1 }, lastSteal: null },
    { teamOf: (id) => ({ name: id === 1 ? 'Red' : 'Blue', color: null }) },
  );
  assert.deepEqual(awards.map((a) => a.key), ['longest-hold', 'most-captures']);
  assert.equal(awards[0].winner.valueLabel, '2 days');
  assert.equal(awards[1].winner.valueLabel, '1 region taken');
  assert.equal(holdLength(5.4), '5 hours');
  assert.equal(holdLength(0.2), '1 hour');
});

// ── The award mark ─────────────────────────────────────────────────────────────────────────────

test('award mark: an icon wins over an emoji, and text surfaces say an icon award with no mark', () => {
  assert.deepEqual(awardMark({ emoji: '🏆' }), { emoji: '🏆' });
  assert.deepEqual(awardMark({ icon: '/img/wiki/A.png', emoji: '🏆' }), { icon: '/img/wiki/A.png' });
  assert.equal(awardTextPrefix({ emoji: '🏆' }), '🏆 ');
  assert.equal(awardTextPrefix({ icon: '/img/wiki/A.png' }), '');
  assert.equal(awardTextPrefix({}), '');
});

// ── Difficulty words ───────────────────────────────────────────────────────────────────────────

test('effort grades: thirds by effort-hours, lottery is luck, out of reach is hard, unmodelled has none', () => {
  const g = gradeEfforts([
    { tileId: 1, pricingHours: 0.5, difficulty: 1, pClass: 'grind' },
    { tileId: 2, pricingHours: 2, difficulty: 1, pClass: 'grind' },
    { tileId: 3, pricingHours: 3, difficulty: 1.5, pClass: 'grind' },
    { tileId: 4, pricingHours: 6, difficulty: 1, pClass: 'grind' },
    { tileId: 5, pricingHours: 12, difficulty: 1, pClass: 'grind' },
    { tileId: 6, pricingHours: 20, difficulty: 1.3, pClass: 'grind' },
    { tileId: 7, pricingHours: 80, difficulty: 1, pClass: 'lottery' },
    { tileId: 8, pricingHours: 400, difficulty: 1, pClass: 'unreachable' },
    { tileId: 9, pricingHours: null, difficulty: 1, pClass: null },
  ]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((id) => g.get(id)), ['easy', 'easy', 'medium', 'medium', 'hard', 'hard', 'luck', 'hard']);
  assert.equal(g.has(9), false);
});

test('effort grades: a board of quick tiles is never called hard, a board of long ones never easy', () => {
  const quick = gradeEfforts([0.1, 0.2, 0.3].map((h, i) => ({ tileId: i, pricingHours: h, difficulty: 1, pClass: 'grind' as const })));
  assert.deepEqual([...quick.values()], ['easy', 'medium', 'medium']);
  const long = gradeEfforts([10, 20, 30].map((h, i) => ({ tileId: i, pricingHours: h, difficulty: 1, pClass: 'grind' as const })));
  assert.deepEqual([...long.values()], ['medium', 'medium', 'hard']);
});
