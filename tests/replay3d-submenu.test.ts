// Run: npx tsx --test tests/replay3d-submenu.test.ts (right-click sub-menus: "Teleport" and its second box).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { EMPTY_HUD, parseInteract } from '../src/lib/replay3d/hud/state.ts';
import { interactRegions, subMenuBox } from '../src/lib/replay3d/hud/interact.ts';
import { sanitizeLive } from '../src/lib/replay3d/privacy.ts';

// A stand-in font: every glyph 6 wide; it records each text drawn and its colour.
const drawnText: [string, number][] = [];
const font = { taggedWidth: (t: string) => t.length * 6, drawTagged: (_s: unknown, t: string, _x: number, _y: number, c: number) => void drawnText.push([t, c]) };
const assets = { font: () => font, icon: () => undefined, selectedIcon: () => undefined };
const state = { ...EMPTY_HUD, ui: { canvas: [800, 600] as const, order: [] } };
const pointer = (x: number, y: number) => ({ map: null, me: null, yaw: 0, dots: [], pointer: { x, y, crosses: [], free: false } });
const regions = (ix: unknown, x: number, y: number) => interactRegions({ state, xp: [], interact: ix } as never, { assets, world: pointer(x, y) } as never);

const MENU = ['Wear', '<col=ff9040>Giantsoul amulet', 'Teleport', '<col=ff9040>Giantsoul amulet', 'Cancel', ''];
const SUB = ['Bryophyta', '', 'Obor', '', 'Branda and Eldric', ''];
// The menu at (200, 100), the client 250 wide; row 1 (Teleport) opens one, showing in the client box at (450, 130).
const withSub = (open: unknown) => parseInteract([[200, 100], 3, MENU, 0, 0, 0, [250, [1], open]])!;

test('old recordings: no sub-menu field, the menu as before', () => {
  const ix = parseInteract([[200, 100], 3, MENU, 0, 0])!;
  assert.equal(ix.sub, undefined);
  const r = regions(ix, 0, 0);
  assert.equal(r.length, 1);
  assert.equal(r[0].surface.width, 'Teleport <col=ff9040>Giantsoul amulet'.length * 6 + 8);
  // Junk where the sub-menus go: ignored.
  assert.equal(parseInteract([[200, 100], 3, MENU, 0, 0, 0, 'junk'])!.sub, undefined);
  assert.equal(parseInteract([[200, 100], 3, MENU, 0, 0, 0, [1, 2]])!.sub, undefined);
});

test('a closed menu never carries sub-menus', () => {
  assert.equal(parseInteract([0, 3, MENU, 0, 0, 0, [190, [1], 0]])!.sub, undefined);
});

test('the parent row: the client width, and no second box while none shows', () => {
  const ix = withSub(0);
  assert.deepEqual(ix.sub, { width: 250, rows: [1], open: null });
  const r = regions(ix, 0, 0);
  assert.equal(r.length, 1);
  assert.equal(r[0].surface.width, 250);
});

test('the sub-menu shows in the client box, the row under the mouse lit, its parent lit too', () => {
  const ix = withSub([1, 450, 130, 120, 52, SUB]);
  assert.equal(ix.sub!.open!.entries.length, 3);
  drawnText.length = 0;
  // The mouse on "Obor": the box is 52 tall for 3 rows, so the rows start at 52 - 3 - 45 = 4 (no title bar).
  const r = regions(ix, 460, 130 + 4 + 15 + 7);
  assert.equal(r.length, 2);
  assert.deepEqual([r[1].x, r[1].y, r[1].surface.width, r[1].surface.height], [450, 130, 120, 52]);
  const lit = drawnText.filter(([, c]) => c === 0xffff00).map(([t]) => t);
  assert.deepEqual(lit, ['Teleport <col=ff9040>Giantsoul amulet', 'Obor']);
  assert.equal(drawnText.filter(([t]) => t === 'Choose Option').length, 1);
});

test('a sub-menu box with room for a title bar gets one', () => {
  drawnText.length = 0;
  regions(withSub([1, 450, 130, 120, 3 * 15 + 22, SUB]), 0, 0);
  assert.equal(drawnText.filter(([t]) => t === 'Choose Option').length, 2);
});

test('without the client box: right of the menu, or left when it would not fit', () => {
  const so = { row: 1, x: 0, y: 0, w: 0, h: 0, entries: [['Obor', ''] as const] };
  const right = subMenuBox(font, so, { x: 200, y: 100 }, 190, 800, 600);
  assert.deepEqual(right, { x: 390, y: 100 + 19 + 15 - 4, w: 'Obor'.length * 6 + 8, h: 15 + 7, top: 4 });
  const left = subMenuBox(font, so, { x: 600, y: 100 }, 190, 800, 600);
  assert.equal(left.x, 600 - left.w);
  // Kept on the canvas.
  const off = subMenuBox(font, { ...so, x: 5000, y: -50, w: 120, h: 22 }, { x: 0, y: 0 }, 100, 800, 600);
  assert.deepEqual([off.x, off.y], [680, 0]);
});

test('privacy: a sub-menu goes with the menu while a hidden interface is open', () => {
  const ix = [[10, [[200, 100], 3, MENU, 0, 0, 0, [190, [1], [1, 450, 130, 120, 52, SUB]]]]];
  const frames = [[0, 0, [], [], [], { wo: [12], ix }, 0]];
  sanitizeLive(frames, new Set([12]), false);
  const sample = ((frames[0][5] as { ix: unknown[][] }).ix[0][1]) as unknown[];
  assert.equal(sample.length, 6);
  assert.equal(parseInteract(sample)!.sub, undefined);
});
