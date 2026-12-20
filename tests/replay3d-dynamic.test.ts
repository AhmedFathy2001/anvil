import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildTileGfx } from '../src/lib/replay3d/effects';
import { parseDynamicLocs, parseGroundItems, replayNeedsAll } from '../src/lib/replay3d/planner';
import { goneLocKey, goneLocsByTick, groundLocSettled, locCycles, locFrameAt, locOrigin, mapLocHidden, replacedSlots } from '../src/lib/replay3d/three/dynamicLocs';
import { heldApartBudget, heldApartShape, locSlotKey, MAX_ANIMATED_LOCS, MAX_SLOT_LOCS } from '../src/lib/replay3d/three/sceneMesh';
import type { ReplayCache } from '../src/lib/replay3d/cache';

test('objects that came after the map loaded: parsed from the flat list, bad entries dropped', () => {
  // config 10 = type 10, rotation 0; 0x4a = type 10, rotation 1.
  const l = parseDynamicLocs([26185, 3162, 3496, 0, 10, 1, 2, 3, 9, 0, 1530, 3200, 3200, 1, 0x4a, 7]);
  assert.deepEqual(l, [
    { id: 26185, x: 3162, y: 3496, plane: 0, type: 10, rotation: 0 },
    { id: 1530, x: 3200, y: 3200, plane: 1, type: 10, rotation: 1 },
  ]);
  assert.deepEqual(parseDynamicLocs('x'), []);
  assert.equal(parseDynamicLocs(new Array(5 * 600).fill(1)).length, 500);
});

test('ground items parsed; their ids and the locs reach the replay needs', () => {
  assert.deepEqual(parseGroundItems([995, 1000, 3163, 3496, 0, 526, 1.5, 1, 1, 0]), [{ id: 995, qty: 1000, x: 3163, y: 3496, plane: 0 }]);
  const me = ['me', -1, 3162 << 7, 3496 << 7, 0, -1, 808, -1, -1, -1, null, null, 0, null, null, null];
  const needs = replayNeedsAll([[0, 0, [me], [], [], { dl: [26185, 3162, 3496, 0, 10], gi: [995, 5, 3163, 3496, 0], gfx: [[369, 0, 0, 0, 0]] }, 0]] as never, undefined);
  assert.deepEqual(needs.locIds, [26185]);
  assert.deepEqual(needs.objIds, [995]);
  assert.ok(needs.spotAnimIds.includes(369));
});

test('tile graphics: still shots from when they start, as long as their animation', () => {
  const frames = [
    [0, 0, [], [], [], null, 0],
    [600, 0, [], [], [], { gfx: [[369, 1000, 2000, 0, 15], 'bad', [-1, 0, 0, 0, 0]] }, 30],
  ];
  const s = buildTileGfx(frames as unknown[][], [0, 600], () => 30);
  assert.equal(s.length, 1);
  assert.deepEqual([s[0].id, s[0].fromX, s[0].toY, s[0].start, s[0].end, s[0].still], [369, 1000, 2000, 900, 1500, true]);
});

test('tile graphics keep the height the client drew them at (0: on the ground)', () => {
  const frames = [[0, 0, [], [], [], { gfx: [[369, 1000, 2000, -480, 0], [369, 1000, 2000, 0, 0]] }, 0]];
  const s = buildTileGfx(frames as unknown[][], [0], () => 30);
  assert.deepEqual(s.map((g) => g.z), [-480, undefined]);
});

test('a recorded loc stands where RuneLite puts it: the middle tile (rounded down) for sized scenery, its own tile otherwise', () => {
  // A 3x3 at its centre (the pyramids that fall in the Wardens' fight), a 5x3 turned, a wall.
  assert.deepEqual(locOrigin({ x: 13801, y: 13721, type: 10 }, 3, 3), [13800, 13720]);
  assert.deepEqual(locOrigin({ x: 100, y: 200, type: 11 }, 3, 5), [99, 198]);
  assert.deepEqual(locOrigin({ x: 100, y: 200, type: 10 }, 2, 2), [100, 200]);
  // Vasa Nistirio's 4x4 crystal recorded at (15, 56) of its room covers 14..17 by 55..58, under the hitbox NPC centred on (16, 57).
  assert.deepEqual(locOrigin({ x: 15, y: 56, type: 10 }, 4, 4), [14, 55]);
  assert.deepEqual(locOrigin({ x: 100, y: 200, type: 0 }, 3, 3), [100, 200]);
  assert.deepEqual(locOrigin({ x: 100, y: 200, type: 22 }, 3, 3), [100, 200]);
});

test("a loc's animation steps as the client steps a loc's", () => {
  const t = (lengths: number[], frameStep: number) => ({ lengths, frameStep, maxLoops: 99, looping: false });
  // Falls once over 5 frames of 6 cycles, then holds its last frame (frameStep 1).
  const fall = t([6, 6, 6, 6, 6], 1);
  assert.deepEqual([0, 5, 6, 29, 30, 500].map((c) => locFrameAt(fall, c)), [0, 0, 1, 4, 4, 4]);
  // Starts over (frameStep = its length).
  const loop = t([4, 4], 2);
  assert.deepEqual([0, 3, 4, 7, 8, 11, 12].map((c) => locFrameAt(loop, c)), [0, 0, 1, 1, 0, 0, 1]);
  // No frameStep: plays once, then rests in its plain model.
  assert.equal(locFrameAt(t([4, 4], -1), 3), 0);
  assert.equal(locFrameAt(t([4, 4], -1), 8), -1);
});

test('a loc that came mid-play starts its animation then; one there from the start is long into it', () => {
  const tm = { lengths: [6, 6, 6, 6, 6], frameStep: 1, maxLoops: 99, looping: false };
  assert.equal(locCycles(tm, 1000, 1000, false, 1), 0);
  assert.equal(locCycles(tm, 1600, 1000, false, 1), 30);
  assert.ok(locCycles(tm, 0, undefined, false, 1) > 1000);
  // A random start: an offset of its own, within the animation, the same each time.
  const a = locCycles(tm, 1000, 1000, true, 7);
  assert.ok(a >= 0 && a < 30);
  assert.equal(locCycles(tm, 1000, 1000, true, 7), a);
});

test('a loc that comes takes the slot of the map loc of its layer on that tile (a herb patch growing)', () => {
  // Scenery (10, 11, 12..21) shares one slot; a floor decoration (22) and a wall (0..3) have their own.
  assert.equal(locSlotKey(0, 10796, 5484, 10), locSlotKey(0, 10796, 5484, 11));
  assert.notEqual(locSlotKey(0, 10796, 5484, 10), locSlotKey(0, 10796, 5484, 22));
  assert.notEqual(locSlotKey(0, 10796, 5484, 10), locSlotKey(0, 10796, 5484, 0));
  assert.notEqual(locSlotKey(0, 10796, 5484, 10), locSlotKey(1, 10796, 5484, 10));
});

test('a floor decoration that came mid-play settles into its plain model after its one held frame', () => {
  // Xarpus's acid (32744, seq 8067) and an exhumed (32743, seq 8064): one frame of 5 cycles, frameStep 1.
  const held = { lengths: [5], frameStep: 1, maxLoops: 99, looping: false };
  // While it lands: its held frame (the gathered drop); then the splat the real client shows.
  assert.deepEqual([0, 3, 4, 5, 60].map((c) => groundLocSettled(22, held, c)), [false, false, false, true, true]);
  // Scenery and walls keep holding (the recorder keeps their animations, `la`); longer seqs are untouched.
  assert.equal(groundLocSettled(10, held, 60), false);
  assert.equal(groundLocSettled(22, { lengths: [5, 5], frameStep: 1, maxLoops: 99, looping: false }, 60), false);
  assert.equal(groundLocSettled(22, { lengths: [5], frameStep: -1, maxLoops: 99, looping: false }, 60), false);
});

// A player-owned house from Ahmed's live stream on beta (stream 7, 2026-12-14), as decoded: the house's own
// walls (56157, shape 0) the server put in the template's window slots (13830) once the house loaded, and a
// map loc recorded as gone (dr).
const HOUSE_DL = [56157, 13983, 7197, 0, 384, 56157, 13976, 7197, 0, 256];
const HOUSE_DR = [13830, 13981, 7199, 0, 320];
const oneByOne = { locTypes: { load: () => ({ sizeX: 1, sizeY: 1 }) } } as unknown as ReplayCache;

test('house walls: a recorded wall takes the template window\'s slot, and a map loc that went leaves its own', () => {
  const frames = [
    [0, 0, [], [], [], { dl: HOUSE_DL }],
    [600, 0, [], [], [], { dr: HOUSE_DR }],
  ];
  const slots = replacedSlots(oneByOne, frames);
  assert.ok(slots.has(locSlotKey(0, 13983, 7197, 0)), 'the wall slot a recorded wall takes');
  assert.ok(slots.has(locSlotKey(0, 13981, 7199, 0)), 'the wall slot a map loc left');
  assert.equal(slots.size, 3);
  // Walls, scenery and floor decorations are held apart; wall decorations stay merged.
  assert.deepEqual([0, 1, 2, 3, 4, 8, 9, 10, 11, 22].map(heldApartShape), [true, true, true, true, false, false, true, true, true, true]);
});

test('map locs gone (dr): hidden only while that same loc is the map\'s there; a recorded loc hides any', () => {
  const frames = [
    [0, 0, [], [], [], { dl: HOUSE_DL }],
    [600, 0, [], [], [], null],
    [1200, 0, [], [], [], { dr: HOUSE_DR }],
    [1800, 0, [], [], [], { dr: [] }],
  ];
  const gone = goneLocsByTick(oneByOne, frames);
  assert.equal(gone[0].size, 0, 'none before any dr (older recordings: none ever)');
  assert.equal(gone[1], gone[0], 'the same set while unchanged');
  const slot = locSlotKey(0, 13981, 7199, 0);
  assert.ok(gone[2].has(goneLocKey(slot, 13830)));
  const window = { slot, entity: { id: 13830 } } as Parameters<typeof mapLocHidden>[0];
  const other = { slot, entity: { id: 56155 } } as Parameters<typeof mapLocHidden>[0];
  assert.equal(mapLocHidden(window, undefined, gone[2]), true, 'the template window that went is hidden');
  assert.equal(mapLocHidden(other, undefined, gone[2]), false, 'another loc in that slot stays');
  assert.equal(mapLocHidden(window, undefined, gone[3]), false, 'back once dr no longer lists it');
  const taken = new Set([locSlotKey(0, 13983, 7197, 0)]);
  assert.equal(mapLocHidden({ slot: locSlotKey(0, 13983, 7197, 0), entity: { id: 13830 } } as Parameters<typeof mapLocHidden>[0], taken), true, 'a recorded wall hides the template window under it');
  assert.equal(mapLocHidden({ entity: { id: 13830 } } as Parameters<typeof mapLocHidden>[0], taken, gone[2]), false, 'not held apart: never hidden');
});

// The Wardens' P3 floor in ToA (Ahmed's beta session 37, 2026-12-19), as decoded: the first tiles to crumble,
// the map's floor (45646/45647, shape 22) recorded as gone (dr) and the crumbling Void (45730) put in each slot.
const WARDENS_DR = [45646, 14048, 12077, 1, 406, 45646, 14049, 12077, 1, 406, 45647, 14051, 12077, 1, 406, 45646, 14053, 12077, 1, 406, 45646, 14055, 12077, 1, 406, 45646, 14041, 12077, 1, 406, 45646, 14039, 12077, 1, 406];
const WARDENS_DL = [45730, 14048, 12077, 1, 342, 45730, 14049, 12077, 1, 342, 45730, 14051, 12077, 1, 342, 45730, 14053, 12077, 1, 342, 45730, 14055, 12077, 1, 342, 45730, 14041, 12077, 1, 342, 45730, 14039, 12077, 1, 342];

test("a floor a boss breaks is held apart whole, however many animated locs the map has (the Wardens' P3 floor)", () => {
  const frames = [
    [0, 1, [], [], [], { dl: [] }],
    [600, 1, [], [], [], { dl: WARDENS_DL, dr: WARDENS_DR }],
  ];
  const slots = replacedSlots(oneByOne, frames);
  assert.equal(slots.size, 7, 'each crumbling tile is one floor decoration slot, taken and left');
  assert.ok(slots.has(locSlotKey(1, 14048, 12077, 22)));
  // The arena's map as the build reaches it: ~345 animated locs first, then the ~140 floor tiles that crumble
  // by the end of the fight (one shared budget of 400 left 86 of them merged: never hidden, the floor half there).
  const take = heldApartBudget();
  let animated = 0;
  for (let i = 0; i < 345; i++) if (take(false)) animated++;
  let floor = 0;
  for (let i = 0; i < 141; i++) if (take(true)) floor++;
  assert.equal(animated, 345);
  assert.equal(floor, 141, 'every floor slot held apart, so every one can be hidden as it goes');
  // Each kind still has its bound.
  for (let i = 0; i < 1000; i++) take(false);
  assert.equal(take(false), false, `animated locs past ${MAX_ANIMATED_LOCS} rest in the mesh`);
  assert.equal(take(true), true, 'the animated budget spent does not stop a slot loc');
  for (let i = 0; i < MAX_SLOT_LOCS; i++) take(true);
  assert.equal(take(true), false, `slot locs bounded at ${MAX_SLOT_LOCS}`);
});
