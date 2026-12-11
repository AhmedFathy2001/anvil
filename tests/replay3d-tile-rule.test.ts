import assert from 'node:assert/strict';
import { test } from 'node:test';

import { tileHiddenActors } from '../src/lib/replay3d/tileRule';

const at = (tx: number, ty: number, dx = 64, dy = 64) => ({ x: (tx << 7) + dx, y: (ty << 7) + dy });
const npcs: Record<number, { priority: boolean; size: number }> = { 1: { priority: false, size: 1 }, 2: { priority: true, size: 1 }, 3: { priority: false, size: 3 } };
const info = (id: number) => npcs[id] ?? null;

test('tile rule: one player a tile when several stand still on it, the local player first', () => {
  const hidden = tileHiddenActors(
    [
      { key: 'p9', npcId: -1, ...at(10, 10) },
      { key: 'p3', npcId: -1, ...at(10, 10) },
      { key: 'me', npcId: -1, ...at(10, 10) },
      { key: 'p4', npcId: -1, ...at(11, 10) },
      { key: 'p5', npcId: -1, ...at(11, 10) },
    ],
    info,
  );
  assert.deepEqual([...hidden].sort(), ['p3', 'p5', 'p9']);
});

test('tile rule: actors between tiles are always drawn and take no tile', () => {
  const hidden = tileHiddenActors(
    [
      { key: 'me', npcId: -1, ...at(10, 10, 80, 64) },
      { key: 'p3', npcId: -1, ...at(10, 10) },
      { key: 'p4', npcId: -1, ...at(10, 10, 64, 20) },
    ],
    info,
  );
  assert.deepEqual([...hidden], []);
});

test('tile rule: priority npcs before other players, other npcs after; big npcs never take part', () => {
  const hidden = tileHiddenActors(
    [
      { key: 'p3', npcId: -1, ...at(5, 5) },
      { key: 'n7', npcId: 2, ...at(5, 5) },
      { key: 'n8', npcId: 1, ...at(6, 6) },
      { key: 'p4', npcId: -1, ...at(6, 6) },
      { key: 'n9', npcId: 3, ...at(6, 6) },
    ],
    info,
  );
  assert.deepEqual([...hidden].sort(), ['n8', 'p3']);
});

test('tile rule: positions a hair off whole units (blended) still stand on the centre, so the same actor stays hidden every frame', () => {
  // Session 8: me and p1277 stood on one tile; our blended position for me read 698431.9999999999 on some
  // frames, so me let the tile go and p1277 showed, then hid again, many times a second.
  const tile = (x: number, y: number) => {
    const hidden = tileHiddenActors(
      [
        { key: 'me', npcId: -1, x, y },
        { key: 'p1277', npcId: -1, x: 1378240, y: 698432 },
      ],
      info,
    );
    return [...hidden];
  };
  assert.deepEqual(tile(1378240, 698432), ['p1277']);
  assert.deepEqual(tile(1378239.9999999998, 698431.9999999999), ['p1277']);
  assert.deepEqual(tile(1378240.0000000002, 698432.0000000001), ['p1277']);
  // Walking (well off the centre): nothing taken.
  assert.deepEqual(tile(1378240, 698420), []);
});
