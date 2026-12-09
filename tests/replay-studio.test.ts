// Run: npx tsx --test tests/replay-studio.test.ts (pure: no database, no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildTimeMap, captionsAt, freezeCrossed, outAt, parseEdit, rateAt, sceneAt, zoomAt, zoomRect, type Effect } from '../src/lib/studio/effects.ts';
import { eventCounts, isAnvilLine, nearestEvent, replayEvents, suggestHighlight } from '../src/lib/studio/events.ts';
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
  assert.match(ev[0].label, /2 hits, biggest 25 on an NPC/);
  assert.match(ev[1].label, /\+133 xp Attack, Hitpoints/);
  assert.match(ev[4].label, /Attack level 41/);
  assert.equal(ev[5].label, 'Zezima: gf nice');
  assert.equal(ev[7].label, 'You died');
  assert.equal(eventCounts(ev).hit, 2);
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
