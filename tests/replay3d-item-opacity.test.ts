// Live stream parity (stream 13, 2026-12-18): the collection log showed every item as obtained. The client fades the
// items not yet obtained by the item widget's own opacity (the clog script sets it); Reel never recorded an item's
// opacity and the site drew every item opaque. Newer Reel sends it as an additive last element when it isn't 0.
//
// Run: npx tsx --test tests/replay3d-item-opacity.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseUiItems } from '../src/lib/replay3d/hud/state.ts';
import { drawItem } from '../src/lib/replay3d/hud/draw.ts';
import { Surface } from '../src/lib/replay3d/hud/surface.ts';

test('an item: its opacity read from the end (7 or 11 long), the clip where it was; older lengths opaque', () => {
  const [a, b, c, d, e] = parseUiItems([
    [2, 10, 20, 20997, 1, 2],
    [2, 10, 20, 20997, 1, 2, 175],
    [2, 10, 20, 20997, 1, 2, 4, 370, 92, 572],
    [2, 10, 20, 20997, 1, 2, 4, 370, 92, 572, 175],
    [2, 10, 20, 20997, 1],
  ]);
  assert.deepEqual(a, { k: 'item', x: 10, y: 20, id: 20997, qty: 1, qmode: 2 });
  assert.deepEqual(b, { k: 'item', x: 10, y: 20, id: 20997, qty: 1, qmode: 2, opacity: 175 });
  assert.deepEqual(c, { k: 'item', x: 10, y: 20, id: 20997, qty: 1, qmode: 2, rows: [4, 370], cols: [92, 572] });
  assert.deepEqual(d, { k: 'item', x: 10, y: 20, id: 20997, qty: 1, qmode: 2, rows: [4, 370], cols: [92, 572], opacity: 175 });
  assert.deepEqual(e, { k: 'item', x: 10, y: 20, id: 20997, qty: 1 });
});

const assets = (placeholder = false) => ({
  icon: () => ({ width: 2, height: 2, pixels: new Int32Array(4).fill(0xff0000) }),
  placeholder: () => placeholder,
  showsStack: () => false,
  stackable: () => false,
  font: () => null,
});

test('an item drawn at its opacity: faded as the client fades it, opaque without one', () => {
  const alphaAt = (opacity: number | undefined, placeholder = false) => {
    const sf = new Surface(4, 4);
    drawItem(sf, assets(placeholder) as never, { id: 20997, qty: 1 }, 0, 0, 2, opacity);
    return sf.data[3];
  };
  assert.equal(alphaAt(undefined), 255);
  assert.equal(alphaAt(0), 255);
  assert.equal(alphaAt(175), 80);
  assert.equal(alphaAt(255), 0, 'wholly clear: not drawn');
  // A bank placeholder (already drawn faded) fades further by its widget's opacity.
  assert.equal(alphaAt(0, true), 128);
  assert.equal(alphaAt(128, true), 64);
});
