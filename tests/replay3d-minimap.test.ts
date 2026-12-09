// Run: npx tsx --test tests/replay3d-minimap.test.ts (pure: no database, no cache, no WebGL).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeMapElementSprite, destinationsByTick, DOT, groundItemTilesByTick, lookTeam, mapIconSpots, playerDot } from '../src/lib/replay3d/hud/minimap.ts';
import { minimapOffset } from '../src/lib/replay3d/hud/modern.ts';
import { EQUIPMENT_SLOTS, ITEM_OFFSET } from '../src/lib/replay3d/planner.ts';

const bytes = (...b: number[]) => new Int8Array(b);

test('map elements: the icon sprite is found past the other opcodes', () => {
  // op19 category 4·25, op1 sprite 1448 (big smart as a short), op8 1, op7 flags 3, end.
  assert.equal(decodeMapElementSprite(bytes(19, 4, 25, 1, 0x05, 0xa8, 8, 1, 7, 3, 0)), 1448);
  // A name first (op3, a 0-terminated string), then the sprite.
  assert.equal(decodeMapElementSprite(bytes(3, 66, 97, 110, 107, 0, 1, 0x05, 0xbc, 0)), 1468);
  // No sprite: -1. An opcode the layout doesn't have: what was read so far.
  assert.equal(decodeMapElementSprite(bytes(3, 65, 0, 6, 1, 0)), -1);
  assert.equal(decodeMapElementSprite(bytes(1, 0x05, 0xa8, 99, 1, 2, 3)), 1448);
  // A polygon (op15): 2 points, an int, 1 int, 2 bytes, then the sprite.
  assert.equal(decodeMapElementSprite(bytes(15, 2, 0, 1, 0, 2, 0, 3, 0, 4, 0, 0, 0, 9, 1, 0, 0, 0, 7, 5, 6, 1, 0x05, 0xa9, 0)), 1449);
});

test('map icons: floor decorations whose loc names a map element', () => {
  const tags = new Map<string, bigint>([
    ['0,2,3', BigInt(10) << BigInt(17)],
    ['0,4,4', BigInt(11) << BigInt(17)],
    ['1,2,3', BigInt(10) << BigInt(17)],
  ]);
  const scene = { sizeX: 8, sizeY: 8, getFloorDecorationTag: (l: number, x: number, y: number) => tags.get(`${l},${x},${y}`) ?? BigInt(0) };
  const spots = mapIconSpots(scene, 0, (id) => (id === 10 ? 58 : -1));
  assert.deepEqual(spots, [{ tileX: 2, tileY: 3, element: 58 }]);
  assert.equal(mapIconSpots(scene, 1, (id) => (id === 10 ? 58 : -1)).length, 1, 'each plane its own');
});

test('minimap: things turn with the camera the client way', () => {
  const near = (a: [number, number], b: [number, number]) => assert.ok(Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6, `${a} vs ${b}`);
  // Facing north (yaw 0): north is up, east is right.
  near(minimapOffset(0, 8, 0), [0, -8]);
  near(minimapOffset(8, 0, 0), [8, 0]);
  // Facing east (yaw 1536: the camera's turn west of north is negative): east is up.
  near(minimapOffset(8, 0, 1536), [0, -8]);
  // Facing south (yaw 1024): north is down.
  near(minimapOffset(0, 8, 1024), [0, 8]);
});

test('ground items: one dot a tile, carried until the next update', () => {
  const frames = [
    [0, 0, [], [], [], { gi: [995, 10, 3200, 3200, 0, 526, 1, 3200, 3200, 0, 526, 1, 3201, 3200, 1] }],
    [600, 0, [], [], [], null],
    [1200, 0, [], [], [], { gi: [] }],
  ];
  const t = groundItemTilesByTick(frames);
  assert.deepEqual(t[0], [
    { x: 3200, y: 3200, plane: 0 },
    { x: 3201, y: 3200, plane: 1 },
  ]);
  assert.equal(t[1], t[0]);
  assert.deepEqual(t[2], []);
});

test('the walk-to flag: from `tl`, gone when it says -1, none in older recordings', () => {
  const frames = [
    [0, 0, [], [], [], { tl: [(3205 << 16) | 3210, -1] }],
    [600, 0, [], [], [], {}],
    [1200, 0, [], [], [], { tl: [-1, (3200 << 16) | 3200] }],
  ];
  assert.deepEqual(destinationsByTick(frames), [{ x: 3205, y: 3210 }, { x: 3205, y: 3210 }, null]);
  assert.deepEqual(destinationsByTick([[0, 0, [], [], [], null]]), [null]);
});

test('player dots: blue for our team cape, else white', () => {
  const look = (cape: number) => {
    const eq = new Array(EQUIPMENT_SLOTS).fill(0);
    eq[1] = cape;
    return [...eq, 0, 0, 0, 0, 0, 0];
  };
  const teamOf = (id: number) => (id === 4315 ? 1 : 0);
  assert.equal(lookTeam(look(ITEM_OFFSET + 4315), teamOf), 1);
  assert.equal(lookTeam(look(ITEM_OFFSET + 1007), teamOf), 0);
  assert.equal(lookTeam(look(0), teamOf), 0, 'no cape');
  assert.equal(lookTeam(null, teamOf), 0);
  assert.equal(playerDot(1, 1), DOT.TEAM);
  assert.equal(playerDot(1, 2), DOT.PLAYER);
  assert.equal(playerDot(0, 0), DOT.PLAYER, 'no team is nobody’s team');
});
