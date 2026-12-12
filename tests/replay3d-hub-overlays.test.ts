// Run: npx tsx --test tests/replay3d-hub-overlays.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { betterNpcHighlight, bnhColours, bnhList, brbAt, hubTimeline, packTilesOn, parseHubSettings, targetTrueTile, tilePacks, vanguards } from '../src/lib/replay3d/overlays/hub.ts';
import { hiddenGroups, normalizeHide, stripGroups, withoutGroups } from '../src/lib/replay3d/privacy.ts';

const rl = (o: Record<string, string>) => new Map(Object.entries(o));
const HUB = 'target-true-tile,better-npc-highlight,cox-additions,tile-packs';

test('a hub plugin draws only installed and not switched off', () => {
  assert.equal(targetTrueTile(rl({ targettruetile: 'on' })), null, 'not installed');
  assert.ok(targetTrueTile(rl({ targettruetile: 'on', 'runelite.externalPlugins': HUB })));
  assert.equal(targetTrueTile(rl({ targettruetile: 'on', 'runelite.externalPlugins': HUB, 'runelite.targettruetileplugin': 'false' })), null, 'off');
  const none = parseHubSettings(rl({ targettruetile: 'on' }));
  assert.deepEqual(none, { ttt: null, bnh: null, vanguards: null, packs: null });
});

test('Target True Tile: the colours as set, and NPC Indicators tags when inherited', () => {
  const t = targetTrueTile(rl({ targettruetile: 'on', 'runelite.externalPlugins': HUB, 'targettruetile.tilecolor': '1627373568', 'npcindicators.npcToHighlight': 'Araxxor,Vanguard*' }))!;
  assert.equal(t.colour, 0x60ffc000);
  assert.equal(t.tagged.length, 2);
  assert.ok(t.tagged[1].test('vanguard'));
});

test('Better NPC Highlight: lists with escapes, presets and hex', () => {
  assert.deepEqual(bnhList('Goblin, Man\\,Woman ,  ,Rat:2'), ['goblin', 'man,woman', 'rat:2']);
  const b = betterNpcHighlight(
    rl({ BetterNpcHighlight: 'on', 'runelite.externalPlugins': HUB, 'BetterNpcHighlight.hullHighlight': 'true', 'BetterNpcHighlight.hullNames': 'araxxor:1,spider*:#00ff00', 'BetterNpcHighlight.hullIds': '7527', 'BetterNpcHighlight.presetColor1': '-65536' }),
  )!;
  const hull = b.styles.hull!;
  assert.deepEqual(bnhColours(b, hull, 1, 'Araxxor'), { line: 0xffff0000, fill: b.presetFills[0] });
  assert.equal(bnhColours(b, hull, 2, 'Spiderling')!.line, 0xff00ff00);
  assert.ok(bnhColours(b, hull, 7527, 'Vanguard'), 'by id');
  assert.equal(bnhColours(b, hull, 3, 'Goblin'), null);
});

test('Vanguards and Tile Packs read their settings', () => {
  const v = vanguards(rl({ vanguards: 'on', 'runelite.externalPlugins': HUB, 'vanguards.fontSize': '20' }))!;
  assert.equal(v.fontSize, 20);
  assert.ok(v.hull && v.hp);
  const p = tilePacks(rl({ tilepacks: 'on', 'runelite.externalPlugins': HUB, 'tilePacks.packs': '[16,99]', 'tilePacks.pack_16': '{"visible":true}', 'tilePacks.pack_99': '{"packTiles":"[]"}' }))!;
  assert.deepEqual(p.enabled, [16, 99]);
  assert.ok(!p.own.has(16), 'a visibility record is not a pack');
  assert.deepEqual(packTilesOn(p, { 16: { tiles: [[3200, 3200, 0, 0xffff0000]] } }), [[3200, 3200, 0, 0xffff0000]]);
});

test('Target True Tile memory: the interacting NPC, kept for the timeout, forgotten when gone', () => {
  const me = (t: string | null) => ['me', -1, 0, 0, 0, -1, -1, -1, -1, -1, 0, 0, 0, null, null, null, t];
  const npc = ['n1', 100, 0, 0];
  const frames = [
    [0, 0, [me('n1'), npc]],
    [600, 0, [me(null), npc]],
    [16_000, 0, [me(null), npc]],
    [16_600, 0, [me('n1'), npc]],
    [17_200, 0, [me(null)]],
  ];
  const tl = hubTimeline(frames, () => 15_000, () => false);
  assert.deepEqual(tl.map((t) => t.targets), [['n1'], ['n1'], [], ['n1'], []]);
});

test('Vanguards: role from the id, health kept from the last bar', () => {
  const v = (id: number, r: number, s: number) => ['n5', id, 0, 0, 0, -1, -1, -1, r, s];
  const tl = hubTimeline([[0, 0, [v(7527, 15, 30)]], [600, 0, [v(7526, -1, -1)]]], () => 15_000, () => false);
  assert.deepEqual(tl[1].vanguards.get('n5'), { role: 'melee', hp: 15 });
});

test('Be right back: only on the tick that says so', () => {
  assert.equal(brbAt([0, 0, [], [], [], { brb: 1 }]), true);
  assert.equal(brbAt([0, 0, [], [], [], { brb: 0 }]), false);
  assert.equal(brbAt([0, 0, [], [], [], null]), false);
});

test('interfaces kept from viewers: chosen, stripped on the server, left out when drawn', () => {
  assert.deepEqual(normalizeHide(['bank', 'nope', 'chat', 'bank']), ['chat', 'bank']);
  const hide = hiddenGroups(['bank']);
  const frames: unknown[] = [[0, 0, [], [], [], { w12: [[1, 0, 0, 1, 1]], w149: [1], wo: [12, 149], wf: [[5, { w12: [2] }]] }]];
  assert.equal(stripGroups(frames, hide), true);
  const d = (frames[0] as unknown[])[5] as Record<string, unknown>;
  assert.deepEqual(d.w12, [], 'closed for viewers');
  assert.deepEqual(d.w149, [1]);
  assert.deepEqual(d.wf, [[5, {}]]);
  assert.equal(stripGroups(frames, hide), false, 'nothing more to take');
  const state = { side: new Map([[12, 'bank'], [149, 'inv']]), ui: { order: [12, 149] }, chat: ['hi'] };
  const out = withoutGroups(state, hiddenGroups(['bank', 'chat']));
  assert.deepEqual([...out.side.keys()], [149]);
  assert.deepEqual(out.ui!.order, [149]);
  assert.deepEqual(out.chat, []);
});
