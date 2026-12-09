import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyHudPatch, EMPTY_HUD, parseSide } from '../src/lib/replay3d/hud/state.ts';

test('side tabs: sprites, text, items and boxes per interface, as the plugin records them', () => {
  const side = parseSide([
    [218, [[0, 10, 12, 24, 24, 15, 0], [1, 0, 240, 190, 20, 495, 0xff981f, 1, 1, 1, 'Magic'], [3, 0, 0, 5, 5, 0xff0000, 128, 1]]],
    [149, [[2, 16, 8, 6685, 1]]],
    ['junk'],
  ])!;
  assert.deepEqual([...side.keys()], [218, 149]);
  assert.deepEqual(side.get(218)![0], { k: 'sprite', x: 10, y: 12, w: 24, h: 24, sprite: 15, opacity: 0 });
  assert.equal((side.get(218)![1] as { text: string }).text, 'Magic');
  assert.deepEqual(side.get(149)![0], { k: 'item', x: 16, y: 8, id: 6685, qty: 1 });
});

test('side tabs carry over ticks without a change', () => {
  const a = applyHudPatch(EMPTY_HUD, { side: [[320, [[0, 1, 1, 62, 30, 174, 0]]]] } as never);
  const b = applyHudPatch(a, { pray: 0 });
  assert.equal(b.side, a.side);
});

test('side tabs: once recorded, an empty list means the panel was closed', () => {
  assert.equal(EMPTY_HUD.sideSeen, false, 'older recordings: no say, the panel shows');
  const open = applyHudPatch(EMPTY_HUD, { side: [[149, [[2, 16, 8, 6685, 1]]]] } as never);
  const closed = applyHudPatch(open, { side: [] } as never);
  assert.equal(closed.sideSeen, true);
  assert.equal(closed.side.size, 0);
  assert.equal(applyHudPatch(closed, { pray: 0 }).sideSeen, true);
});
