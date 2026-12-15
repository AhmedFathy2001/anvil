// Run: npx tsx --test tests/replay3d-free-hud.test.ts (the interface's mouse rules with the viewer's own camera).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { EMPTY_HUD, hudTimeline, parseInteract } from '../src/lib/replay3d/hud/state.ts';
import { HudAssets, hudFrame, onInterfaceAt, renderHudRegions, shownMouse } from '../src/lib/replay3d/hud/draw.ts';
import { interactRegions } from '../src/lib/replay3d/hud/interact.ts';

const frame = (ms: number, ui: Record<string, unknown> | null) => [ms, 0, [], [], [], ui, 0];
// A stand-in font: every glyph 6 wide, nothing drawn.
const font = { taggedWidth: (t: string) => t.length * 6, drawTagged: () => undefined };
const assets = { font: () => font, icon: () => ({ width: 36, height: 32, pixels: new Int32Array(36 * 32).fill(0xff0000) }), selectedIcon: () => undefined, frames: () => null };
// The interface: the right-hand 200 pixels of an 800 x 600 canvas.
const onInterface = (x: number) => x >= 600;
const state = { ...EMPTY_HUD, ui: { canvas: [800, 600] as const, order: [] } };
const world = (x: number, y: number, free: boolean) => ({ map: null, me: null, yaw: 0, dots: [], pointer: { x, y, crosses: [], free } });

test('free camera: the mouse is kept over the interface and left out over the scene', () => {
  const f = { state, xp: [] };
  assert.equal(shownMouse({ world: world(300, 300, true), onInterface } as never, f as never), null);
  assert.deepEqual(shownMouse({ world: world(700, 300, true), onInterface } as never, f as never), world(700, 300, true).pointer);
  // The player's own camera: always.
  assert.ok(shownMouse({ world: world(300, 300, false), onInterface } as never, f as never));
});

test('free camera: the mouseover text and a menu opened over the scene go; over the interface they stay', () => {
  const hover = parseInteract([0, 3, ['Attack', 'Tekton', 'Walk here', ''], 0, 0])!;
  const regions = (x: number, free: boolean, ix = hover) => interactRegions({ state, xp: [], interact: ix } as never, { assets, world: world(x, 300, free), onInterface } as never);
  assert.equal(regions(300, false).length, 1, 'recorded camera: the text');
  assert.equal(regions(300, true).length, 0, 'free over the scene: none');
  assert.equal(regions(700, true).length, 1, 'free over the interface: the text');
  const sceneMenu = parseInteract([[250, 280], 2, ['Attack', 'Tekton', 'Cancel', ''], 0, 0])!;
  const panelMenu = parseInteract([[650, 280], 2, ['Drink', 'Potion', 'Cancel', ''], 0, 0])!;
  assert.equal(regions(300, false, sceneMenu).length, 1);
  assert.equal(regions(300, true, sceneMenu).length, 0);
  assert.equal(regions(700, true, panelMenu).length, 1);
});

test('the fixed client: off its game view is the interface', () => {
  const f = { state: { ...EMPTY_HUD, ui: { canvas: [765, 503] as const, order: [] } }, xp: [] };
  assert.equal(onInterfaceAt({} as never, f as never, 100, 100), false);
  assert.equal(onInterfaceAt({} as never, f as never, 600, 100), true);
  assert.equal(onInterfaceAt({} as never, f as never, 100, 400), true);
});

test('click crosses are drawn under the interface, the mouse over it', () => {
  const st = hudTimeline([frame(0, { cv: [60, 40], wo: [12], w12: [[3, 0, 0, 60, 40, 0xff0000, 0, 1]] })]);
  const a = new HudAssets({ store: { holds: () => false } } as never);
  const cross = { canvasWidth: 16, canvasHeight: 16, width: 16, height: 16, offsetX: 0, offsetY: 0, rgba: new Uint8ClampedArray(16 * 16 * 4).fill(255) };
  (a as unknown as { frames: unknown }).frames = () => Array(8).fill(cross);
  const layout = { width: 60, height: 40, scale: 1, tab: 'inventory' as const, assets: a, place: { x: 0, y: 0 }, world: { map: null, me: null, yaw: 0, dots: [], pointer: { x: 30, y: 20, crosses: [{ x: 30, y: 20, red: true, age: 0 }] } } };
  const regions = renderHudRegions(hudFrame(st, 0), layout, 0);
  const crossAt = regions.findIndex((r) => r.surface.width === 16 && r.x === 22);
  const boxAt = regions.findIndex((r) => r.surface.width === 60);
  assert.ok(crossAt >= 0 && boxAt >= 0, 'both drawn');
  assert.ok(crossAt < boxAt, 'the cross first, under the interface');
  assert.equal(regions.length - 1 > boxAt, true, 'the mouse last');
});

test("the viewer's own camera: the chatbox's recorded button row counts as interface, open or closed (the mouse tooltip shows over a tab)", () => {
  const row = { k: 'sprite', x: 0, y: 503, w: 519, h: 36, sprite: 1018, opacity: 0 };
  const f = { state: { ...state, ui: { canvas: [914, 539] as const, order: [] }, side: new Map([[162, [row]]]) } };
  const layout = { world: world(95, 520, true), recordedModern: null };
  assert.equal(onInterfaceAt(layout as never, f as never, 95, 520), true);
  assert.deepEqual(shownMouse(layout as never, f as never), world(95, 520, true).pointer);
  assert.equal(onInterfaceAt(layout as never, f as never, 95, 400), false);
});
