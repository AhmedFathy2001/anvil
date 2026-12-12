import { test } from 'node:test';
import assert from 'node:assert/strict';

import { boxOfAspect, CLASSIC_CLIENT, clientFrame, clientSize, fitClient, viewportIn } from '../src/lib/replay3d/clientFrame.ts';
import { fitHud, hudRects } from '../src/lib/replay3d/hud/draw.ts';

const frame = (ui: unknown) => [0, 0, [], [], [], ui];

test('the client is the canvas the recording carries, else its game view, else the fixed client', () => {
  assert.deepEqual(clientSize([frame(null), frame({ cv: [914, 539, 200, 2287, 80] }), frame({ cv: [1000, 600] })]), [914, 539]);
  assert.deepEqual(clientSize([frame({ cam: [0, 300, 400, 1200, 700] })]), [1200, 700]);
  assert.deepEqual(clientSize([frame({})]), CLASSIC_CLIENT);
  assert.deepEqual(clientSize([frame({ cv: [99999, 99999] })]), [3840, 2160], 'kept sane');
});

test('the game view: the whole canvas when resizable, the fixed client’s spot in fixed mode', () => {
  assert.deepEqual(viewportIn([914, 539], { width: 914, height: 539 }), { x: 0, y: 0, w: 914, h: 539 });
  assert.deepEqual(viewportIn([765, 503], { width: 512, height: 334 }), { x: 4, y: 4, w: 512, h: 334 });
});

test('fitted whole and centred, whatever the shape it is shown in', () => {
  // Wide: bars left and right.
  assert.deepEqual(fitClient(1828, 539, [914, 539]), { scale: 1, x: 457, y: 0 });
  // Narrow (the side panel squeezed): bars above and below, the same picture smaller.
  const narrow = fitClient(457, 1000, [914, 539]);
  assert.equal(narrow.scale, 0.5);
  assert.equal(narrow.x, 0);
  assert.equal(narrow.y, (1000 - 269.5) / 2);
  // In whole output pixels for an export, its game view inside.
  const f = clientFrame(1080, 1920, [914, 539], { x: 0, y: 0, w: 914, h: 539 });
  assert.equal(f.frame.w, 1080);
  assert.ok(Math.abs(f.frame.h - 539 * (1080 / 914)) <= 1);
  assert.deepEqual(f.view, f.frame);
  assert.deepEqual(boxOfAspect(1600, 900, 9 / 16), { x: (1600 - 506.25) / 2, y: 0, w: 506.25, h: 900 });
});

test('the interface keeps its recorded places on the fitted client: nothing hangs from the viewer’s edges', () => {
  const wide = { ...fitHud(1828, 539, [914, 539]) };
  const square = { ...fitHud(914, 914, [914, 539]) };
  const a = hudRects(wide).panel;
  const b = hudRects(square).panel;
  // The panel sits against the client's right edge, not the viewer's.
  assert.equal(a.x, 457 + 914 - 242);
  assert.equal(b.x, 914 - 242);
  assert.equal(b.y, Math.round((914 - 539) / 2 + 539 - (37 + 261 + 37)));
});

test('the canvas at each tick follows a window resized mid-recording', async () => {
  const { canvasesByTick } = await import('../src/lib/replay3d/clientFrame.ts');
  const f = (ui: Record<string, unknown> | null) => [0, 0, [], [], [], ui, 0];
  const sizes = canvasesByTick([f({ cv: [914, 539, 200, 2287] }), f(null), f({ cv: [457, 270, 200, 1143] }), f({}), f(null)]);
  assert.deepEqual(sizes, [[914, 539], [914, 539], [457, 270], [457, 270], [457, 270]]);
  // Before the first recorded canvas: the first.
  assert.deepEqual(canvasesByTick([f(null), f({ cv: [800, 600] })])[0], [800, 600]);
});
