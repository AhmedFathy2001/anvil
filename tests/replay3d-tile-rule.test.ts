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
