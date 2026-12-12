import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DIALOG_ITEM_MODELS, hudTimeline, parseUiItems, UI_BOUND } from '../src/lib/replay3d/hud/state.ts';
import { GlyphFont } from '../src/lib/replay3d/hud/font.ts';
import { rankChatIcon, chatIconNumbers } from '../src/lib/replay3d/hud/chatIcons.ts';
import { cropDrawn } from '../src/lib/replay3d/hud/modelWidget.ts';
import { pinFrame, PIN_FRAME_SPRITES } from '../src/lib/replay3d/hud/pinScreen.ts';
import { infoBoxFallback, infoBoxFallbackIds } from '../src/lib/replay3d/overlays/infoBoxFallback.ts';
import { CLAN_RANK_GRAPHIC, FRIENDS_CHAT_RANK_ICONS } from '../src/lib/replay3d/overlays/players.ts';
import { hpHudTimeline } from '../src/lib/replay3d/overlays/health.ts';

const frame = (ms: number, ui: Record<string, unknown> | null) => [ms, 0, [], [], [], ui, 0];
const text = (y: number, s: string) => [1, 10, y, 486, 14, 495, 0, 0, 0, 0, s];

test("a dialogue's item is the model the client draws, never an item with a quantity", () => {
  // As recorded: the objbox's item (qty 400 is what the script passes, not a stack).
  const rec = [[2, 36, 413, 21027, 400, 2], text(406, 'A dark power emanates from the relic.')];
  const as = (g: number) => parseUiItems(rec, UI_BOUND, DIALOG_ITEM_MODELS.get(g) ?? 0);
  const out = as(193);
  assert.equal(out[0].k, 'model');
  assert.deepEqual(out[0].k === 'model' && [out[0].type, out[0].id, out[0].w, out[0].h, out[0].objView], [4, 21027, 64, 64, true]);
  assert.equal(out[1].k, 'text');
  // Two-item dialogue: 50 x 50; any other interface keeps its items (the inventory's quantities).
  assert.equal((as(11)[0] as { w: number }).w, 50);
  assert.equal(as(149)[0].k, 'item');
});

test('dialogue items made models count against the per-interface model cap (a crafted clip stays bounded)', () => {
  const many = Array.from({ length: 3000 }, (_, i) => [2, i % 400, 0, 4151, 1, 0]);
  const out = parseUiItems(many, UI_BOUND, 64);
  assert.equal(out.filter((it) => it.k === 'model').length, 8);
  assert.equal(out.filter((it) => it.k === 'item').length, 0, 'past the cap, dropped rather than drawn as items');
});

test('a dialogue open for one tick hides the chat messages for that tick, not held as a rebuild', () => {
  const tabs = [0, 0, 516, 519, 23, 1018, 0, 0];
  const lines = [tabs, text(464, '[08:04] You left something'), text(450, '[08:03] Your loot')];
  const frames = [
    frame(0, { cv: [914, 539], wo: [162], w162: lines }),
    frame(600, { wo: [162, 193], w162: [tabs, [6, 193]], w193: [text(406, 'A dark power')] }),
    frame(1200, { wo: [162], w162: lines, w193: [] }),
  ];
  const tl = hudTimeline(frames);
  const said = (i: number) => tl[i].side.get(162)!.filter((it) => it.k === 'text').length;
  assert.equal(said(0), 2);
  assert.equal(said(1), 0);
  assert.equal(tl[1].side.has(193), true);
  assert.equal(said(2), 2);
});

test('<img=n> is an icon run: its width taken, drawn where the client draws it', () => {
  const runs = GlyphFont.runs('<col=000000><img=86><col=7f0000>Jus A Dream', 0xffffff);
  assert.deepEqual(
    runs.map((r) => [r.text, r.img]),
    [
      ['', 86],
      ['Jus A Dream', undefined],
    ],
  );
  assert.equal(runs[1].colour, 0x7f0000);
});

test("RuneLite's chat icons after the cache's: friends chat ranks, then clan titles by ChatIconManager's index", () => {
  const fc = new Map([
    [-1, 100],
    [0, 101],
    [1, 102],
  ]);
  // Titles -6..-1 and 1..5, as the game's enum runs (RuneLite asserts every index lands inside it).
  const clan = new Map([-1, -2, -3, -4, -5, -6, 1, 2, 3, 4, 5].map((k) => [k, k < 0 ? 199 - k : 205 + k]));
  const enums = (id: number) => (id === FRIENDS_CHAT_RANK_ICONS ? fc : id === CLAN_RANK_GRAPHIC ? clan : null);
  assert.equal(rankChatIcon(5, 60, enums), null);
  assert.deepEqual(rankChatIcon(60, 60, enums), { sprite: 100, outline: true });
  assert.deepEqual(rankChatIcon(62, 60, enums), { sprite: 102, outline: true });
  // Clan: index 0 is title -1, 5 is -6, 6 is 1 (keys -6..-1 then 1 up).
  assert.deepEqual(rankChatIcon(63, 60, enums), { sprite: 200, outline: false });
  assert.deepEqual(rankChatIcon(68, 60, enums), { sprite: 205, outline: false });
  assert.deepEqual(rankChatIcon(69, 60, enums), { sprite: 206, outline: false });
  // Past the clan icons: a plugin's own icon, not in the cache.
  assert.equal(rankChatIcon(63 + 11, 60, enums), null);
  assert.deepEqual(chatIconNumbers([frame(0, { w162: [text(0, '<img=2>Fruitftw:')], wf: [[10, { w7: [0, 0, [text(0, '<img=102>x')]] }]] })]).sort(), [102, 2]);
});

test('an interface model is cut to the pixels it covers and keeps its place', () => {
  const s = { width: 10, height: 8, pixels: new Int32Array(80) };
  s.pixels[3 * 10 + 4] = 1;
  s.pixels[5 * 10 + 7] = 1;
  const c = cropDrawn(s, -100, -50);
  assert.deepEqual([c.width, c.height, c.left, c.top], [4, 3, -96, -47]);
  assert.equal(c.pixels[0], 1);
  assert.equal(c.pixels[2 * 4 + 3], 1);
  const empty = cropDrawn({ width: 4, height: 4, pixels: new Int32Array(16) }, 0, 0);
  assert.deepEqual([empty.width, empty.height], [1, 1]);
});

test('the bank PIN frame: backing, edges, corners and close, inside its layer', () => {
  const r = { x: 100, y: 50, w: 488, h: 305 };
  const parts = pinFrame(r);
  const sprites = parts.map((p) => (p.k === 'sprite' ? p.sprite : -1));
  for (const s of [PIN_FRAME_SPRITES.back, ...PIN_FRAME_SPRITES.corners, PIN_FRAME_SPRITES.left, PIN_FRAME_SPRITES.close]) assert.ok(sprites.includes(s));
  for (const p of parts) if (p.k === 'sprite' && p.cols) assert.deepEqual([p.rows, p.cols], [[50, 355], [100, 588]]);
  // No text: the PIN screen's digits and progress are never drawn.
  assert.equal(parts.some((p) => p.k === 'text'), false);
});

test("an info box the recording has no image for falls back to its timer's item or sprite", () => {
  assert.deepEqual(infoBoxFallback('STAMINA'), [0, 12625]);
  assert.deepEqual(infoBoxFallback('VENGEANCE'), [1, 564]);
  assert.equal(infoBoxFallback('KphPlugin_KphInfobox'), null);
  assert.equal(infoBoxFallback('toString'), null);
  const ids = infoBoxFallbackIds([
    frame(0, { ib: [['STAMINA', '1:00', 'null', '11'], ['VENGEANCE', '', 'null', '22'], ['IMBUEDHEART', '', 'null', '33']], ibi: { '33': 'AAAA' } }),
  ]);
  // The heart's image came: nothing to fetch for it.
  assert.deepEqual(ids, { objIds: [12625], spriteIds: [564] });
});

test("Theatre of Blood's boss bar counts as the game's health hud (Opponent Information hides under it)", () => {
  const orb = [0, 4, 27, 34, 34, 2138, 0, 0];
  const tl = hpHudTimeline([
    frame(0, { w28: [orb] }),
    frame(600, { w28: [orb, [1, 144, 27, 375, 12, 494, 0, 1, 1, 0, '<col=ff0000>49.3%</col>']] }),
    frame(1200, null),
    frame(1800, { w28: [orb] }),
  ]);
  assert.deepEqual(tl, [null, { name: '', hp: -1, max: -1 }, { name: '', hp: -1, max: -1 }, null]);
});
