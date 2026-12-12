import { test } from 'node:test';
import assert from 'node:assert/strict';

// The overlays as the app loads them (catalog, then the hubx modules it lists).
import '../src/lib/replay3d/overlays/catalog.ts';

import {
  compareScores,
  EMPTY,
  MIRROR,
  MIRROR_MOVABLE,
  NE,
  NW,
  score,
  SE,
  SOLUTIONS,
  toaSettings,
  toaTimeline,
  WALL_STATIC,
  type Tile,
} from '../src/lib/replay3d/overlays/hubx/toaQol.ts';
import { crabBaseHp, crabText, tobQol, tobQolSettings, tobQolTimeline, truncatedPercent } from '../src/lib/replay3d/overlays/hubx/tobQol.ts';
import { floorHsl, isBloatFloor, rgbToHsl, templateTile, tobUtilitiesSettings } from '../src/lib/replay3d/overlays/hubx/tobUtilities.ts';
import { installedOn } from '../src/lib/replay3d/overlays/hubx/types.ts';

const emptyRoom = (): (Tile | null)[][] => Array.from({ length: 21 }, () => new Array<Tile | null>(21).fill(null));
const tile = (x: number, y: number, state: number, orientation = NE): Tile => ({ x, y, state, orientation });

test('ToB QoL: enable key is the plugin class name; crab health is off by default', () => {
  assert.equal(tobQol.enableKey, 'theatreqolplugin');
  const s = tobQolSettings(new Map());
  assert.equal(s.crabHp, 'OFF');
  assert.equal(s.fontType, 'REGULAR');
  assert.equal(s.colour70s, 0xffffffff);
  assert.equal(tobQolSettings(new Map([['tobqol.maidenCrabHPDisplayType', 'HITPOINTS']])).crabHp, 'HITPOINTS');
  const m = new Map([['runelite.externalPlugins', 'tobqol,tob-utilities']]);
  assert.equal(installedOn(m, tobQol), true);
  assert.equal(installedOn(new Map([...m, ['runelite.theatreqolplugin', 'false']]), tobQol), false);
});

test('ToB QoL: crab base health by mode and party size', () => {
  assert.equal(crabBaseHp('hm', 5), 100);
  assert.equal(crabBaseHp('rg', 4), 87);
  assert.equal(crabBaseHp('rg', 2), 75);
  assert.equal(crabBaseHp('sm', 3), 48);
  assert.equal(crabBaseHp('rg', 0), 0);
});

test('ToB QoL: percent as Health.truncatedPercent writes it', () => {
  assert.equal(truncatedPercent(100, 100), '100.0');
  assert.equal(truncatedPercent(82, 87), '94.3');
  assert.equal(truncatedPercent(1, 3), '33.3');
});

test('ToB QoL: crabs start full for the party and lose players\' hitsplats only', () => {
  const maiden = (players: string[]) => [['n1', 10822, 0, 0], ...players.map((p) => [p, -1, 0, 0])];
  const frames = [
    [0, 0, maiden(['me', 'p1', 'p2', 'p3', 'p4']), [], [], {}, 0],
    [600, 0, [...maiden(['me']), ['n5', 10828, 0, 0], ['n6', 10828, 0, 0]], [], [], {}, 0],
    // 18 from another player, 5 from us, 9 venom (not a player's) on n5.
    [1200, 0, [...maiden(['me']), ['n5', 10828, 0, 0], ['n6', 10828, 0, 0]], [['n5', 18, 17], ['n5', 5, 16], ['n5', 9, 5]], [], {}, 0],
    [1800, 0, [...maiden(['me']), ['n6', 10828, 0, 0]], [], [], {}, 0],
  ];
  const s = { ...tobQolSettings(new Map()), crabHp: 'HITPOINTS' as const };
  const t = tobQolTimeline(frames, () => s);
  assert.equal(t[1].crabs.length, 2);
  assert.deepEqual(
    t[2].crabs.map((c) => [c.key, c.base, c.hp, c.phase]),
    [
      ['n5', 100, 77, '70s'],
      ['n6', 100, 100, '70s'],
    ],
  );
  assert.deepEqual(
    t[3].crabs.map((c) => c.key),
    ['n6'],
  );
  assert.equal(crabText(s, t[2].crabs[0]), '77');
  assert.equal(crabText({ ...s, crabHp: 'PERCENT', crabProc: true }, t[2].crabs[0]), '77.0 | 70s');
  assert.equal(crabText({ ...s, crabHp: 'OFF' }, t[2].crabs[0]), null);
});

test('ToA: Het solver scores a room against the known paths', () => {
  const room = emptyRoom();
  // Solution 7 laid out but for its last mirror.
  room[5][10] = tile(5, 10, MIRROR_MOVABLE, NE);
  room[5][13] = tile(5, 13, MIRROR, SE);
  const sc = score(SOLUTIONS[6], room);
  assert.equal(sc.completable, true);
  assert.equal(sc.move, 1);
  assert.deepEqual(
    sc.wrong.map((w) => [w.x, w.y, w.state]),
    [[12, 13, MIRROR_MOVABLE]],
  );
  // A static wall in a path rules it out.
  room[5][11] = tile(5, 11, WALL_STATIC);
  assert.equal(score(SOLUTIONS[6], room).completable, false);
  // More than three mirrors to move: not completable either.
  assert.equal(score(SOLUTIONS[3], emptyRoom()).completable, false);
  assert.ok(compareScores({ completable: true, move: 1, alter: 0, walls: 0, wrong: [] }, { completable: true, move: 1, alter: 0, walls: 1, wrong: [] }) < 0);
  assert.equal(SOLUTIONS.length, 9);
  assert.equal(SOLUTIONS[0].length, 24);
  assert.equal(SOLUTIONS[3].length, 36);
  assert.deepEqual(SOLUTIONS[8].at(-1), { x: 13, y: 8, state: EMPTY, orientation: NE });
  assert.deepEqual(SOLUTIONS[1][17], { x: 18, y: 6, state: MIRROR_MOVABLE, orientation: NW });
});

test('ToA: the timeline reads the room from the objects that came, and times the beam', () => {
  const s = toaSettings(new Map());
  assert.deepEqual(s, { hetSolver: true, premove: 'ARROW', beamTimer: true });
  // The statue centred on (113, 110) puts the grid's (0, 0) at (100, 100); the source at (107, 110).
  const statue = [45485, 113, 110, 0, 10];
  const source = [45486, 107, 110, 0, 10];
  // Solution 7's first two mirrors, already right.
  const mirrors = [45455, 105, 110, 0, NE << 6, 45456, 105, 113, 0, SE << 6];
  const frames = [
    [0, 0, [], [], [], { dl: [] }, 0],
    [600, 0, [], [], [], { dl: [...statue, ...source, ...mirrors], chat: [[0, '', 'Challenge started: Path of Het.']] }, 0],
    [1200, 0, [], [], [], {}, 0],
    [1800, 0, [], [], [], { gfx: [[2114, 0, 0, 0, 1]] }, 0],
    [2400, 0, [], [], [], { chat: [[0, '', 'Challenge complete: Path of Het. Duration: 0:47']] }, 0],
  ];
  const t = toaTimeline(frames, () => s);
  assert.equal(t[0].het, null);
  assert.deepEqual(t[1].het?.base, [100, 100, 0]);
  assert.equal(t[1].het?.solution, 6);
  assert.deepEqual(
    t[1].het?.wrong.map((w) => [w.tile.x, w.tile.y]),
    [[12, 13]],
  );
  // Events see the tick before: started on frame 1, the next beam is due on frame 10.
  assert.equal(t[1].beam?.progress, 1);
  assert.equal(t[2].beam?.progress, 8 / 9);
  assert.equal(t[3].beam?.progress, 8 / 9);
  assert.equal(t[3].beam?.x, 107 * 128 + 64);
  // "Challenge complete" switches the solver off; the timer only stops on the exact start/complete line or the seal opening.
  assert.equal(t[4].het, null);
  assert.ok(t[4].beam);
  // Off: nothing.
  assert.ok(toaTimeline(frames, () => ({ ...s, hetSolver: false })).every((x) => x.het == null));
});

test('ToB Utilities: Bloat floor tiles, template mapping and the floor colour', () => {
  const s = tobUtilitiesSettings(new Map());
  assert.equal(s.hideBloatFloor, false);
  assert.equal(s.bloatFloorColour, 0xffb296cb);
  assert.equal(isBloatFloor(3288, 4440, 0), true);
  assert.equal(isBloatFloor(3295, 4447, 0), false);
  assert.equal(isBloatFloor(3288, 4440, 1), false);
  // One chunk, template (3288, 4440) plane 0, turned once, at the scene's (0, 0).
  const chunks = [new Int32Array(169).fill(-1), new Int32Array(169).fill(-1), new Int32Array(169).fill(-1), new Int32Array(169).fill(-1)];
  chunks[0][0] = ((3288 >> 3) << 14) | ((4440 >> 3) << 3) | (1 << 1);
  const inst = { baseX: 6400, baseY: 6400, chunks, key: 'k' };
  // Template (0, 0) of the chunk lands at (0, 7) after one turn; back again.
  assert.deepEqual(templateTile(inst, 6400, 6407, 0), [3288, 4440, 0]);
  assert.equal(templateTile(inst, 6408, 6400, 0), null);
  // JagexColor.rgbToHSL for the default lavender; pure blue's short is negative and is made safe.
  assert.ok(rgbToHsl(0xb296cb) < 0);
  assert.ok(floorHsl(0xffb296cb) > 0);
  assert.ok(rgbToHsl(0x0000ff) < 0);
  assert.ok(floorHsl(0xff0000ff) !== 0);
});
