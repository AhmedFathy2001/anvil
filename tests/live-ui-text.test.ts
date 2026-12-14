// Run: npx tsx --test tests/live-ui-text.test.ts (pure: no database, no cache on disk).
// The live side-by-side of 2026-12-14: the logout tab's text, World Hider masking only world numbers, and
// clan lines with their channel and icons.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHATBOX_SPRITES, channelPrefix, chatboxPieces, chatWithTime, DEFAULT_CHATBOX } from '../src/lib/replay3d/hud/chatbox.ts';
import { hudSpriteIds } from '../src/lib/replay3d/hud/plan.ts';
import { applyHudPatch, EMPTY_HUD, parseUiItems, type SideItem } from '../src/lib/replay3d/hud/state.ts';
import { sanitizeLive, scrubPrivate, scrubWorld } from '../src/lib/replay3d/privacy.ts';

const texts = (items: SideItem[]) => items.flatMap((it) => (it.k === 'text' ? [it.text] : []));

test("the logout tab: an older tape's engine parts get the client's text, a newer tape's own text is drawn once", () => {
  // As Reel recorded interface 182 before: the button and the panel as engine parts (205, 206) only.
  const old = parseUiItems([
    [0, 747, 251, 94, 36, 1048, 0, 1],
    [4, 721, 251, 144, 36, 206, -1],
    [0, 698, 291, 158, 211, 177, 0, 0],
    [4, 698, 291, 190, 211, 205, -1],
  ]);
  assert.deepEqual(texts(old), ['World Switcher', 'Click here to logout']);
  const panel = old.find((it): it is Extract<SideItem, { k: 'text' }> => it.k === 'text' && it.text === 'Click here to logout');
  assert.deepEqual(panel && { x: panel.x, y: panel.y, w: panel.w, h: panel.h, font: panel.font }, { x: 698, y: 291, w: 190, h: 211, font: 496 });
  // Newer Reel sends the text on the same box: drawn as sent, not twice.
  const now = parseUiItems([
    [4, 721, 251, 144, 36, 206, -1],
    [1, 721, 251, 144, 36, 496, 0xff981f, 1, 1, 1, 'World Switcher'],
  ]);
  assert.deepEqual(texts(now), ['World Switcher']);
  // Other engine parts (the minimap, 1338) get nothing.
  assert.deepEqual(texts(parseUiItems([[4, 0, 0, 10, 10, 1338, -1]])), []);
});

test('World Hider on: the logout tab, inventory and chat prices stay; world numbers go as XXX', () => {
  const rl = { worldhider: 'on', 'runelite.externalPlugins': 'world-hider' };
  const inv = [[2, 560, 300, 4151, 1, 0]];
  const logout = [[0, 747, 251, 94, 36, 1048, 0, 1], [1, 721, 251, 144, 36, 496, 0xffffff, 1, 1, 1, 'World Switcher']];
  const frames: unknown[] = [
    [0, 0, [], [], [], {
      rl,
      w149: inv,
      w182: logout,
      w429: [[1, 0, 0, 80, 15, 495, 0, 0, 0, 0, 'World 330']],
      chat: [[43, '', '<img=2> Raging Seby received a drop: Ice element staff crown (2,924,002 coins) from Eldric the Ice King.'], [41, 'Moys', 'hop w330?']],
      wo: [161, 149, 182],
    }],
  ];
  sanitizeLive(frames, new Set(), null);
  const u = (frames[0] as unknown[])[5] as Record<string, unknown[][]>;
  assert.deepEqual(u.w149, inv, 'inventory untouched');
  assert.deepEqual(u.w182, logout, 'logout tab untouched');
  assert.equal(u.w429[0][10], 'World XXX', 'friends and clan list worlds masked');
  assert.equal((u.chat[0] as unknown[])[2], '<img=2> Raging Seby received a drop: Ice element staff crown (2,924,002 coins) from Eldric the Ice King.', 'prices are never masked');
  assert.equal((u.chat[1] as unknown[])[2], 'hop wXXX?');
});

/** The switcher as recorded: frame, title, a tab, then a list row (highlight box, number, flag, count, activity, star) inside its scroll layer. */
const switcher = () => [
  [0, 0, 0, 220, 160, 535, 0, 0],
  [1, 0, 0, 220, 20, 496, 0xff981f, 1, 1, 1, 'Current world - 302'],
  [1, 0, 20, 60, 16, 495, 0, 0, 0, 0, 'World'],
  [3, 10, 40, 200, 16, 0xffffff, 200, 1],
  [1, 12, 40, 30, 16, 495, 0, 0, 0, 0, '302'],
  [0, 44, 40, 20, 16, 1110, 0, 0],
  [1, 66, 40, 40, 16, 495, 0, 0, 0, 0, '614'],
  [1, 110, 40, 90, 16, 495, 0, 0, 0, 0, 'Barbarian Assault'],
  [0, 200, 40, 10, 16, 1095, 0, 0],
  [6, 70],
];
const LIST_SL = [[69 << 16 | 16, 10, 40, 200, 100, 0, 0]];

test('World Hider on: a switcher row fails closed (activity, count, flag, highlight); the frame, title and tabs still draw', () => {
  const frames: unknown[] = [[0, 0, [], [], [], { rl: { worldhider: 'on', 'runelite.externalPlugins': 'world-hider' }, sl: LIST_SL, w69: switcher(), wo: [161, 69] }]];
  sanitizeLive(frames, new Set(), null);
  const w69 = ((frames[0] as unknown[])[5] as Record<string, unknown[][]>).w69;
  const s = JSON.stringify(w69);
  for (const leak of ['302', '614', 'Barbarian', '1110', '1095', '[3,']) assert.ok(!s.includes(leak), leak);
  assert.deepEqual(w69[0], [0, 0, 0, 220, 160, 535, 0, 0], 'the frame');
  assert.equal(w69[1][10], 'Current world - XXX');
  assert.equal(w69[2][10], 'World', 'a tab');
  assert.equal(w69.filter((e) => e[10] === 'XXX').length, 3, 'each row text as XXX');
  assert.ok(w69.some((e) => e[0] === 6), 'an interface drawn inside it stays marked');
  // An in-between change ([kept, kept, parts]) is covered too, by the list box the batch last said.
  const change: unknown[] = [[0, 0, [], [], [], { rl: { worldhider: 'on', 'runelite.externalPlugins': 'world-hider' }, sl: LIST_SL, wf: [[5, { w69: [0, 0, switcher().slice(3)] }]] }]];
  scrubPrivate(change);
  assert.ok(!/302|614|Barbarian|1110|1095/.test(JSON.stringify(change)));
});

test('World Hider on: a row the list cuts at its top or bottom edge fails closed too (its corner sits outside the box)', () => {
  // As an older plugin recorded it (World Hider's own text only): one row half above the list, one half below.
  const cut = () => [
    [0, 0, 0, 220, 160, 535, 0, 0],
    [1, 12, 32, 30, 16, 495, 0, 0, 0, 0, '301', 40, 140, 10, 210],
    [0, 44, 32, 20, 16, 1110, 0, 0, 40, 140, 10, 210],
    [1, 110, 132, 90, 16, 495, 0, 0, 0, 0, 'Trade - Members', 40, 140, 10, 210],
  ];
  const frames: unknown[] = [[0, 0, [], [], [], { rl: { worldhider: 'on', 'runelite.externalPlugins': 'world-hider' }, sl: LIST_SL, w69: cut() }]];
  scrubPrivate(frames);
  const w69 = ((frames[0] as unknown[])[5] as Record<string, unknown[][]>).w69;
  assert.ok(!/301|Trade|1110/.test(JSON.stringify(w69)), JSON.stringify(w69));
  assert.deepEqual(w69[0], [0, 0, 0, 220, 160, 535, 0, 0], 'the frame holding the list stays');
});

test('World Hider on, no list box known: every switcher text XXX, small sprites (flags) gone, the frame kept', () => {
  const frames: unknown[] = [[0, 0, [], [], [], { rl: { worldhider: 'on', 'runelite.externalPlugins': 'world-hider' }, w69: switcher() }]];
  scrubPrivate(frames);
  const w69 = ((frames[0] as unknown[])[5] as Record<string, unknown[][]>).w69;
  assert.ok(w69.filter((e) => e[0] === 1).every((e) => e[10] === 'XXX'));
  assert.ok(!/1110|1095|\[3,/.test(JSON.stringify(w69)));
  assert.deepEqual(w69[0], [0, 0, 0, 220, 160, 535, 0, 0]);
});

test('World Hider on: the switcher list goes as if at the top (scroll 0, the dragger under the up arrow)', () => {
  const bar = () => [[0, 210, 40, 16, 16, 773, 0, 0], [0, 210, 56, 16, 60, 792, 0, 0], [0, 210, 90, 16, 5, 789, 0, 0], [0, 210, 95, 16, 10, 790, 0, 0], [0, 210, 105, 16, 5, 791, 0, 0]];
  const on = { worldhider: 'on', 'runelite.externalPlugins': 'world-hider' };
  const frames: unknown[] = [[0, 0, [], [], [], { rl: on, sl: [[69 << 16 | 16, 10, 40, 200, 100, 0, 380], [12 << 16 | 10, 0, 0, 10, 10, 0, 50]], w69: bar() }]];
  sanitizeLive(frames, new Set(), null);
  const u = (frames[0] as unknown[])[5] as Record<string, number[][]>;
  assert.equal(u.sl[0][6], 0);
  assert.equal(u.sl[1][6], 50, "another interface's scroll kept");
  assert.deepEqual(u.w69.map((p) => p[2]), [40, 56, 56, 61, 71], 'the dragger under the arrow, the track where it was');
  // In an in-between change too.
  const change: unknown[] = [[0, 0, [], [], [], { rl: on, wf: [[5, { sl: [[69 << 16 | 16, 10, 40, 200, 100, 0, 90]], w69: [0, 0, bar()] }]] }]];
  scrubPrivate(change);
  const c = (((change[0] as unknown[])[5] as Record<string, unknown[]>).wf[0] as unknown[])[1] as Record<string, unknown[]>;
  assert.equal((c.sl[0] as number[])[6], 0);
  assert.equal(((c.w69[2] as number[][])[2])[2], 56);
  // As a side panel entry (older tapes' `side`): the dragger pinned there too.
  const side: unknown[] = [[0, 0, [], [], [], { rl: on, sl: [[69 << 16 | 16, 10, 40, 200, 100, 0, 380]], side: [[69, bar()]] }]];
  scrubPrivate(side);
  const s69 = ((((side[0] as unknown[])[5] as Record<string, unknown[]>).side[0] as unknown[])[1]) as number[][];
  assert.deepEqual(s69.map((p) => p[2]), [40, 56, 56, 61, 71]);
  // Off: as recorded.
  const off: unknown[] = [[0, 0, [], [], [], { rl: {}, sl: [[69 << 16 | 16, 10, 40, 200, 100, 0, 380]], w69: bar() }]];
  scrubPrivate(off);
  assert.equal((((off[0] as unknown[])[5] as Record<string, number[][]>).sl[0])[6], 380);
});

test('World Hider off: the world switcher draws as recorded', () => {
  const frames: unknown[] = [[0, 0, [], [], [], { rl: {}, sl: LIST_SL, w69: switcher() }]];
  scrubPrivate(frames);
  assert.deepEqual(((frames[0] as unknown[])[5] as Record<string, unknown[][]>).w69, switcher());
});

test('scrubWorld masks world numbers only', () => {
  assert.equal(scrubWorld('Current world - 302'), 'Current world - XXX');
  assert.equal(scrubWorld('World 330, W465, world-301'), 'World XXX, WXXX, world-XXX');
  for (const kept of ['(2,924,002 coins)', 'Wave 302', '(363/1738)', 'Level 302', 'W12345']) assert.equal(scrubWorld(kept), kept);
});

test('clan lines: the channel drawn before them, the rank icon in the name', () => {
  const st = applyHudPatch(EMPTY_HUD, { chat: [[41, '<img=46>Moys', 'Gzzzz', null, 'The AFK Spot'], [43, '', '<img=2> Raging Seby received a new collection log item', null, 'The AFK Spot'], [0, '', 'Welcome.']] } as never, 0, undefined, 1000);
  assert.deepEqual(st.chat.map((l) => [l.name, l.channel]), [['<img=46>Moys', 'The AFK Spot'], ['', 'The AFK Spot'], ['', undefined]]);
  assert.equal(channelPrefix('The AFK Spot', false), '[<col=0000ff>The AFK Spot</col>] ');
  assert.equal(channelPrefix(undefined, false), '');
  const font = { ascent: 12, taggedWidth: (s: string) => s.replace(/<[^>]*>/g, '').length * 6, componentLines: (s: string) => [s] };
  const lines = texts(chatboxPieces(st.chat, DEFAULT_CHATBOX, font, 0, 0));
  assert.ok(lines.includes('[<col=0000ff>The AFK Spot</col>] <img=46>Moys:'), 'channel then icon and name');
  assert.ok(lines.includes('[<col=0000ff>The AFK Spot</col>] <img=2> Raging Seby received a new collection log item'));
  assert.ok(lines.includes('Welcome.'), 'a game line has no channel');
});

test("a carried chat line keeps its channel after the time; an old one gets its time as before", () => {
  assert.deepEqual(chatWithTime([41, 'Moys', 'hi', null, 'The AFK Spot'], 5), [41, 'Moys', 'hi', 5, 'The AFK Spot']);
  assert.deepEqual(chatWithTime([0, '', 'hi'], 5), [0, '', 'hi', 5]);
  assert.deepEqual(chatWithTime([0, '', 'hi', 3], 5), [0, '', 'hi', 3], 'one with its time keeps it');
});

test("the chatbox scrollbar's sprites are fetched with the HUD's own", () => {
  const ids = new Set(hudSpriteIds());
  for (const s of CHATBOX_SPRITES) assert.ok(ids.has(s), String(s));
  assert.ok(CHATBOX_SPRITES.includes(773) && CHATBOX_SPRITES.includes(792));
});
