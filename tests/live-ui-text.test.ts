// Run: npx tsx --test tests/live-ui-text.test.ts (pure: no database, no cache on disk).
// The live side-by-side of 2026-12-14: the logout tab's text, World Hider masking only world numbers, and
// clan lines with their channel and icons.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHATBOX_SPRITES, channelPrefix, chatboxPieces, chatWithTime, DEFAULT_CHATBOX } from '../src/lib/replay3d/hud/chatbox.ts';
import { hudSpriteIds } from '../src/lib/replay3d/hud/plan.ts';
import { applyHudPatch, EMPTY_HUD, parseUiItems, type SideItem } from '../src/lib/replay3d/hud/state.ts';
import { sanitizeLive, scrubPrivate, scrubWorld, scrubWorldList } from '../src/lib/replay3d/privacy.ts';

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

test('World Hider on: only world numbers go (as XXX), the world switcher, logout tab and inventory stay', () => {
  const rl = { worldhider: 'on', 'runelite.externalPlugins': 'world-hider' };
  const inv = [[2, 560, 300, 4151, 1, 0]];
  const logout = [[0, 747, 251, 94, 36, 1048, 0, 1], [1, 721, 251, 144, 36, 496, 0xffffff, 1, 1, 1, 'World Switcher']];
  const switcher = [
    [1, 0, 0, 100, 20, 496, 0xff981f, 1, 1, 1, 'Current world - 302'],
    // A row as World Hider's own settings leave it (Hide List off): the client shows it, so does the replay.
    [1, 0, 20, 30, 15, 495, 0, 0, 0, 0, '301'],
    [1, 40, 20, 30, 15, 495, 0, 0, 0, 0, '1019'],
    [1, 80, 20, 60, 15, 495, 0, 0, 0, 0, 'Trade - Free'],
    [0, 30, 20, 20, 15, 1100, 0, 0],
  ];
  const frames: unknown[] = [
    [0, 0, [], [], [], {
      rl,
      w149: inv,
      w182: logout,
      w69: switcher,
      w429: [[1, 0, 0, 80, 15, 495, 0, 0, 0, 0, 'World 330']],
      chat: [[43, '', '<img=2> Raging Seby received a drop: Ice element staff crown (2,924,002 coins) from Eldric the Ice King.'], [41, 'Moys', 'hop w330?']],
      wo: [161, 149, 182, 69],
    }],
  ];
  sanitizeLive(frames, new Set(), null);
  const u = (frames[0] as unknown[])[5] as Record<string, unknown[][]>;
  assert.deepEqual(u.w149, inv, 'inventory untouched');
  assert.deepEqual(u.w182, logout, 'logout tab untouched');
  assert.equal(u.w69.length, switcher.length, 'the world switcher is not blanked');
  assert.equal(u.w69[0][10], 'Current world - XXX');
  assert.deepEqual(u.w69.slice(1).map((e) => e[10] ?? e[5]), ['XXX', '1019', 'Trade - Free', 1100], 'a bare world number in a row masked even where World Hider left it; counts and activities stay');
  assert.equal(u.w429[0][10], 'World XXX', 'friends and clan list worlds masked');
  assert.equal((u.chat[0] as unknown[])[2], '<img=2> Raging Seby received a drop: Ice element staff crown (2,924,002 coins) from Eldric the Ice King.', 'prices are never masked');
  assert.equal((u.chat[1] as unknown[])[2], 'hop wXXX?');
  assert.deepEqual(u.wo, [161, 149, 182, 69]);
});

test('World Hider off: the world switcher keeps its numbers', () => {
  const frames: unknown[] = [[0, 0, [], [], [], { rl: {}, w69: [[1, 0, 0, 100, 20, 496, 0, 1, 1, 1, 'Current world - 302']] }]];
  scrubPrivate(frames);
  assert.equal((((frames[0] as unknown[])[5] as Record<string, unknown[][]>).w69[0] as unknown[])[10], 'Current world - 302');
});

test('the world switcher list: bare world numbers masked, nothing else', () => {
  assert.equal(scrubWorldList('302'), 'XXX');
  for (const kept of ['1019', '2,924', 'Trade - Free', '0.302', '7XX']) assert.equal(scrubWorldList(kept), kept);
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
