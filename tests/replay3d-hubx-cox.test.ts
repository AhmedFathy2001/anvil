// Run: npx tsx --test tests/replay3d-hubx-cox.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

// The overlays as the app loads them (their index first: the registry lists the hubx modules).
import '../src/lib/replay3d/overlays/index.ts';

import { packChunk, type InstanceTemplate } from '../src/lib/replay3d/instance.ts';
import { dynamicLocs, isRaid, roomAt, roomOfChunk, toInstance } from '../src/lib/replay3d/overlays/hubx/cox.ts';
import { CRAB_TILES, crabSolverSettings, crabTimeline, crystalsNow, fromRegion } from '../src/lib/replay3d/overlays/hubx/crabSolver.ts';
import { coxQolSettings, coxQolTimeline, hpColour, hpText, percentOf, titledPanel } from '../src/lib/replay3d/overlays/hubx/coxQol.ts';
import { chestNo, chestRoom, chestScene, coxAdditionsSettings, grubLines, palette, solve, thievingRoom, thievingTimeline } from '../src/lib/replay3d/overlays/hubx/coxAdditions.ts';

/** An instance with the given chunks (instance chunk x, y, plane -> template chunk x, y, plane, turn). */
function instance(baseX: number, baseY: number, chunks: [number, number, number, number, number, number, number][]): InstanceTemplate {
  const planes = Array.from({ length: 4 }, () => new Int32Array(169).fill(-1));
  for (const [cx, cy, p, tx, ty, tp, rot] of chunks) planes[p][cx * 13 + cy] = packChunk({ plane: tp, chunkX: tx, chunkY: ty, rotation: rot });
  return { baseX, baseY, chunks: planes, key: JSON.stringify(chunks) };
}

const rl = (o: Record<string, string>) => new Map(Object.entries(o));
/** A frame: [ms, plane, actors, hits, ?, ui]. */
const frame = (ms: number, plane: number, actors: unknown[][], ui: Record<string, unknown> = {}) => [ms, plane, actors, [], [], ui];

// The crab room of Ahmed's raid: instance base 12016, 8088; template chunks 417, 669..670 plane 2, a quarter turn the other way (3).
const CRAB_INST = instance(12016, 8088, [
  [3, 6, 3, 417, 670, 2, 3],
  [4, 6, 3, 417, 669, 2, 3],
]);

test('rooms: a template chunk names its room as InstanceTemplates does; a raid is an instance from the chambers', () => {
  assert.equal(roomOfChunk(packChunk({ plane: 2, chunkX: 417, chunkY: 670, rotation: 3 })), 'CRABS');
  assert.equal(roomOfChunk(packChunk({ plane: 0, chunkX: 3264 / 8, chunkY: 5312 / 8, rotation: 0 })), 'VANGUARDS');
  assert.equal(roomOfChunk(packChunk({ plane: 1, chunkX: 3264 / 8, chunkY: 5312 / 8, rotation: 0 })), 'MUTTADILES');
  assert.equal(roomOfChunk(packChunk({ plane: 0, chunkX: 400, chunkY: 400, rotation: 0 })), null);
  assert.equal(roomAt(CRAB_INST, 12044, 8140, 3), 'CRABS');
  assert.equal(roomAt(CRAB_INST, 12044, 8140, 0), null);
  assert.ok(isRaid(CRAB_INST));
  assert.ok(!isRaid(instance(3200, 3200, [[0, 0, 0, 400, 400, 0, 0]])));
  assert.ok(!isRaid(null));
});

test('toLocalInstance: a template tile lands where the turned chunk puts it', () => {
  // The four solved crystals of the recording, back from their template tiles.
  const [wx, wy] = fromRegion(13395, 12, 51);
  assert.deepEqual(toInstance(CRAB_INST, wx, wy, 2), [[12044, 8140, 3]]);
  assert.deepEqual(toInstance(CRAB_INST, ...fromRegion(13395, 12, 55), 2), [[12040, 8140, 3]]);
  assert.deepEqual(toInstance(CRAB_INST, ...fromRegion(13395, 9, 42), 2), [[12053, 8137, 3]]);
  assert.deepEqual(toInstance(CRAB_INST, wx, wy, 1), [], 'another plane');
  assert.deepEqual(toInstance(null, wx, wy, 2), []);
});

test('dynamic locs: id, tile, plane and the turn from its config', () => {
  assert.deepEqual(dynamicLocs([29762, 12044, 8140, 3, 458, 'x', 1, 2, 3, 4]), [{ id: 29762, x: 12044, y: 8140, plane: 3, rotation: 3 }]);
  assert.deepEqual(dynamicLocs(null), []);
});

test('Crab Solver: defaults, each crystal until it turns white, the crab tiles in the instance', () => {
  assert.deepEqual(crabSolverSettings(rl({})), { displayColor: true, displayStyle: true, markTiles: true, borderWidth: 2, fillOpacity: 50 });
  assert.equal(crabSolverSettings(rl({ 'crabsolver.markTiles': 'false', 'crabsolver.fillOpacity': '300' })).fillOpacity, 255);
  const frames = [frame(0, 3, []), frame(600, 3, [], { dl: [29762, 12044, 8140, 3, 458] }), frame(1200, 3, []), frame(1800, 3, [], { dl: [] })];
  const tl = crabTimeline(frames);
  assert.equal(tl[0].solved.size, 0);
  assert.ok(tl[2].solved.has('12044,8140,3'), 'carried while the list stands');
  assert.equal(tl[3].solved.size, 0);
  const ids = (i: number) => crystalsNow(CRAB_INST, tl[i]).map((c) => c.id).sort();
  assert.deepEqual(ids(0), [29758, 29759, 29760, 29761]);
  assert.deepEqual(ids(1), [29758, 29759, 29761], 'the magenta one is lit');
  assert.deepEqual(crystalsNow(null, tl[0]), [], 'outside an instance the room is not there');
  // A crystal a recording caught spawning is drawn too.
  assert.deepEqual(crystalsNow(null, crabTimeline([frame(0, 0, [], { dl: [29759, 100, 100, 0, 0] })])[0]), [{ id: 29759, x: 100, y: 100, plane: 0 }]);
  const two = CRAB_TILES.find((t) => t[1] === '2' && t[2] === 13395)!;
  assert.deepEqual(toInstance(CRAB_INST, ...fromRegion(two[2], two[3], two[4]), two[5]), [[12049, 8138, 3]]);
});

test('CoX QoL: Java float percentages, the health colour, its defaults', () => {
  assert.equal(percentOf(-1, -1), 100, 'no bar: -1 / -1');
  assert.equal(percentOf(25, 30), 83);
  assert.equal(percentOf(29, 30), 96);
  assert.equal(percentOf(30, 30), 100);
  assert.equal(hpText(77, 100), '77%');
  assert.equal(hpText(16, 30), '53%');
  assert.equal(hpColour(100), 0xff7deb7d);
  assert.equal(hpColour(0), 0xffff0000);
  const s = coxQolSettings(rl({}));
  assert.equal(s.olmSide, 'CENTER_TILE');
  assert.equal(s.instanceTimer, 'OVERHEAD');
  assert.equal(s.overlayFont, 496);
  assert.equal(s.panelFont, 495);
  assert.equal(coxQolSettings(rl({ 'CoxAdditions.instanceTimer': 'INFOBOX', 'CoxAdditions.panelFontType': 'BOLD' })).panelFont, 496);
});

// A raid lobby: template 3264, 5184 plane 0.
const LOBBY = { it: [3200, 5120, [Array.from({ length: 169 }, (_, i) => (i === 0 ? packChunk({ plane: 0, chunkX: 408, chunkY: 648, rotation: 0 }) : -1))]] };
const me = (x: number, y: number) => ['me', -1, x * 128 + 64, y * 128 + 64, 0, -1, 808, -1, -1, -1, 'me~1', 0, 0];

test('CoX QoL timeline: the instance timer from the party call, vanguards health, Olm rising, the Ice Demon until its pop', () => {
  const chat = (text: string) => ({ chat: [[11, '', text]] });
  const frames = [
    frame(0, 0, [me(3202, 5122)], { ...LOBBY }),
    frame(600, 0, [me(3202, 5122)], chat('Inviting party...')),
    frame(1200, 0, [me(3202, 5122)]),
    frame(1800, 0, [me(3202, 5122)]),
    frame(2400, 0, [me(3202, 5122)]),
    frame(3000, 0, [me(3202, 5122)]),
    frame(3600, 0, [me(3202, 5122)]),
    frame(4200, 0, [me(3202, 5122), ['n1', 7527, 0, 0, 0, -1, -1, -1, 25, 30], ['n2', 7528, 0, 0, 0, -1, -1, -1, -1, -1]], chat('The raid has begun!')),
    frame(4800, 0, [me(3202, 5122), ['n1', 7526, 0, 0, 0, -1, -1, -1, 10, 30], ['n3', 7551, 640, 640, 0, -1, -1, -1, -1, -1], ['n4', 7584, 0, 0, 0, -1, -1, -1, 100, 100]]),
    frame(5400, 0, [me(3202, 5122), ['n3', 7554, 640, 640, 0, -1, -1, -1, -1, -1], ['n4', 7584, 0, 0, 0, -1, -1, -1, 90, 100]], { gfx: [[188, 0, 0, 0, 0]] }),
    frame(6000, 0, [me(3202, 5122)], { it: 0 }),
  ];
  const tl = coxQolTimeline(frames);
  assert.deepEqual(
    tl.map((t) => t.timer),
    [null, 4, 3, 2, 1, 0, 3, null, null, null, null],
  );
  assert.equal(tl[0].room, 'LOBBY');
  assert.ok(tl[0].inRaid);
  assert.deepEqual(tl[7].vangs, { range: 100, mage: -1, melee: 83 });
  assert.deepEqual(tl[8].vangs, { range: 100, mage: -1, melee: 83 }, 'a vanguard underground keeps its last');
  assert.equal(tl[9].vangs, null);
  assert.deepEqual(tl[8].olmTile, [640, 640]);
  assert.equal(tl[9].olmTile, null, 'his head up');
  assert.deepEqual(tl[8].iceDemon, { key: 'n4', ratio: 100, scale: 100 });
  assert.equal(tl[9].iceDemon, null, 'popped');
  assert.ok(!tl[10].inRaid);
  assert.ok(tl[0].solo);
});

test("CoX QoL timeline: a tape begun after the party call counts on from Reel's cxt, as the whole tape does", () => {
  const n = 20;
  const said = 3;
  // The whole tape: the call on tick 3 (its line rides on frame 3, timed at that frame).
  const full = Array.from({ length: n }, (_, i) => frame(i * 600, 0, [me(3202, 5122)], i === 0 ? { ...LOBBY } : i === said ? { chat: [[0, '', 'Inviting party...']] } : undefined));
  // The same from tick 10 on, the line not held: only Reel's fact on the first tick (its frame's time), as a key frame has it.
  const late = full.slice(10).map((f, i) => (i === 0 ? frame(f[0] as number, 0, [me(3202, 5122)], { ...LOBBY, cxt: [said * 600, 1] }) : f));
  const a = coxQolTimeline(full).map((t) => t.timer);
  assert.deepEqual(coxQolTimeline(late).map((t) => t.timer), a.slice(10));
  assert.ok(a.slice(10).every((x) => x != null));
  // Stopped (the raid begun): nothing; no cxt (an older Reel): nothing either.
  assert.ok(coxQolTimeline(late.map((f, i) => (i === 0 ? frame(f[0] as number, 0, [me(3202, 5122)], { ...LOBBY, cxt: [said * 600, 0] }) : f))).every((t) => t.timer == null));
  assert.ok(coxQolTimeline(full.slice(10).map((f, i) => (i === 0 ? frame(f[0] as number, 0, [me(3202, 5122)], { ...LOBBY }) : f))).every((t) => t.timer == null));
});

test('CoX QoL timeline: the Muttadiles keep their last bar while none shows; the big one waits for the small', () => {
  const m = (id: number, key: string, r: number, s: number) => [key, id, 0, 0, 0, -1, -1, -1, r, s];
  const frames = [
    frame(0, 0, [me(3202, 5122), m(7562, 'n1', 20, 30), m(7561, 'n2', 30, 30)], { ...LOBBY }),
    frame(600, 0, [me(3202, 5122), m(7562, 'n1', -1, -1), m(7561, 'n2', 30, 30)]),
    frame(1200, 0, [me(3202, 5122), m(7563, 'n2', 15, 30)]),
  ];
  const tl = coxQolTimeline(frames);
  assert.deepEqual(tl[0].smallMutta, { key: 'n1', ratio: 20, scale: 30 });
  assert.deepEqual(tl[1].smallMutta, { key: 'n1', ratio: 20, scale: 30 });
  assert.equal(tl[1].bigMutta, null);
  assert.deepEqual(tl[2].bigMutta, { key: 'n2', ratio: 15, scale: 30 });
});

test('a titled panel: the title centred over its lines, a line taller', () => {
  const measure = (s: string) => s.length * 6;
  const p = titledPanel('Vanguards', 0xffffafaf, [{ left: 'Range', right: '100' }], 129, 495, measure);
  assert.equal(p.w, 129);
  assert.equal(p.h, 4 + 16 + 16 + 4);
  assert.deepEqual(p.texts[0], { text: 'Vanguards', x: 4 + Math.trunc((121 - 54) / 2), y: 20, colour: 0xffffafaf });
  assert.equal(p.texts[1].y, 36);
});

// A thieving room through the room (winding 0), turned once: the 32-tile cell at template 3296, 5376 plane 0.
const THIEF = instance(
  3200,
  5120,
  [4, 5, 6, 7].flatMap((cx) => [1, 2, 3, 4].map((cy): [number, number, number, number, number, number, number] => [cx, cy, 0, 412 + (4 - cy), 672 + (cx - 4), 0, 1])),
);

test('CoX Thieving: the room found in the instance, chest tiles both ways, the bat sets', () => {
  const room = thievingRoom(THIEF, 0)!;
  assert.deepEqual(room, { baseX: 32, baseY: 39, rot: 1, wind: 0 });
  for (const [rx, ry] of [
    [12, 2],
    [9, 3],
    [26, 18],
  ]) {
    const [sx, sy] = chestScene(room, rx, ry);
    assert.deepEqual(chestRoom(room, sx, sy), [rx, ry]);
  }
  assert.equal(chestNo(0, 12, 2), 1);
  assert.equal(chestNo(0, 0, 0), -1);
  assert.equal(solve(0, 1, 39), 0, 'chest 39 is in the first set');
  assert.equal(solve(0, 1, 99), -1);
  assert.equal(solve(2, 0, 1), -1, 'no layout winds that way');
  assert.equal(palette(0)[0], ((0x50 << 24) | (204 << 16) | (204 << 8) | 10) >>> 0);
  assert.deepEqual(coxAdditionsSettings(rl({})), { highlightBats: true, gumdropFactor: 0, grubRate: 225 });
});

test('CoX Thieving timeline: a bat chest gives the set away; grub chests count for whoever stands at them', () => {
  const room = thievingRoom(THIEF, 0)!;
  const it = { it: [THIEF.baseX, THIEF.baseY, THIEF.chunks.map((c) => [...c])] };
  const at = (no: number) => {
    const l = [[12, 2], [9, 3]][no - 1];
    const [sx, sy] = chestScene(room, l[0], l[1]);
    return [THIEF.baseX + sx, THIEF.baseY + sy];
  };
  const [gx, gy] = at(2);
  const [bx, by] = at(1);
  // The grub chest faces south (turn 0): its taker stands a tile south of it.
  const meAt = me(gx, gy - 1);
  const frames = [
    frame(0, 0, [meAt], { ...it, inv: [20885, 5], pi: { me: '1,0,0,0,dead person' } }),
    frame(600, 0, [meAt], { dl: [29745, gx, gy, 0, 10], inv: [20885, 9] }),
    frame(1200, 0, [meAt], { dl: [29745, gx, gy, 0, 10, 29743, bx, by, 0, 10] }),
  ];
  const tl = thievingTimeline(frames);
  assert.equal(tl[0]!.chests.length, 40, 'ten sets of four');
  assert.equal(tl[1]!.local!.chests, 1);
  assert.equal(tl[1]!.grubs, 4);
  assert.equal(tl[1]!.local!.name, 'dead person');
  assert.ok(tl[1]!.open.has(`${gx},${gy}`));
  assert.equal(tl[1]!.chests.length, 36, 'the set chest 2 is in is ruled out');
  assert.ok(tl[2]!.chests.every((c) => c.set === -1) && tl[2]!.chests.length === 4, 'chest 1 found the bats: its set alone');
  assert.deepEqual(grubLines(tl[2]!, 225), { title: 'Grub count: 4', lines: [{ left: 'dead person', right: '1' }] });
  assert.equal(thievingTimeline([frame(0, 0, [me(10, 10)])])[0], null, 'nowhere near the room');
});
