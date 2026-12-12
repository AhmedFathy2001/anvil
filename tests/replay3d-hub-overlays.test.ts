// Run: npx tsx --test tests/replay3d-hub-overlays.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { betterNpcHighlight, bnhColours, bnhList, brbAt, hubTimeline, packTilesOn, parseHubSettings, targetTrueTile, tilePacks, vanguards } from '../src/lib/replay3d/overlays/hub.ts';
import { hiddenGroups, normalizeHide, partyOnly, sanitizeLive, scrubPrivate, withoutGroups } from '../src/lib/replay3d/privacy.ts';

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

test('interfaces kept from viewers: absent from the served batch, left out when drawn', () => {
  assert.deepEqual(normalizeHide(['bank', 'nope', 'chat', 'bank']), ['chat', 'bank']);
  const hide = hiddenGroups(['bank', 'chat']);
  const frames: unknown[] = [
    [0, 0, [], [], [], {
      w12: [[1, 0, 0, 1, 1, 495, 0, 0, 0, 0, 'Bank of Gielinor']],
      w162: [[1, 0, 0, 1, 1, 495, 0, 0, 0, 0, 'secret chat']],
      w149: [1],
      wo: [12, 162, 149],
      side: [[12, [[1, 0, 0, 1, 1, 495, 0, 0, 0, 0, 'bank side']]], [149, [1]]],
      chat: [[2, 'Bob', 'secret line']],
      zz: 'a field viewers are not sent',
      vb: [4702, 1],
      pm: [['Bob', 50, 99, 40, 99, 100, 0]],
      tk: 100,
      wf: [[5, { w12: [2], w162: [3], wo: [12, 149], zz: 1 }]],
    }],
  ];
  assert.equal(sanitizeLive(frames, hide, false).changed, true);
  const served = JSON.stringify(frames);
  for (const gone of ['Bank of Gielinor', 'secret chat', 'bank side', 'secret line', 'zz']) assert.ok(!served.includes(gone), gone);
  const d = (frames[0] as unknown[])[5] as Record<string, unknown>;
  assert.deepEqual(d.w12, [], 'closed for viewers');
  assert.deepEqual(d.w149, [1]);
  assert.deepEqual([d.vb, d.tk], [[4702, 1], 100], 'the varbits and tick the overlays read are kept');
  assert.equal(d.py, 1, 'only whether in a party');
  assert.ok(!('pm' in d) && !served.includes('Bob'), 'no party member reaches a viewer');
  assert.deepEqual(d.wo, [149]);
  assert.deepEqual(d.side, [[149, [1]]]);
  assert.deepEqual(d.wf, [[5, { wo: [149] }]]);
  assert.equal(sanitizeLive(frames, hide, false).changed, false, 'nothing more to take');
  const state = { side: new Map([[12, 'bank'], [149, 'inv']]), ui: { order: [12, 149] }, chat: ['hi'] };
  const out = withoutGroups(state, hiddenGroups(['bank', 'chat']));
  assert.deepEqual([...out.side.keys()], [149]);
  assert.deepEqual(out.ui!.order, [149]);
  assert.deepEqual(out.chat, []);
});

test('private messages and (World Hider on) world numbers never leave the server', () => {
  const rl = { worldhider: 'on', 'runelite.externalPlugins': 'world-hider' };
  const frames: unknown[] = [
    [0, 0, [['p1', -1, 0, 0, 0, -1, -1, -1, -1, -1, 0, 0, 0, null, null, 'hop to W302']], [], [], {
      rl,
      chat: [[3, 'Friend', 'a private message'], [6, 'Me', 'my reply'], [2, 'Bob', 'come to World 302']],
      w163: [[1, 0, 0, 1, 1, 495, 0, 0, 0, 0, 'split private message']],
      w69: [[1, 0, 0, 1, 1, 495, 0, 0, 0, 0, 'World 330']],
      w701: [[1, 0, 0, 1, 1, 495, 0, 0, 0, 0, 'W465']],
      side: [[163, [[1, 0, 0, 1, 1, 495, 0, 0, 0, 0, 'side private']]]],
      wf: [[5, { w163: [[1, 0, 0, 1, 1, 495, 0, 0, 0, 0, 'later private']], w701: [[1, 0, 0, 1, 1, 495, 0, 0, 0, 0, 'W303']] }]],
    }],
  ];
  assert.deepEqual(scrubPrivate(frames), { changed: true, hider: true });
  const served = JSON.stringify(frames);
  for (const gone of ['a private message', 'my reply', 'split private message', 'side private', 'later private', '302', '330', '465', '303']) assert.ok(!served.includes(gone), gone);
  assert.ok(served.includes('come to World XXX'));
  // World Hider off: world numbers stay, private messages still go.
  const off: unknown[] = [[0, 0, [], [], [], { rl: {}, chat: [[3, 'F', 'pm'], [2, 'B', 'World 302']] }]];
  assert.equal(scrubPrivate(off).hider, false);
  assert.equal(JSON.stringify(off).includes('World 302'), true);
  assert.equal(JSON.stringify(off).includes('"pm"'), false);
});

test('World Hider: a batch without the settings goes by the last seen, and unknown fails closed', () => {
  const batch = () => [[0, 0, [], [], [], { chat: [[2, 'B', 'world 302 or w330']] }]] as unknown[];
  const unknown = batch();
  assert.deepEqual(scrubPrivate(unknown, null), { changed: true, hider: null });
  assert.ok(!JSON.stringify(unknown).match(/302|330/), 'never seen: scrubbed');
  const on = batch();
  scrubPrivate(on, true);
  assert.ok(!JSON.stringify(on).match(/302|330/), 'last seen on: scrubbed');
  const off = batch();
  assert.deepEqual(scrubPrivate(off, false), { changed: false, hider: false });
  assert.ok(JSON.stringify(off).includes('302'), 'seen off: kept');
  // A batch that turns it on mid-way: from there on.
  const flip: unknown[] = [[0, 0, [], [], [], { chat: [[2, 'B', 'World 302']] }], [600, 0, [], [], [], { rl: { worldhider: 'on', 'runelite.externalPlugins': 'world-hider' }, chat: [[2, 'B', 'World 330']] }]];
  assert.equal(scrubPrivate(flip, false).hider, true);
  const out = JSON.stringify(flip);
  assert.ok(out.includes('302') && !out.includes('330'));
});

test('party members never leave the server: recordings, live and old tapes keep only whether in a party', () => {
  const members = [['Zezima', 61, 99, 43, 99, 75, 1], ['Lynx Titan', 99, 99, 99, 99, 100, 0]];
  const frames: unknown[] = [[0, 0, [], [], [], { pm: members }], [600, 0, [], [], [], { pm: [] }], [1200, 0, [], [], [], { orbs: [1] }]];
  assert.equal(scrubPrivate(frames, false).changed, true);
  const out = JSON.stringify(frames);
  for (const leak of ['Zezima', 'Lynx Titan', '"pm"', '61', '43']) assert.ok(!out.includes(leak), leak);
  assert.deepEqual(frames.map((f) => ((f as unknown[])[5] as Record<string, unknown>).py), [1, 0, undefined]);
  const old: unknown[] = [[0, 0, [], [], [], { pm: members }]];
  assert.equal(partyOnly(old), true);
  assert.ok(!JSON.stringify(old).includes('Zezima'));
  const live: unknown[] = [[0, 0, [], [], [], { pm: members, tk: 1 }]];
  sanitizeLive(live, new Set(), false);
  assert.deepEqual((live[0] as unknown[])[5], { py: 1, tk: 1 });
  const both: unknown[] = [[0, 0, [], [], [], { py: 0, pm: members }]];
  sanitizeLive(both, new Set(), false);
  assert.deepEqual((both[0] as unknown[])[5], { py: 0 }, "Reel's own flag kept, a stray pm still stripped");
});

test('a hidden bank: the item under the mouse and the menu never name what is in it', () => {
  const hide = hiddenGroups(['bank']);
  const hover = (wo?: number[]) => ({ ...(wo ? { wo } : {}), hi: 4151, ix: [[10, [0, 3, ['Withdraw-1', '<col=ff9040>Abyssal whip'], 0, 0, 1]]] });
  const frames: unknown[] = [
    [0, 0, [], [], [], hover([161, 12, 149])],
    [600, 0, [], [], [], hover()],
    [1200, 0, [], [], [], hover([161, 149])],
  ];
  const r = sanitizeLive(frames, hide, false, () => null, false);
  const ui = (i: number) => (frames[i] as unknown[])[5] as Record<string, unknown>;
  for (const i of [0, 1]) {
    assert.equal(ui(i).hi, -1);
    assert.ok(!JSON.stringify(ui(i)).includes('whip') && !JSON.stringify(ui(i)).includes('4151'), `tick ${i}`);
    assert.deepEqual(ui(i).ix, [[10, [0, 0, [], 0, 0, 1]]], 'the menu as shut, the button kept');
  }
  assert.equal(ui(2).hi, 4151, 'the bank shut as the tick ends: the hover shows again');
  assert.deepEqual(ui(2).ix, [[10, [0, 0, [], 0, 0, 1]]], 'its menu changes came while the bank was open');
  assert.equal(r.hiddenOpen, false);
  // Not known whether the bank was open before the batch (no wo yet): blank until it says.
  const blind: unknown[] = [[0, 0, [], [], [], hover()]];
  assert.equal(sanitizeLive(blind, hide, false).hiddenOpen, null);
  assert.ok(!JSON.stringify(blind).includes('4151'));
  // Nothing hidden: left alone.
  const plain: unknown[] = [[0, 0, [], [], [], hover()]];
  sanitizeLive(plain, new Set(), false);
  assert.equal(((plain[0] as unknown[])[5] as Record<string, unknown>).hi, 4151);
});
