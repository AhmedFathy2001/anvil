// Pure tests for shortcuts and skulls (lib/gameModes/snakes): placing the jumps, the road a board
// plays, resolving a roll, when a jump stops working, swaps, timings, the end order and the words.
//
// Run: npx tsx --test tests/game-mode-snakes.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_SNAKES, parseSnakes, gameModeRulesError, type SnakesRules } from '@/lib/gameModes/rules';
import {
  CAPTAIN_ROLL_MS, HOUR_MS, JUMP_KINDS, autoRollDue, jumpCounts, jumpGone, jumpStateFor, moveWords, placeJumps, placeRingSteps,
  resolveRoll, roadOf, snakesOrder, stuckState, swapStep, type JumpUse, type Road,
} from '@/lib/gameModes/snakes';

const rules = (over: Partial<SnakesRules> = {}): SnakesRules => ({ ...DEFAULT_SNAKES, ...over });

test('placed jumps: counts, inside the road, never chained or touching', () => {
  for (const n of [20, 40, 60, 80, 100, 150, 200]) {
    for (const seed of [1, 7, 42, 9999, 123456]) {
      const jumps = placeJumps(n, seed);
      const { shortcuts, skulls } = jumpCounts(n);
      const ups = jumps.filter((j) => j.to > j.from), downs = jumps.filter((j) => j.to < j.from);
      assert.ok(ups.length >= Math.max(1, shortcuts - 1) && ups.length <= shortcuts, `n=${n} seed=${seed} ups ${ups.length}`);
      assert.ok(downs.length >= Math.max(1, skulls - 1) && downs.length <= skulls, `n=${n} seed=${seed} downs ${downs.length}`);
      const squares = jumps.flatMap((j) => [j.from, j.to]);
      assert.equal(new Set(squares).size, squares.length, 'no shared squares');
      for (const j of jumps) {
        assert.ok(j.from >= 2 && j.from <= n && j.to >= 1 && j.to <= n);
        assert.ok(Math.abs(j.to - j.from) >= 3);
        assert.equal(JUMP_KINDS[j.kind].up, j.to > j.from, 'art matches the direction');
      }
      const froms = jumps.map((j) => j.from).sort((a, b) => a - b);
      for (let i = 1; i < froms.length; i++) assert.ok(froms[i] - froms[i - 1] >= 3, 'jump squares spaced');
    }
  }
  assert.deepEqual(placeJumps(60, 5), placeJumps(60, 5), 'seeded');
  assert.deepEqual(placeJumps(10, 5), [], 'too short a road gets none');
});

test('skulls get harder along the road: Count Draynor first, Zuk last', () => {
  const downs = placeJumps(60, 3).filter((j) => j.to < j.from);
  assert.equal(downs[0].kind, 'draynor');
  assert.equal(downs[downs.length - 1].kind, 'zuk');
});

test('ring steps: spread out, never on a jump square', () => {
  const jumps = placeJumps(100, 11);
  const rings = placeRingSteps(100, jumps);
  assert.equal(rings.length, 4);
  for (const s of rings) assert.ok(!jumps.some((j) => j.from === s || j.to === s));
});

test('roadOf: host jumps kept when they fit, chained or out-of-road ones dropped, rings follow the setting', () => {
  const host = rules({ jumps: [{ from: 5, to: 12, kind: 'glider' }, { from: 12, to: 3, kind: 'pker' }, { from: 30, to: 50, kind: 'fairy_ring' }, { from: 18, to: 9, kind: 'jad' }] });
  const road = roadOf(host, 25, 1);
  assert.deepEqual(road.jumps.map((j) => j.from), [12, 18], 'the 5→12 chain into 12 is dropped, 30 is off the road');
  assert.equal(roadOf(rules({ ring: 'off' }), 60, 1).ringSteps.length, 0);
  assert.ok(roadOf(rules(), 60, 1).ringSteps.length > 0);
  assert.deepEqual(roadOf(rules(), 60, 9).jumps, placeJumps(60, 9), 'no host jumps = placed');
});

const road: Road = {
  steps: 30,
  jumps: [{ from: 4, to: 14, kind: 'fairy_ring' }, { from: 20, to: 8, kind: 'jad' }],
  ringSteps: [],
};
const roll = (step: number, r: number, over: Partial<{ rules: SnakesRules; uses: JumpUse[]; rings: number; teamId: number }> = {}) =>
  resolveRoll({ step, roll: r, road, rules: over.rules ?? rules(), teamId: over.teamId ?? 1, uses: over.uses ?? [], rings: over.rings ?? 0 });

test('a roll walks, takes a shortcut, gets knocked back, or a ring saves you', () => {
  assert.deepEqual(roll(0, 3), { roll: 3, from: 0, landed: 3, to: 3, outcome: 'walk', jump: null, rings: 0 });
  assert.equal(roll(0, 4).to, 14);
  assert.equal(roll(0, 4).outcome, 'shortcut');
  assert.equal(roll(17, 3).to, 8);
  assert.equal(roll(17, 3).outcome, 'knocked');
  const saved = roll(17, 3, { rings: 2 });
  assert.equal(saved.outcome, 'saved');
  assert.equal(saved.to, 20, 'you stay on the square and play the tile under it');
  assert.equal(saved.rings, 1);
});

test('the finish: walking past it, or exact with a bounce', () => {
  assert.equal(roll(28, 3).outcome, 'finish');
  assert.equal(roll(27, 3).outcome, 'walk', 'landing on the last step plays it');
  const exact = rules({ finish: 'exact' });
  assert.equal(roll(28, 3, { rules: exact }).outcome, 'finish', '28 + 3 = 31, the finish');
  const b = roll(29, 5, { rules: exact });
  assert.equal(b.outcome, 'bounce');
  assert.equal(b.to, 28, '29 + 5 = 34, three past the finish at 31, so back to 28');
});

test('jump uses: once, per team, and caps', () => {
  const j = road.jumps[0];
  const used: JumpUse[] = [{ teamId: 2, from: 4, kind: 'shortcut' }];
  assert.deepEqual(jumpStateFor(j, 1, used, rules({ shortUse: 'once' })), { live: false, why: 'used' });
  assert.ok(jumpGone(j, used, rules({ shortUse: 'once' })));
  assert.deepEqual(jumpStateFor(j, 1, used, rules({ shortUse: 'team' })), { live: true });
  assert.deepEqual(jumpStateFor(j, 2, used, rules({ shortUse: 'team' })), { live: false, why: 'team' });
  assert.ok(!jumpGone(j, used, rules({ shortUse: 'team' })));
  assert.deepEqual(jumpStateFor(j, 2, used, rules({ shortUse: 'any', shortCap: 1 })), { live: false, why: 'cap' });
  assert.deepEqual(jumpStateFor(j, 2, used, rules({ shortUse: 'any', shortCap: 0 })), { live: true });
  // A ring save uses up a 'once' skull, but is not a knock-back for the cap.
  const skull = road.jumps[1];
  const saves: JumpUse[] = [{ teamId: 1, from: 20, kind: 'saved' }];
  assert.ok(jumpGone(skull, saves, rules({ skullUse: 'once' })));
  assert.deepEqual(jumpStateFor(skull, 1, saves, rules({ skullUse: 'any', skullCap: 1 })), { live: true });
  // A closed jump is just a step: you stand on it.
  assert.equal(roll(0, 4, { uses: used }).outcome, 'walk');
  assert.equal(roll(0, 4, { uses: used }).to, 4);
});

test('swap, auto roll and stuck timings', () => {
  assert.equal(swapStep(10, 30), 9);
  assert.equal(swapStep(1, 30), 2);
  assert.ok(autoRollDue(rules(), 0, 0));
  assert.ok(!autoRollDue(rules({ roll: 'captain' }), 0, CAPTAIN_ROLL_MS - 1));
  assert.ok(autoRollDue(rules({ roll: 'captain' }), 0, CAPTAIN_ROLL_MS));
  assert.deepEqual(stuckState(rules({ stuckHours: 0 }), 0, 99 * HOUR_MS), { canSwap: false, autoSwap: false, swapAtMs: null });
  const s = rules({ stuckHours: 6 });
  assert.equal(stuckState(s, 0, 5 * HOUR_MS).canSwap, false);
  assert.equal(stuckState(s, 0, 6 * HOUR_MS).canSwap, true);
  assert.equal(stuckState(s, 0, 6 * HOUR_MS).autoSwap, false);
  assert.equal(stuckState(s, 0, 7 * HOUR_MS).autoSwap, true);
});

test('end order: finishers by place, then furthest, then first there', () => {
  assert.deepEqual(snakesOrder([
    { teamId: 1, step: 20, place: null, arrivedMs: 5 },
    { teamId: 2, step: 31, place: 2, arrivedMs: 9 },
    { teamId: 3, step: 31, place: 1, arrivedMs: 8 },
    { teamId: 4, step: 20, place: null, arrivedMs: 3 },
    { teamId: 5, step: 25, place: null, arrivedMs: 1 },
  ]), [3, 2, 5, 4, 1]);
});

test('words: dice landings, never deaths', () => {
  const k = roll(17, 3);
  const text = moveWords('Red Dragons', k);
  assert.equal(text, 'Red Dragons rolled a 3 onto TzTok-Jad at 20 and were knocked back to 8.');
  assert.ok(!/died|dead|kill/i.test(text));
  assert.equal(moveWords('Red Dragons', roll(0, 4)), 'Red Dragons rolled a 4 off the start onto the fairy ring at 4 and jumped up to 14.');
  assert.equal(moveWords('Red Dragons', roll(0, 3)), 'Red Dragons rolled a 3 off the start: step 3.');
  assert.equal(moveWords('Red Dragons', roll(5, 3)), 'Red Dragons rolled a 3: 5 to 8.');
});

test('parse and validate rules.snakes', () => {
  assert.equal(parseSnakes(undefined), null);
  assert.deepEqual(parseSnakes(true), DEFAULT_SNAKES);
  assert.deepEqual(parseSnakes({}), DEFAULT_SNAKES);
  const p = parseSnakes({ jumps: [{ from: 9, to: 3, kind: 'nope' }, { from: 9, to: 20 }, { from: 0, to: 4 }], shortCap: 99, roll: 'captain', stuckHours: -3 })!;
  assert.deepEqual(p.jumps, [{ from: 9, to: 3, kind: 'pker' }], 'bad kind defaults by direction, duplicate and out-of-range squares dropped');
  assert.equal(p.shortCap, 50);
  assert.equal(p.roll, 'captain');
  assert.equal(p.stuckHours, 0);
  assert.equal(gameModeRulesError({ snakes: { roll: 'sometimes' } }), 'rules.snakes.roll must be one of auto, captain');
  assert.equal(gameModeRulesError({ snakes: {}, territory: {} }), 'An event can be only one game mode');
  assert.equal(gameModeRulesError({ snakes: {} }), null);
});

import { ROAD_W, jumpArc, roadLayout, slotsPerRow } from '@/lib/gameModes/snakesLayout';

test('road layout: every slot on the board, evenly spaced, rows fit', () => {
  for (const n of [20, 60, 100, 200]) {
    for (const per of [5, 9, 14]) {
      const l = roadLayout(n, per);
      assert.equal(l.pts.length, n + 2);
      // A whole stone (44 units at scale k, plus its diamond's corner) stays on the board.
      const half = 26 * l.k;
      for (const [x, y] of l.pts) assert.ok(x >= half && x <= ROAD_W - half && y >= half && y <= l.h - half, `n=${n} per=${per} (${x},${y})`);
      for (let i = 1; i < l.pts.length; i++) {
        const d = Math.hypot(l.pts[i][0] - l.pts[i - 1][0], l.pts[i][1] - l.pts[i - 1][1]);
        // Never closer than a stone (44 units), never further than the spacing along the road.
        assert.ok(d >= 44 * l.k + 6 && d <= l.gap + 0.5, `slots ${i - 1}→${i} are ${d.toFixed(1)} apart, gap ${l.gap.toFixed(1)}`);
      }
    }
  }
  assert.equal(slotsPerRow(1100), 14);
  assert.equal(slotsPerRow(360), 5);
  const arc = jumpArc([0, 0], [100, 0], true);
  assert.equal(arc.points.length, 13);
  assert.deepEqual(arc.points[0], [0, 0]);
  assert.deepEqual(arc.points[12], [100, 0]);
});
