// Run: npx tsx --test tests/replay3d-pin-screen.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { HudAssets, renderHudRegions } from '../src/lib/replay3d/hud/draw.ts';
import { hudShowsPin } from '../src/lib/replay3d/hud/plan.ts';
import { modalRect, PIN_FRAME_SPRITES, PIN_GROUP, pinItems, pinScreen } from '../src/lib/replay3d/hud/pinScreen.ts';
import { applyHudPatch, EMPTY_HUD, spliceLists } from '../src/lib/replay3d/hud/state.ts';
import type { Widget } from '../src/lib/replay3d/hud/widgets.ts';

const widget = (group: number, file: number, o: Partial<Widget>): Widget => ({
  id: (group << 16) | file,
  type: 0,
  contentType: 0,
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  widthMode: 0,
  heightMode: 0,
  xMode: 0,
  yMode: 0,
  parent: -1,
  hidden: false,
  sprite: -1,
  tiled: false,
  opacity: 0,
  border: 0,
  shadow: 0,
  flipV: false,
  flipH: false,
  font: -1,
  text: '',
  lineHeight: 0,
  xAlign: 0,
  yAlign: 0,
  textShadow: false,
  color: 0,
  filled: false,
  ...o,
});
const set = (...ws: Widget[]) => new Map(ws.map((w) => [w.id, w]));
const child = (file: number, o: Partial<Widget>) => widget(PIN_GROUP, file, { parent: PIN_GROUP << 16, ...o });

// A PIN interface: a centred root, a button (layer + sprite), a digit and a title a script would write,
// a static label, and a hidden layer with text in it.
const PIN = set(
  widget(PIN_GROUP, 0, { width: 488, height: 305, xMode: 1, yMode: 1 }),
  child(1, { type: 0, x: 20, y: 80, width: 64, height: 64 }),
  widget(PIN_GROUP, 2, { type: 5, parent: (PIN_GROUP << 16) | 1, width: 64, height: 64, sprite: 446 }),
  widget(PIN_GROUP, 3, { type: 4, parent: (PIN_GROUP << 16) | 1, width: 64, height: 64, font: 496, text: '7' }),
  child(4, { type: 4, x: 300, y: 240, width: 158, height: 25, font: 497, text: 'Exit', color: 0xff0000 }),
  child(5, { type: 0, hidden: true, width: 100, height: 20 }),
  widget(PIN_GROUP, 6, { type: 4, parent: (PIN_GROUP << 16) | 5, width: 100, height: 20, font: 497, text: "I don't know it." }),
);
// A top level with the main modal centred in a smaller area.
const TOP = set(widget(161, 0, { width: 698, height: 374 }), widget(161, 1, { parent: 161 << 16, width: 512, height: 334, xMode: 1, yMode: 1 }));

test('the main modal is where the top level lays its 512x334 layer', () => {
  assert.deepEqual(modalRect(TOP, [914, 539]), { x: 93, y: 20, w: 512, h: 334 });
});

test('the PIN draws from its own layout: sprites and static text, never a digit, nothing hidden', () => {
  const items = pinItems(PIN, { x: 93, y: 20, w: 512, h: 334 });
  // The root centred in the modal: 93 + (512 - 488) / 2, 20 + (334 - 305) / 2.
  // The steelborder frame (the layout's script draws it) comes first, then the layout's own sprites.
  const frame: number[] = Object.values(PIN_FRAME_SPRITES).flat();
  const sprite = items.find((i) => i.k === 'sprite' && !frame.includes((i as { sprite: number }).sprite))!;
  assert.deepEqual([sprite.x, sprite.y], [93 + 12 + 20, 20 + 14 + 80]);
  const texts = items.filter((i) => i.k === 'text').map((i) => (i as { text: string }).text);
  assert.deepEqual(texts, ['Exit']);
});

test('the PIN screen falls back to the canvas centre without the top level, and to nothing without its layout', () => {
  const cache = { interfaceWidgets: (g: number) => (g === PIN_GROUP ? PIN : (() => { throw new Error('missing'); })()) };
  const items = pinScreen(cache as never, [161], [914, 539])!;
  assert.ok(items.length > 0);
  assert.equal(pinScreen({ interfaceWidgets: () => { throw new Error('missing'); } } as never, [161], [914, 539]), null);
});

test('the recording says only open or not: kept across ticks, between ticks too', () => {
  const open = applyHudPatch(EMPTY_HUD, { pin: true } as never);
  assert.equal(open.pin, true);
  assert.equal(applyHudPatch(open, { pray: 0 }).pin, true, 'carried over');
  assert.equal(applyHudPatch(open, { pin: false } as never).pin, false);
  assert.deepEqual(spliceLists(new Map(), { pin: false }), { pin: false });
  assert.equal(hudShowsPin([[0, 0, [], [], [], { pin: false }]]), false);
  assert.equal(hudShowsPin([[0, 0, [], [], [], { wf: [[5, { pin: true }]] }]]), true);
});

test('while the PIN is open it is drawn over the interface, with no cursor or menu', () => {
  const st = applyHudPatch(EMPTY_HUD, { w161: [[3, 0, 0, 4, 4, 0xff0000, 0, 1]], wo: [161], cv: [914, 539], pin: true } as never);
  const cache = { store: { holds: () => false }, interfaceWidgets: (g: number) => (g === PIN_GROUP ? PIN : TOP) };
  const assets = new HudAssets(cache as never);
  const regions = renderHudRegions({ state: st, xp: [] }, { width: 914, height: 539, scale: 1, tab: 'inventory', assets, place: { x: 0, y: 0 } }, 0);
  // The layer now reaches the PIN's Exit text (no glyphs here: the layer's box grows to hold it).
  const layer = regions.find((r) => r.x === 0 && r.y === 0)!;
  assert.ok(layer.surface.width > 4, 'the PIN is in the drawn layer');
  const closed = renderHudRegions({ state: applyHudPatch(st, { pin: false } as never), xp: [] }, { width: 914, height: 539, scale: 1, tab: 'inventory', assets, place: { x: 0, y: 0 } }, 0);
  assert.equal(closed.find((r) => r.x === 0 && r.y === 0)!.surface.width, 4, 'closed: just the interface');
});
