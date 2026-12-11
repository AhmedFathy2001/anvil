// Run: npx tsx --test tests/replay3d-player-indicators.test.ts (pure: no database, no cache on disk).
// Player Indicators: settings, the recorded `pi` players, colour priority, name and icon placement, rank icons, minimap names.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parsePluginSettings, pluginTimeline } from '../src/lib/replay3d/overlays/parse';
import { decodeIntEnum, decorations, minimapNames, nameHeight, nameLayout, parsePlayersTick, playersTimeline, rankIconPixels, sanitizeName, type PlayerInfo } from '../src/lib/replay3d/overlays/players';

const on = { playerindicators: '+' };
const cfg = (extra: Record<string, string> = {}) => parsePluginSettings({ ...on, ...extra }).players!;
const p = (o: Partial<PlayerInfo> = {}): PlayerInfo => ({ friend: false, friendsChat: false, clan: false, team: 0, rank: -1, title: -1, name: 'Zezima', ...o });

test('settings: off when not recorded, RuneLite defaults when on', () => {
  assert.equal(parsePluginSettings({ runelite: '+' }).players, null);
  const c = cfg();
  assert.deepEqual(c.own, ['DISABLED', 0xff00b8d4]);
  assert.deepEqual(c.friends, ['ENABLED', 0xff00c853]);
  assert.deepEqual(c.friendsChat, ['ENABLED', 0xffaa00ff]);
  assert.deepEqual(c.team, ['ENABLED', 0xff136ef7]);
  assert.deepEqual(c.clan, ['ENABLED', 0xff240fab]);
  assert.deepEqual(c.others, ['DISABLED', 0xffff0000]);
  assert.equal(c.names, 'ABOVE_HEAD');
  assert.equal(c.tiles, false);
  assert.equal(c.minimapNames, false);
  assert.equal(c.friendsChatRanks && c.clanRanks, true);
});

test('settings: stored values, junk falls back', () => {
  const c = cfg({
    'playerindicators.highlightOthers': 'PVP',
    'playerindicators.nonClanMemberColor': '#ff112233',
    'playerindicators.playerNamePosition': 'MODEL_RIGHT',
    'playerindicators.highlightFriends': 'SOMETIMES',
    'playerindicators.drawPlayerTiles': 'true',
    'playerindicators.drawMinimapNames': 'true',
    'playerindicators.clanMenuIcons': 'false',
  });
  assert.deepEqual(c.others, ['PVP', 0xff112233]);
  assert.equal(c.names, 'MODEL_RIGHT');
  assert.equal(c.friends[0], 'ENABLED');
  assert.equal(c.tiles && c.minimapNames, true);
  assert.equal(c.friendsChatRanks, false);
});

test('pi: parsed, bounded, carried from the tick it changes on', () => {
  const t = parsePlayersTick({ me: '0,0,-1,-1,Me', p12: '7,3,2,10,A, B', w: '0,1', bad: '1,1,1,1,x', p13: 'x,0,0,0,y', p14: '1,2' })!;
  assert.equal(t.pvp, true);
  assert.deepEqual([...t.players.keys()], ['me', 'p12']);
  assert.deepEqual(t.players.get('p12'), { friend: true, friendsChat: true, clan: true, team: 3, rank: 2, title: 10, name: 'A, B' });
  assert.equal(parsePlayersTick('nope'), null);
  const frames = [[0, 0, [], [], [], {}], [0, 0, [], [], [], { pi: { p1: '1,0,-1,-1,F', w: '0,0' } }], [0, 0, [], [], [], {}]];
  const tl = playersTimeline(frames);
  assert.equal(tl[0], null);
  assert.equal(tl[2]?.players.get('p1')?.friend, true);
});

test('colour priority: self, friend, friends chat, team, clan, others', () => {
  const c = cfg({ 'playerindicators.highlightSelf': 'ENABLED', 'playerindicators.highlightOthers': 'ENABLED' });
  const me = p({ team: 5 });
  assert.equal(decorations(c, true, me, me, false)?.colour, c.own[1]);
  assert.equal(decorations(c, false, p({ friend: true, friendsChat: true, clan: true }), me, false)?.colour, c.friends[1]);
  assert.equal(decorations(c, false, p({ friendsChat: true, clan: true }), me, false)?.colour, c.friendsChat[1]);
  assert.equal(decorations(c, false, p({ team: 5, clan: true }), me, false)?.colour, c.team[1]);
  assert.equal(decorations(c, false, p({ team: 6, clan: true }), me, false)?.colour, c.clan[1]);
  assert.equal(decorations(c, false, p({ team: 6 }), me, false)?.colour, c.others[1]);
  // Defaults: own and others off, so neither is drawn.
  assert.equal(decorations(cfg(), true, me, me, false), null);
  assert.equal(decorations(cfg(), false, p(), me, false), null);
  // A friends chat member with that colour off is not "others".
  assert.equal(decorations(cfg({ 'playerindicators.highlightFriendsChat': 'DISABLED', 'playerindicators.highlightOthers': 'ENABLED' }), false, p({ friendsChat: true }), me, false), null);
});

test('PVP settings only in the Wilderness or a PvP area', () => {
  const c = cfg({ 'playerindicators.highlightOthers': 'PVP' });
  assert.equal(decorations(c, false, p(), undefined, false), null);
  assert.equal(decorations(c, false, p(), undefined, true)?.colour, c.others[1]);
});

test('ranks: friends chat rank for members, clan title for clan members', () => {
  const c = cfg();
  assert.deepEqual(decorations(c, false, p({ friendsChat: true, rank: 3, clan: true, title: 9 }), undefined, false), { colour: c.friendsChat[1], rank: 3, title: 9 });
  assert.deepEqual(decorations(c, false, p({ clan: true, title: 9 }), undefined, false), { colour: c.clan[1], rank: null, title: 9 });
  const off = cfg({ 'playerindicators.clanMenuIcons': 'false', 'playerindicators.clanchatMenuIcons': 'false' });
  assert.deepEqual(decorations(off, false, p({ friendsChat: true, rank: 3, clan: true, title: 9 }), undefined, false), { colour: off.friendsChat[1], rank: null, title: null });
});

test('name height and layout as PlayerIndicatorsOverlay', () => {
  assert.equal(nameHeight('ABOVE_HEAD', 200), 240);
  assert.equal(nameHeight('MODEL_CENTER', 201), 100);
  assert.equal(nameHeight('MODEL_RIGHT', 200), 100);
  assert.equal(nameHeight('DISABLED', 200), null);
  assert.deepEqual(nameLayout('ABOVE_HEAD', 100, 50, 41, 11, null), { textX: 80, icon: null });
  // Above head with an 11 x 11 icon: icon at textX - 5 - 1, the text 5 to the right.
  assert.deepEqual(nameLayout('ABOVE_HEAD', 100, 50, 41, 11, [11, 11]), { textX: 85, icon: [74, 40] });
  // Right of the model: anchored 10 right, the icon first then the text a full icon over.
  assert.deepEqual(nameLayout('MODEL_RIGHT', 100, 50, 41, 11, [11, 11]), { textX: 121, icon: [109, 40] });
});

test('names sanitised; minimap names within reach and coloured', () => {
  assert.equal(sanitizeName('<img=2>Iron Man'), 'Iron Man');
  const c = cfg({ 'playerindicators.drawMinimapNames': 'true' });
  const t = parsePlayersTick({ me: '0,0,-1,-1,Me', p1: '1,0,-1,-1,Pal One', p2: '1,0,-1,-1,Far', p3: '0,0,-1,-1,Stranger' })!;
  const out = minimapNames(c, t, [{ key: 'me', x: 0, y: 0 }, { key: 'p1', x: 640, y: 0 }, { key: 'p2', x: 6400, y: 0 }, { key: 'p3', x: 10, y: 0 }], { x: 0, y: 0 });
  assert.deepEqual(out, [{ x: 640, y: 0, text: 'Pal One', colour: c.friends[1] }]);
  assert.deepEqual(minimapNames(cfg(), t, [{ key: 'p1', x: 1, y: 0 }], { x: 0, y: 0 }), []);
});

test('rank icon: centred on 11 x 11, outlined in (33, 33, 33) on the four sides', () => {
  const px = rankIconPixels(new Uint8Array([255, 0, 0, 255]), 1, 1, true);
  const at = (x: number, y: number) => [...px.slice((y * 11 + x) * 4, (y * 11 + x) * 4 + 4)];
  assert.deepEqual(at(5, 5), [255, 0, 0, 255]);
  assert.deepEqual(at(4, 5), [33, 33, 33, 255]);
  assert.deepEqual(at(5, 6), [33, 33, 33, 255]);
  assert.deepEqual(at(4, 4), [0, 0, 0, 0]);
  const plain = rankIconPixels(new Uint8Array([0, 255, 0, 255]), 1, 1, false);
  assert.equal(plain[(5 * 11 + 4) * 4 + 3], 0);
});

test('int enum decoding (enum 1543 as in the cache)', () => {
  const hex = '016902640600090000000000000b090000000100000b110000000200000b100000000300000b0f0000000400000b0e0000000500000b0d0000000600000b0c0000000700000b0b0000007f00000b0a04ffffffff00';
  const m = decodeIntEnum(new Int8Array(Buffer.from(hex, 'hex')))!;
  assert.equal(m.size, 9);
  assert.equal(m.get(0), 0xb09);
  assert.equal(m.get(7), 0xb0b);
  assert.equal(m.get(127), 0xb0a);
  assert.equal(decodeIntEnum(new Int8Array([7, 0])), null);
});

test('pluginTimeline carries playerindicators settings', () => {
  const tl = pluginTimeline([[0, 0, [], [], [], { rl: { ...on, 'playerindicators.drawPlayerTiles': 'true' } }]]);
  assert.equal(tl?.[0].settings.players?.tiles, true);
});
