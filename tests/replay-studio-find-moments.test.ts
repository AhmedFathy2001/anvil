// Run: npx tsx --test tests/replay-studio-find-moments.test.ts (pure: the session player's Find moments
// proposals, lib/studio/findMoments).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cutGroups, FIND_AFTER_MS, FIND_BEFORE_MS, findMoments, inSessionOrder, momentTitle, momentWeight, nudge, type SessionMomentLike } from '../src/lib/studio/findMoments.ts';
import { CUT_MAX_MS } from '../src/lib/studio/sessionPlayer.ts';

const m = (at: number, kind: SessionMomentLike['kind'], label: string = kind, amount: number | null = null): SessionMomentLike => ({ at, kind, label, amount });
const HOUR = 3_600_000;

test('find moments: each moment padded 8 s before and 4 s after, inside the session', () => {
  const [p] = findMoments([m(60_000, 'kill', 'Tekton went down')], HOUR);
  assert.equal(p.inMs, 60_000 - FIND_BEFORE_MS);
  assert.equal(p.outMs, 60_000 + FIND_AFTER_MS);
  assert.equal(p.label, 'Tekton went down');
  assert.equal(p.kind, 'kill');
  assert.equal(p.count, 1);
  // At the very start and end: clipped to the session.
  const edge = findMoments([m(2_000, 'death', 'You died'), m(HOUR - 1_000, 'level', 'Magic level 99', 99)], HOUR);
  assert.deepEqual(inSessionOrder(edge).map((p) => [p.inMs, p.outMs]), [
    [0, 6_000],
    [HOUR - 9_000, HOUR],
  ]);
});

test('find moments: moments a few seconds apart join into one stretch named after the best of them', () => {
  const list = findMoments([m(100_000, 'hit', 'Hit 60 on an NPC', 60), m(105_000, 'kill', 'Great Olm went down'), m(109_000, 'drop', '3 items dropped', 3)], HOUR);
  assert.equal(list.length, 1);
  assert.equal(list[0].inMs, 92_000);
  assert.equal(list[0].outMs, 113_000);
  assert.equal(list[0].label, 'Great Olm went down');
  assert.equal(list[0].count, 3);
  // Further apart than the join gap: two.
  assert.equal(findMoments([m(100_000, 'kill', 'A'), m(130_000, 'kill', 'B')], HOUR).length, 2);
});

test('find moments: a joined stretch never passes the cut limit', () => {
  // A kill every 10 s for 20 minutes: one long fight.
  const many = Array.from({ length: 120 }, (_, i) => m(60_000 + i * 10_000, 'kill', `Kill ${i}`));
  const list = findMoments(many, HOUR);
  assert.ok(list.length > 1, 'split');
  for (const p of list) assert.ok(p.outMs - p.inMs <= CUT_MAX_MS, `${p.outMs - p.inMs} within the limit`);
  // Every kill is in one of them.
  for (const k of many) assert.ok(list.some((p) => k.at >= p.inMs && k.at <= p.outMs), `kill at ${k.at} covered`);
});

test('find moments: ranked deaths and kills over level-ups, drops and hits; hits by size', () => {
  const list = findMoments(
    [m(60_000, 'drop', 'An item dropped', 1), m(200_000, 'hit', 'Hit 75 on an NPC', 75), m(400_000, 'death', 'You died'), m(600_000, 'kill', 'Tekton went down'), m(800_000, 'level', 'Attack level 90', 90)],
    HOUR,
  );
  assert.deepEqual(
    list.map((p) => p.kind),
    ['death', 'kill', 'level', 'drop', 'hit'],
  );
  assert.equal(list.find((p) => p.kind === 'hit')!.label, 'Hit 75', 'a hit is named by its size');
  assert.ok(momentWeight({ kind: 'hit', amount: 90 }) > momentWeight({ kind: 'hit', amount: 50 }));
  // A fold of a crowd ("14 Nylocas killed": a kill with a count) weighs well below a boss's fall.
  assert.ok(momentWeight({ kind: 'kill', amount: 14 }) < momentWeight({ kind: 'kill', amount: null }));
  assert.equal(momentTitle({ kind: 'kill', label: 'Vasa Nistirio went down', amount: null }), 'Vasa Nistirio went down');
});

test('find moments: only the biggest hits make proposals, small ones never; kinds filter', () => {
  const hits = Array.from({ length: 40 }, (_, i) => m(60_000 + i * 60_000, 'hit', 'Hit', 30 + i * 2));
  const list = findMoments(hits, HOUR);
  assert.equal(list.length, 10);
  assert.ok(list.every((p) => Number(p.label.slice(4)) >= 50));
  assert.equal(list[0].label, `Hit ${30 + 39 * 2}`, 'biggest first');
  assert.equal(findMoments([m(60_000, 'hit', 'Hit 45', 45)], HOUR).length, 0);
  const mixed = [m(60_000, 'kill', 'K'), m(300_000, 'drop', 'D', 1), m(600_000, 'chat', 'hi'), m(900_000, 'xp', '+100 xp', 100)];
  assert.deepEqual(
    findMoments(mixed, HOUR, new Set(['drop'])).map((p) => p.kind),
    ['drop'],
  );
  assert.deepEqual(
    findMoments(mixed, HOUR).map((p) => p.kind),
    ['kill', 'drop'],
    'chat and xp drops are never proposed',
  );
  assert.deepEqual(findMoments([m(NaN, 'kill', 'x'), m(-5, 'kill', 'y'), m(HOUR + 1, 'kill', 'z')], HOUR), []);
});

test('find moments: nudging keeps a stretch inside the session, a second or more, within the cut limit', () => {
  const p = { inMs: 10_000, outMs: 22_000 };
  assert.deepEqual(nudge(p, 'in', -2_000, HOUR), { inMs: 8_000, outMs: 22_000 });
  assert.deepEqual(nudge(p, 'out', 2_000, HOUR), { inMs: 10_000, outMs: 24_000 });
  assert.deepEqual(nudge({ inMs: 1_000, outMs: 5_000 }, 'in', -2_000, HOUR), { inMs: 0, outMs: 5_000 });
  assert.deepEqual(nudge({ inMs: 1_000, outMs: 2_500 }, 'in', 2_000, HOUR), { inMs: 1_500, outMs: 2_500 });
  assert.deepEqual(nudge({ inMs: 1_000, outMs: HOUR - 1_000 }, 'out', 2_000, HOUR).outMs, 1_000 + CUT_MAX_MS);
  assert.deepEqual(nudge({ inMs: HOUR - 10_000, outMs: HOUR - 1_000 }, 'out', 2_000, HOUR), { inMs: HOUR - 10_000, outMs: HOUR });
  assert.deepEqual(nudge({ inMs: 0, outMs: CUT_MAX_MS }, 'in', -2_000, HOUR), { inMs: 0, outMs: CUT_MAX_MS });
});

test('find moments: picks close together share one cut for the video, each still its own clip', () => {
  const picks = [
    { inMs: 34 * 60_000, outMs: 34 * 60_000 + 19_000 },
    { inMs: 41 * 60_000, outMs: 41 * 60_000 + 12_000 },
    { inMs: 35 * 60_000, outMs: 35 * 60_000 + 21_000 },
    { inMs: 37 * 60_000, outMs: 37 * 60_000 + 12_000 },
    { inMs: 10 * 60_000, outMs: 10 * 60_000 + 30_000 },
  ];
  const g = cutGroups(picks);
  assert.deepEqual(
    g.map((x) => [x.inMs / 60_000, x.parts.length]),
    [
      [10, 1],
      [34, 3],
      [41, 1],
    ],
  );
  for (const x of g) assert.ok(x.outMs - x.inMs <= CUT_MAX_MS);
  assert.equal(g[1].outMs, 37 * 60_000 + 12_000);
  assert.deepEqual(cutGroups([]), []);
});

test('find moments: rare and valuable loot ranks above kills, a death above all', () => {
  const list = findMoments(
    [
      m(60_000, 'kill', 'Tekton went down'),
      m(300_000, 'drop', '44 x Grimy torstol (140k)', 139_964),
      { ...m(600_000, 'drop', 'Clue scroll (elite)'), rare: true },
      m(900_000, 'death', 'You died'),
      m(1_200_000, 'drop', 'Twisted bow (1.2b)', 1_200_000_000),
    ],
    HOUR,
  );
  assert.deepEqual(list.map((p) => p.label), ['You died', 'Clue scroll (elite)', 'Twisted bow (1.2b)', '44 x Grimy torstol (140k)', 'Tekton went down']);
  assert.ok(momentWeight({ kind: 'drop', amount: 100_000 }) > momentWeight({ kind: 'kill', amount: null }));
});

test('find moments: a hit is titled by who hit what when the words say so', () => {
  assert.equal(momentTitle({ kind: 'hit', label: 'Zezima hit 75 on Tekton (3 hits)', amount: 75 }), 'Zezima hit 75 on Tekton');
  assert.equal(momentTitle({ kind: 'hit', label: '3 hits, biggest 75 on an NPC', amount: 75 }), 'Hit 75');
  assert.equal(momentTitle({ kind: 'hit', label: 'Hit 60 on an NPC', amount: 60 }), 'Hit 60');
});
