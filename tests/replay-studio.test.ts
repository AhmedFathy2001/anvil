// Run: npx tsx --test tests/replay-studio.test.ts (pure: no database, no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildTimeMap, captionsAt, freezeCrossed, outAt, parseEdit, rateAt, sceneAt, zoomAt, zoomRect, type Effect } from '../src/lib/studio/effects.ts';
import { chatDeath, deathLabel as deathLabelOf, replayDeaths } from '../src/lib/studio/deaths.ts';
import { eventCounts, isAnvilLine, nearestEvent, replayEvents, splatKind, suggestHighlight } from '../src/lib/studio/events.ts';
import { chatLoot, joinChestLines, lootShown, raidNamed, replayLoot } from '../src/lib/studio/loot.ts';
import { parseSequence, segmentLengths, sequenceAt, sequenceLength, sourcesOf } from '../src/lib/studio/sequence.ts';

const actor = (key: string, npc: number, hp: number | null = null) => [key, npc, 0, 0, 0, -1, -1, -1, hp, hp == null ? -1 : 30];

test("events: Anvil's own chat lines stay in the chatbox but are never moments", () => {
  // As the tape keeps them: the plugin's tell/feed lines (colour tags stripped by the plugin; tagged too, as a guard).
  const lines = [
    [0, '', '[Anvil] Clip posted'],
    [0, '', '[Anvil] Clip skipped, this client isn\'t showing in OBS'],
    [0, '', '[Anvil \u00b7 Billing] Your free trial of Clan Pro ends in 3 days. Upgrade to keep your boards.'],
    [0, '', '<col=ffd700>[Anvil \u00b7 Feed]</col> <col=ffffff>Supporter: name colours, banners and boosts</col>'],
    [0, '', '[Anvil Ladder] You moved up to 4th'],
    [0, '', 'Your Abyssal whip (6) is now ready.'],
    [2, 'Zezima', '[Anvil] is great'],
    [0, '', '[Anvilborn] not ours'],
  ];
  const frames = [
    [1000, 0, [actor('me', -1, 30)], [], [], null],
    [1600, 0, [actor('me', -1, 30)], [], [], { chat: lines }],
  ];
  const chat = replayEvents(frames).filter((e) => e.kind === 'chat').map((e) => e.label);
  assert.deepEqual(chat, ['Your Abyssal whip (6) is now ready.', 'Zezima: [Anvil] is great', '[Anvilborn] not ours']);
  assert.equal(isAnvilLine('', '[Anvil] Replay saved.'), true);
  assert.equal(isAnvilLine('Zezima', '[Anvil] Replay saved.'), false);
  // The tape itself is untouched: the replay's chatbox still draws every line.
  assert.equal((frames[1][5] as { chat: unknown[] }).chat.length, lines.length);
});

test('events: hits, kills, deaths, drops, xp, levels and chat come off the tape', () => {
  const lv = (att: number) => [att, 1, 1, 10, ...Array(20).fill(1), att, 1, 1, 10, ...Array(20).fill(1)];
  const frames = [
    [1000, 0, [actor('me', -1, 30), actor('n1', 50, 30)], [], [], { lv: lv(40), gi: [995, 10, 1, 1, 0], chat: [[0, '', 'old line']] }],
    [1600, 0, [actor('me', -1, 30), actor('n1', 50, 10)], [['n1', 12, 1], ['n1', 25, 1]], [], { xp: [0, 100, 3, 33] }],
    [2200, 0, [actor('me', -1, 30), actor('n1', 50, 0)], [], [], { lv: lv(41), gi: [995, 10, 1, 1, 0, 4151, 1, 2, 2, 0], chat: [[2, 'Zezima', 'gf <col=ff0000>nice</col>']] }],
    [2800, 0, [actor('me', -1, 0), actor('n1', 50, 0)], [['me', 40, 1]], [], null],
  ];
  const ev = replayEvents(frames);
  const kinds = ev.map((e) => e.kind);
  assert.deepEqual(kinds, ['hit', 'xp', 'kill', 'drop', 'level', 'chat', 'hit', 'death']);
  assert.equal(ev[0].at, 600);
  assert.equal(ev[0].amount, 25);
  assert.equal(ev[0].label, 'Hit 25 on an NPC (2 hits)');
  assert.match(ev[1].label, /\+133 xp Attack, Hitpoints/);
  assert.match(ev[4].label, /Attack level 41/);
  assert.equal(ev[5].label, 'Zezima: gf nice');
  assert.equal(ev[7].label, 'You died');
  assert.equal(eventCounts(ev).hit, 2);
});

test('events: only damage is a hit; heals, blocks and drains are not; poison never a big hit; who hit what is named', () => {
  // Session 8, 29:19: Muttadile eating at the meat tree heals 112 three ticks running (type 6, each its own splat),
  // with a block (13, 0) beside it. None of that is a hit.
  const mutt = (hp: number) => actor('n52601', 7563, hp);
  const npcName = (id: number) => (id === 7563 ? 'Muttadile' : null);
  const heals = [
    [1000, 0, [actor('me', -1, 30), mutt(20)], [], [], { w162: [[1, 0, 0, 1, 1, 494, 0, 1, 1, 1, 'Zezima: Press Enter to Chat...']] }],
    [1600, 0, [actor('me', -1, 30), mutt(20)], [['n52601', 0, 12, 201894, 201944], ['n52601', 0, 13, 201894, 201944], ['n52601', 112, 6, 201894, 201944]], [], null],
    [2200, 0, [actor('me', -1, 30), mutt(25)], [['n52601', 112, 6, 201923, 201973]], [], null],
    [2800, 0, [actor('me', -1, 30), mutt(30)], [['n52601', 112, 6, 201953, 202003]], [], null],
  ];
  assert.deepEqual(replayEvents(heals, { npcName }).filter((e) => e.kind === 'hit'), []);
  // Your hit (your colour, 16) on it, a teammate's (17), one splat seen on two ticks is one, damage you take, poison.
  const fight = [
    heals[0],
    [1600, 0, [actor('me', -1, 30), mutt(20)], [['n52601', 75, 16, 300, 350], ['n52601', 40, 17, 300, 350]], [], null],
    [2200, 0, [actor('me', -1, 30), mutt(10)], [['n52601', 75, 16, 300, 350]], [], null],
    [2800, 0, [actor('me', -1, 25), mutt(10)], [['me', 22, 16, 360, 410]], [], null],
    [3400, 0, [actor('me', -1, 25), mutt(10)], [['n52601', 6, 65, 390, 440]], [], null],
  ];
  const ev = replayEvents(fight, { npcName }).filter((e) => e.kind === 'hit');
  assert.deepEqual(ev.map((e) => [e.label, e.amount, e.dot ?? false]), [
    ['Zezima hit 75 on Muttadile (2 hits)', 75, false],
    ['Hit 22 on you', 22, false],
    ['Poison 6 on Muttadile', 6, true],
  ]);
  assert.equal(splatKind(6), 'none');
  assert.equal(splatKind(12), 'none');
  assert.equal(splatKind(60), 'none');
  assert.equal(splatKind(5), 'dot');
  assert.equal(splatKind(17), 'damage');
  assert.equal(splatKind(43), 'damage');
});

test('events: a kill is marked once, not every tick the bar stays empty; junk is ignored', () => {
  const frames = [
    [0, 0, [actor('n1', 5, 0)], 'junk', [], 'x'],
    [600, 0, [actor('n1', 5, 0), ['bad']], [[1, 2, 3]], [], { xp: 'no', lv: [1, 2, 3] }],
  ];
  const ev = replayEvents(frames as unknown as unknown[][]);
  assert.equal(ev.filter((e) => e.kind === 'kill').length, 1);
  assert.equal(ev.length, 1);
});

test('events: nearest event and the suggested highlight', () => {
  const ev = [
    { at: 1000, tick: 1, kind: 'hit' as const, label: '', amount: 3 },
    { at: 9000, tick: 15, kind: 'kill' as const, label: '' },
    { at: 9600, tick: 16, kind: 'drop' as const, label: '' },
  ];
  assert.equal(nearestEvent(ev, 1000, 1)?.at, 9000);
  assert.equal(nearestEvent(ev, 9000, -1)?.at, 1000);
  assert.equal(nearestEvent(ev, 0, 1, new Set(['drop']))?.at, 9600);
  assert.equal(nearestEvent(ev, 9600, 1), null);
  const h = suggestHighlight(ev, 20000, 6000);
  assert.ok(h && h.inMs <= 9000 && h.outMs >= 9600);
  assert.equal(suggestHighlight([], 1000), null);
});

test('time map: slow motion stretches, freezes hold, both map back', () => {
  const effects: Effect[] = [
    { id: 'a', kind: 'slow', from: 2000, to: 3000, rate: 0.5 },
    { id: 'b', kind: 'freeze', at: 4000, holdMs: 1000 },
  ];
  const map = buildTimeMap({ inMs: 1000, outMs: 5000, effects });
  // 1000 normal + 2000 slowed + 1000 normal + 1000 frozen + 1000 normal
  assert.equal(map.length, 6000);
  assert.deepEqual(sceneAt(map, 0), { sceneMs: 1000, frozen: false });
  assert.equal(sceneAt(map, 500).sceneMs, 1500);
  assert.equal(sceneAt(map, 1500).sceneMs, 2250);
  assert.equal(sceneAt(map, 2000).sceneMs, 2500);
  assert.equal(sceneAt(map, 4200).sceneMs, 4000);
  assert.equal(sceneAt(map, 4200).frozen, true);
  assert.equal(sceneAt(map, 5500).sceneMs, 4500);
  assert.equal(sceneAt(map, 99999).sceneMs, 5000);
  assert.equal(outAt(map, 2500), 2000);
  assert.equal(outAt(map, 4500), 5500);
  assert.equal(buildTimeMap({ inMs: 0, outMs: 1000, effects: [] }).length, 1000);
});

test('time map: effects outside the trim do nothing, overlapping slows take the slower', () => {
  const map = buildTimeMap({
    inMs: 0,
    outMs: 1000,
    effects: [
      { id: 'a', kind: 'freeze', at: 5000, holdMs: 1000 },
      { id: 'b', kind: 'slow', from: 0, to: 1000, rate: 0.5 },
      { id: 'c', kind: 'slow', from: 0, to: 500, rate: 0.25 },
    ],
  });
  assert.equal(map.length, 500 / 0.25 + 500 / 0.5);
});

test('live preview: rate, freezes crossed, zoom and captions ease', () => {
  const effects: Effect[] = [
    { id: 'a', kind: 'slow', from: 100, to: 200, rate: 0.25 },
    { id: 'b', kind: 'freeze', at: 500, holdMs: 800 },
    { id: 'c', kind: 'zoom', from: 1000, to: 3000, scale: 2, x: 0.9, y: 0.5 },
    { id: 'd', kind: 'caption', from: 1000, to: 2000, text: 'Spec!', style: 'impact' },
  ];
  assert.equal(rateAt(effects, 150), 0.25);
  assert.equal(rateAt(effects, 250), 1);
  assert.equal(freezeCrossed(effects, 400, 520)?.id, 'b');
  assert.equal(freezeCrossed(effects, 500, 600), null);
  assert.equal(zoomAt(effects, 900).scale, 1);
  assert.equal(zoomAt(effects, 2000).scale, 2);
  const mid = zoomAt(effects, 1100).scale;
  assert.ok(mid > 1 && mid < 2);
  const r = zoomRect(zoomAt(effects, 2000));
  assert.equal(r.w, 0.5);
  assert.equal(r.x, 0.5); // pushed back inside the frame
  assert.equal(captionsAt(effects, 1500)[0]?.alpha, 1);
  assert.equal(captionsAt(effects, 2500).length, 0);
});

test('edit validation clamps and drops junk', () => {
  const e = parseEdit({
    inMs: -5,
    outMs: 4000,
    effects: [
      { kind: 'caption', from: 0, to: 100, text: '  hi\u0000there ', style: 'nope' },
      { kind: 'caption', from: 0, to: 100, text: '   ' },
      { kind: 'zoom', from: 10, to: 5 },
      { kind: 'freeze', at: 50, holdMs: 99999 },
      { kind: 'slow', from: 0, to: 10, rate: 0 },
      { kind: 'evil' },
    ],
    look: { grade: 'noir', letterbox: 2.39, vignette: true },
  });
  assert.ok(e);
  assert.equal(e.inMs, 0);
  assert.equal(e.effects.length, 3);
  const cap = e.effects.find((x) => x.kind === 'caption');
  assert.ok(cap && cap.kind === 'caption' && cap.text === 'hi there' && cap.style === 'lower');
  const fr = e.effects.find((x) => x.kind === 'freeze');
  assert.ok(fr && fr.kind === 'freeze' && fr.holdMs === 5000);
  assert.deepEqual(e.look, { grade: 'noir', letterbox: 2.39, vignette: true });
  assert.equal(parseEdit({ inMs: 0, outMs: 50 }), null);
  assert.deepEqual(parseEdit({ inMs: 0, outMs: 500, look: { grade: 'x', letterbox: 3 } })?.look, { grade: 'none', letterbox: 0, vignette: false });
});

test('sequence: timing, transitions and validation', () => {
  const lengths = [2000, 1000, 3000];
  assert.equal(sequenceLength(lengths), 6000);
  const tr = ['cut', 'fade', 'flash'] as const;
  assert.deepEqual(sequenceAt(lengths, tr, 500), { index: 0, local: 500, black: 0, white: 0, blend: null });
  // Fading out of the first into the second.
  const out = sequenceAt(lengths, tr, 1900);
  assert.equal(out.index, 0);
  assert.ok(out.black > 0.6 && out.white === 0);
  const inn = sequenceAt(lengths, tr, 2000);
  assert.equal(inn.index, 1);
  assert.equal(inn.black, 1);
  // Flash into the third.
  assert.ok(sequenceAt(lengths, tr, 3010).white > 0.9);
  assert.equal(sequenceAt(lengths, tr, 99999).index, 2);

  const seg = { replayId: 7, inMs: 0, outMs: 1000, effects: [], look: {}, transition: 'fade', camera: 'orbit' };
  const ok = parseSequence({ title: ' Best of\n', aspect: '9:16', segments: [seg, { ...seg, replayId: 8, camera: 'bogus', transition: 'x' }] });
  assert.ok(ok.ok);
  assert.equal(ok.draft.title, 'Best of');
  assert.equal(ok.draft.segments[1].camera, 'game');
  assert.equal(ok.draft.segments[1].transition, 'cut');
  assert.deepEqual(sourcesOf(ok.draft.segments), [7, 8]);
  assert.deepEqual(segmentLengths(ok.draft.segments), [1000, 1000]);
  assert.equal(parseSequence({ segments: [] }).ok, false);
  assert.equal(parseSequence({ segments: [{ ...seg, replayId: -1 }] }).ok, false);
  assert.equal(parseSequence({ segments: [1, 2, 3, 4, 5].map((replayId) => ({ ...seg, replayId })) }).ok, false);
  assert.equal(parseSequence({ segments: Array(13).fill(seg) }).ok, false);
});

// A full actor row: [key, npcId, x, y, ori, anim, pose, spot, hpRatio, hpScale, lookRef, trueTile, animFrame, spots, overheads, overheadText].
const row = (key: string, o: { npc?: number; x?: number; y?: number; anim?: number; hp?: number; say?: string } = {}) => [
  key, o.npc ?? -1, (o.x ?? 3200) * 128, (o.y ?? 3200) * 128, 0, o.anim ?? -1, 808, -1, o.hp ?? -1, o.hp == null ? -1 : 30, null, 0, 0, null, null, o.say ?? null,
];
const tick = (i: number, actors: unknown[][], ui: Record<string, unknown> | null = null, hits: unknown[][] = []) => [1000 + i * 600, 0, actors, hits, [], ui];
const deathsOf = (frames: unknown[][], opts = {}) => replayEvents(frames, opts).filter((e) => e.kind === 'death' || e.kind === 'kill');

test('deaths: a teammate with no health bar showing falls (death animation) and the raid line names them', () => {
  const party = { w773: [[1, 0, 0, 10, 10, 494, 0, 1, 1, 1, 'Party'], [1, 0, 0, 10, 10, 494, 0, 1, 1, 1, 'Zezima<br>dead person<br>-<br>-']] };
  const frames = [
    tick(0, [row('me'), row('p5')], party),
    tick(1, [row('me'), row('p5')]),
    tick(2, [row('me'), row('p5', { anim: 836 })]),
    tick(3, [row('me'), row('p5', { anim: 836 })]),
    tick(4, [row('me')], { chat: [[0, '', 'Zezima has died. Death count: 1.']] }),
  ];
  const ev = deathsOf(frames);
  assert.deepEqual(ev.map((e) => [e.tick, e.kind, e.label]), [[2, 'death', 'Teammate Zezima died']]);
});

test('deaths: a clanmate named by their public chat; bar, fall and vanish are one death', () => {
  const clan = { w701: [[1, 0, 0, 1, 1, 494, 0, 1, 1, 1, 'The Clan (3)'], [1, 0, 0, 1, 1, 494, 0, 1, 1, 1, 'Bob'], [1, 0, 0, 1, 1, 494, 0, 1, 1, 1, 'W310']] };
  const frames = [
    tick(0, [row('me'), row('p7', { hp: 30 })], clan),
    tick(1, [row('me'), row('p7', { hp: 30, say: 'gl all' })], { chat: [[2, '<img=1>Bob', 'gl all']] }),
    tick(2, [row('me'), row('p7', { hp: 4, say: 'gl all' })]),
    tick(3, [row('me'), row('p7', { hp: 0 })]),
    tick(6, [row('me'), row('p7', { hp: 0, anim: 836 })]),
    tick(10, [row('me')]),
  ];
  assert.deepEqual(deathsOf(frames).map((e) => [e.tick, e.label]), [[3, 'Clanmate Bob died']]);
  // Someone else's public line with the same words names no one wrongly: a different speaker, different words.
  const other = frames.map((f, i) => (i === 1 ? tick(1, [row('me'), row('p7', { hp: 30, say: 'gl all' })], { chat: [[2, 'Alice', 'hello']] }) : f));
  assert.deepEqual(deathsOf(other).map((e) => e.label), ['A player died']);
});

test('deaths: a guest in the clan channel is not a clanmate (guest icon, join broadcasts, Player Indicators)', () => {
  // The clan tab: each name beside its rank icon; a guest's is the guest icon (sprite 3061).
  const name = (y: number, n: string) => [1, 725, y, 133, 15, 494, 16777215, 0, 1, 0, n];
  const icon = (y: number, sprite: number) => [0, 712, y + 1, 13, 13, sprite, 0, 0];
  const tab = { w701: [[1, 751, 265, 84, 20, 496, 0, 1, 1, 1, 'The Clan (3)'], name(307, 'Bob'), icon(307, 3063), name(322, 'RIP Base'), icon(322, 3061), name(337, 'Carl'), icon(337, 3059)] };
  const fall = (who: string, ui: Record<string, unknown> | null) => [
    tick(0, [row('me'), row('p7', { hp: 30 })], ui),
    tick(1, [row('me'), row('p7', { hp: 30, say: 'hi' })], { chat: [[2, who, 'hi']] }),
    tick(2, [row('me'), row('p7', { hp: 0 })]),
  ];
  assert.deepEqual(deathsOf(fall('RIP Base', tab)).map((e) => e.label), ['RIP Base died']);
  assert.deepEqual(deathsOf(fall('Bob', tab)).map((e) => e.label), ['Clanmate Bob died']);
  assert.deepEqual(deathsOf(fall('Carl', tab)).map((e) => e.label), ['Clanmate Carl died']);
  // "<name> has joined." is broadcast for guests too; a broadcast of their own (a level) is a member's.
  const joined = { chat: [[43, '', 'RIP Base has joined.']] };
  assert.deepEqual(deathsOf(fall('RIP Base', joined)).map((e) => e.label), ['RIP Base died']);
  const levelled = { chat: [[43, '', 'RIP Base has reached Slayer level 84.']] };
  assert.deepEqual(deathsOf(fall('RIP Base', levelled)).map((e) => e.label), ['Clanmate RIP Base died']);
  // The guest icon outweighs other words for them; Player Indicators' clan flag (4) decides on newer tapes, and names them.
  assert.deepEqual(deathsOf(fall('RIP Base', { ...tab, chat: [[43, '', 'RIP Base has reached Slayer level 84.']] })).map((e) => e.label), ['RIP Base died']);
  const pi = (flags: number) => ({ pi: { w: '0,0', p7: `${flags},0,-1,-1,RIP Base` } });
  const quiet = (ui: Record<string, unknown>) => [tick(0, [row('me'), row('p7', { hp: 30 })], ui), tick(1, [row('me'), row('p7', { hp: 0 })])];
  assert.deepEqual(deathsOf(quiet(pi(2))).map((e) => e.label), ['RIP Base died']);
  assert.deepEqual(deathsOf(quiet(pi(4))).map((e) => e.label), ['Clanmate RIP Base died']);
  assert.deepEqual(deathsOf(quiet({ ...pi(2), chat: [[41, 'RIP Base', 'hello']] })).map((e) => e.label), ['RIP Base died']);
});

// Loot: an NPC's drop near where it fell, the game's loot lines; never what the player puts down (session 8 had 61 such "drops").
const ITEMS: Record<number, { name: string; value: number | null; rare: boolean }> = {
  4151: { name: 'Abyssal whip', value: 1_500_000, rare: false },
  536: { name: 'Dragon bones', value: 2_500, rare: false },
  20997: { name: 'Twisted bow', value: 1_200_000_000, rare: true },
  12073: { name: 'Clue scroll (elite)', value: null, rare: true },
  20984: { name: 'Xeric\'s aid (+)(4)', value: null, rare: false },
};
const lootOpts = { npcName: () => 'Abyssal demon', item: (id: number) => ITEMS[id] ?? null };
const lootOf = (frames: unknown[][], opts: Record<string, unknown> = lootOpts) => replayEvents(frames, opts).filter((e) => e.kind === 'drop');

test('loot: an NPC\'s drop where it fell is one moment, named and valued; rare items flagged', () => {
  const frames = [
    tick(0, [row('me'), row('n9', { npc: 415, x: 3205, hp: 30 })], { gi: [] }),
    tick(1, [row('me'), row('n9', { npc: 415, x: 3205, hp: 0 })]),
    tick(4, [row('me')], { gi: [4151, 1, 3205, 3200, 0, 536, 1, 3205, 3200, 0, 12073, 1, 3206, 3201, 0] }),
  ];
  const ev = lootOf(frames);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].label, 'Clue scroll (elite) and 2 more (1.5m)');
  assert.equal(ev[0].amount, 1_502_500);
  assert.equal(ev[0].rare, true);
  // Without item facts (a clip in the browser): still one moment, by count.
  assert.deepEqual(lootOf(frames, {}).map((e) => [e.label, e.amount]), [['3 items', undefined]]);
  // Long after the fall, or far from it: not its drop.
  const late = [frames[0], frames[1], ...Array.from({ length: 30 }, (_, k) => tick(2 + k, [row('me')])), tick(32, [row('me')], { gi: [4151, 1, 3205, 3200, 0] })];
  assert.equal(lootOf(late).length, 0);
  const far = frames.map((f, i) => (i === 2 ? tick(4, [row('me')], { gi: [4151, 1, 3230, 3200, 0] }) : f));
  assert.equal(lootOf(far).length, 0);
});

test('loot: items the player puts down, a player\'s death pile and floor spawns are never moments', () => {
  // You drop your potions next to a demon that just died: the inventory loses them, they land at your feet.
  const frames = [
    tick(0, [row('me'), row('n9', { npc: 415, x: 3202, hp: 30 })], { gi: [], inv: [20984, 1, 20984, 1, 4151, 1] }),
    tick(1, [row('me'), row('n9', { npc: 415, x: 3202, hp: 0 })], { inv: [20984, 1, 4151, 1] }),
    tick(2, [row('me')], { gi: [20984, 1, 3200, 3200, 0] }),
    // A teammate dies and their items fall (session 8, chunk 48: RIP Base's pile): no NPC fell there.
    tick(3, [row('me'), row('p4', { x: 3220, hp: 0 })]),
    tick(4, [row('me')], { gi: [20984, 1, 3200, 3200, 0, 20984, 1, 3220, 3200, 0, 4151, 1, 3220, 3200, 0] }),
  ];
  assert.deepEqual(lootOf(frames), []);
});

test('loot: the game\'s loot lines; one item told twice is one moment; players typing them do not count', () => {
  assert.deepEqual(chatLoot(0, 'Valuable drop: 183 x Mahogany plank (335,622 coins)'), { name: 'Mahogany plank', label: '183 x Mahogany plank (336k)', value: 335_622, rare: false });
  // Every untradeable is told of (ToA's room items each raid): only rare ones are moments.
  assert.equal(chatLoot(0, 'Untradeable drop: Big banana'), null);
  assert.deepEqual(chatLoot(0, 'Untradeable drop: Clue scroll (elite)'), { name: 'Clue scroll (elite)', label: 'Clue scroll (elite)', value: null, rare: true });
  assert.equal(chatLoot(0, 'Untradeable drop: Olmlet', { rareName: (n) => n === 'Olmlet' })?.rare, true);
  assert.equal(chatLoot(0, "You have a funny feeling like you're being followed.")?.label, 'Pet drop');
  assert.equal(chatLoot(0, '<col=ef20ff>Zezima found something special: Twisted bow</col>')?.label, 'Zezima found Twisted bow');
  assert.equal(chatLoot(0, 'New item added to your collection log: Dark relic')?.rare, true);
  assert.equal(chatLoot(2, 'Valuable drop: Twisted bow (1,200,000,000 coins)'), null);
  const frames = [
    tick(0, [row('me')]),
    tick(1, [row('me')], { chat: [[0, '', 'New item added to your collection log: Twisted bow'], [0, '', 'Valuable drop: Twisted bow (1,200,000,000 coins)']] }),
  ];
  assert.deepEqual(replayLoot(frames, []).map((l) => [l.label, l.value, l.rare]), [['Twisted bow (1.2b)', 1_200_000_000, true]]);
  // The threshold: rare always, else by value.
  assert.equal(lootShown(50_000, false, 100_000), false);
  assert.equal(lootShown(150_000, false, 100_000), true);
  assert.equal(lootShown(null, true, 100_000), true);
  assert.equal(lootShown(null, false, 0), false);
});

test('deaths: your own death is one moment (bar, your death animation, the chat line)', () => {
  const frames = [
    tick(0, [row('me', { hp: 30 })], { w162: [[1, 0, 0, 1, 1, 494, 0, 1, 1, 1, 'dead person: Press Enter to Chat...']] }),
    tick(1, [row('me', { hp: 0 })]),
    tick(4, [row('me', { hp: 0, anim: 10629 })]),
    tick(8, [row('me')], { chat: [[0, '', 'Oh dear, you are dead!']] }),
  ];
  assert.deepEqual(deathsOf(frames).map((e) => [e.tick, e.label]), [[1, 'You died']]);
  // The chat line alone (a death the tape's ticks missed) still marks it.
  assert.deepEqual(deathsOf([tick(0, [row('me')]), tick(1, [row('me')], { chat: [[0, '', 'Oh dear, you are dead!']] })]).map((e) => e.label), ['You died']);
});

test('deaths: a PvP kill line names the player who fell just before it; told twice it is one death', () => {
  const frames = [
    tick(0, [row('me'), row('p9', { hp: 30 })]),
    tick(1, [row('me'), row('p9', { hp: 0 })]),
    tick(8, [row('me'), row('p9', { anim: 836 })], { chat: [[0, '', 'Target killed: Avouch! Kills: 942.'], [0, '', 'You have defeated Avouch.']] }),
  ];
  assert.deepEqual(deathsOf(frames).map((e) => [e.tick, e.label]), [[1, 'Avouch died']]);
  // Nobody on the tape: the chat's death stands alone, once.
  const alone = [tick(0, [row('me')]), tick(1, [row('me')], { chat: [[0, '', 'Target killed: Avouch!'], [0, '', 'You have defeated Avouch.']] })];
  assert.deepEqual(deathsOf(alone).map((e) => e.label), ['Avouch died']);
});

test('deaths: clan broadcasts name clanmates who fell elsewhere; players typing the words do not count', () => {
  const frames = [
    tick(0, [row('me')]),
    tick(1, [row('me')], {
      chat: [
        [43, '', 'Alice has been defeated by Eve in The Wilderness and lost (12,000 coins) worth of loot.'],
        [41, 'Carl', 'Dan has died'],
        [2, 'Carl', 'Oh dear, you are dead!'],
      ],
    }),
  ];
  assert.deepEqual(deathsOf(frames).map((e) => e.label), ['Clanmate Alice died']);
  assert.deepEqual(chatDeath(43, 'Bob has defeated Eve in The Wilderness and received (5 coins) worth of loot.'), { name: 'Eve', tie: null });
  assert.equal(chatDeath(0, 'You have died 3 times.'), null);
  assert.equal(chatDeath(0, 'A very long name indeed has died'), null);
});

test('deaths: an NPC being hit that vanishes near you went down, named from the cache; others leaving do not', () => {
  const boss = (x: number) => row('n3', { npc: 11778, x });
  const frames = [
    tick(0, [row('me'), boss(3205), row('n4', { npc: 50, x: 3206 })]),
    tick(1, [row('me'), boss(3205), row('n4', { npc: 50, x: 3206 })], null, [['n3', 20, 1]]),
    tick(2, [row('me'), boss(3205), row('n4', { npc: 50, x: 3206 })], null, [['n3', 30, 1]]),
    // Both gone: n3 was being hit, n4 never was.
    tick(3, [row('me')]),
  ];
  const names = (id: number) => (id === 11778 ? 'Ba-Ba' : 'Rat');
  assert.deepEqual(deathsOf(frames, { npcName: names }).map((e) => [e.tick, e.kind, e.label]), [[2, 'kill', 'Ba-Ba went down']]);
  // You teleporting away is not a kill.
  const tele = frames.map((f, i) => (i === 3 ? tick(3, [row('me', { x: 3400 })]) : f));
  assert.equal(deathsOf(tele).length, 0);
  // An NPC's bar emptying still counts; with no names it is "An NPC".
  assert.deepEqual(deathsOf([tick(0, [row('n1', { npc: 5, hp: 10 })]), tick(1, [row('n1', { npc: 5, hp: 0 })])]).map((e) => e.label), ['An NPC went down']);
});

test('deaths: you are never your own clanmate (two players saying the same words, Player Indicators naming you)', () => {
  // As a Verzik wipe taped it: Player Indicators names you and Red Prison, both say "I'm planking!",
  // you both fall the same tick, then the raid's lines tell of both deaths.
  const pi = { pi: { w: '0,0', me: '6,0,7,-4,dead person', p16: '4,0,-1,-1,Red Prison' } };
  const frames = [
    tick(0, [row('me'), row('p16')], pi),
    tick(1, [row('me', { say: "I'm planking!" }), row('p16', { say: "I'm planking!" })], {
      chat: [[2, 'Red Prison', "I'm planking!"], [2, 'dead person', "I'm planking!"]],
    }),
    tick(2, [row('me', { anim: 836 }), row('p16', { anim: 836 })]),
    tick(10, [row('me', { anim: 836 }), row('p16', { anim: 836 })], { chat: [[0, '', 'You have died. Death count: 4.'], [0, '', 'Red\u00a0Prison has died. Death count: 5.']] }),
  ];
  assert.deepEqual(
    replayDeaths(frames).map((d) => deathLabelOf(d)),
    ['You died', 'Teammate Red Prison died'],
  );
  // Your own name read on someone else (an old tape's overhead guess) is still you, told once.
  const guessed = [
    tick(0, [row('me'), row('p9')], { w162: [[1, 0, 0, 10, 10, 494, 0, 1, 1, 1, 'dead person: Press Enter to Chat...']] }),
    tick(1, [row('me'), row('p9', { say: 'gg' })], { chat: [[2, 'dead person', 'gg']] }),
    tick(2, [row('me', { anim: 836 }), row('p9', { anim: 836 })]),
  ];
  assert.deepEqual(replayDeaths(guessed).map((d) => deathLabelOf(d)), ['You died', 'A player died']);
});

test('deaths: one already showing on the first tick counts for a clip, not for a session chunk', () => {
  const frames = [tick(0, [row('me'), row('p1', { hp: 0, anim: 836 })]), tick(1, [row('me'), row('p1', { hp: 0, anim: 836 })])];
  assert.equal(replayDeaths(frames).length, 1);
  assert.equal(replayDeaths(frames, { countOpening: false }).length, 0);
  // Junk never throws.
  assert.deepEqual(replayDeaths([['x'], [1, 0, 'bad', null, null, { chat: 'no', w773: 5 }]] as unknown as unknown[][]), []);
});

test('deaths: a forged tape (50k death lines, 5k players falling) is capped and read quickly', () => {
  const frames: unknown[][] = [];
  let line = 0;
  for (let i = 0; i < 1300; i++) {
    const actors = i < 13 ? Array.from({ length: 400 }, (_, k) => row(`p${i * 400 + k}`, { anim: 836, hp: 0 })) : [row('me')];
    const chat = Array.from({ length: 40 }, () => [0, '', `Pk${line++ % 99999} has died.`]);
    frames.push(tick(i, actors, { chat, w773: [[1, 0, 0, 1, 1, 494, 0, 1, 1, 1, 'Pk1<br>Pk2']] }));
  }
  assert.ok(line >= 50_000);
  const t0 = performance.now();
  const deaths = replayDeaths(frames);
  const ev = replayEvents(frames);
  const ms = performance.now() - t0;
  assert.ok(deaths.length <= 300, `${deaths.length} deaths`);
  assert.ok(ev.filter((e) => e.kind === 'death').length <= 300);
  assert.ok(ms < 2000, `${Math.round(ms)} ms`);
});

test("loot: a raid chest's lines are one moment, named by the raid, worth what the game says", () => {
  const frames = [
    tick(0, [row('me')], { chat: [] }),
    tick(14, [row('me')], { chat: [[0, '', 'You have unclaimed rewards from the Theatre. They can be collected from the chest near the bank.']] }),
    tick(29, [row('me')], {
      chat: [
        [11, '', 'Your loot is worth around 360,453 coins.'],
        [0, '', 'Valuable drop: 625 x Blood rune (188,125 coins)'],
        [0, '', 'Valuable drop: 165 x Adamantite ore (102,795 coins)'],
      ],
    }),
    tick(30, [row('me')], { chat: [[0, '', '[Anvil] Boss Rush: Chambers of Xeric + more: +1 kill']] }),
  ];
  assert.deepEqual(replayLoot(frames, []).map((l) => [l.tick, l.label, l.value, l.rare]), [
    [2, 'Theatre of Blood loot: 360k (625 x Blood rune, 165 x Adamantite ore)', 360_453, false],
  ]);
  // The worth line alone, the raid named after it ("You leave the Tombs of Amascut.").
  const toa = [tick(0, [row('me')]), tick(4, [row('me')], { chat: [[11, '', 'Your loot is worth around 96,382 coins.']] }), tick(9, [row('me')], { chat: [[0, '', 'You leave the Tombs of Amascut.']] })];
  assert.deepEqual(replayLoot(toa, []).map((l) => l.label), ['Tombs of Amascut loot: 96k']);
  // Anvil's own lines never name the raid; a player can't type the worth line.
  assert.equal(raidNamed('[Anvil] Boss Rush: Chambers of Xeric'), null);
  assert.equal(chatLoot(2, 'Your loot is worth around 1,000,000 coins.'), null);
  assert.equal(chatLoot(11, 'Valuable drop: Twisted bow (1,200,000,000 coins)'), null);
});

test('loot: lines far apart stay apart, a rare one stays its own, and a long list is cut short', () => {
  const line = (tick: number, label: string, value: number | null, rare = false) => ({ tick, label, value, rare, name: label });
  const joined = joinChestLines([line(1, 'A (10k)', 10_000), line(2, 'B (20k)', 20_000), line(3, 'Twisted bow', null, true), line(30, 'C (5k)', 5_000)], () => null);
  assert.deepEqual(joined.map((l) => [l.tick, l.label, l.value]), [
    [1, 'Loot: 30k (A, B)', 30_000],
    [3, 'Twisted bow', null],
    [30, 'C (5k)', 5_000],
  ]);
  const many = Array.from({ length: 12 }, (_, i) => line(5, `${100 + i} x Some long item name ${i} (1k)`, 1_000));
  const [one] = joinChestLines(many, () => 'Chambers of Xeric');
  assert.ok(one.label.length <= 90, one.label);
  assert.match(one.label, /^Chambers of Xeric loot: 12k \(.+, \d+ more\)$/);
});
