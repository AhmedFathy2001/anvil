// The portrait phone layout's data (lib/spectate/portraitRules): orbs, pack and gear at the tick on
// screen, never a newer one.
//
// Run: npx tsx --test tests/spectate-portrait.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { portraitHudAt, portraitOrbs, stackLabel, wornItems, xpGained } from '../src/lib/spectate/portraitRules.ts';

const f = (ms: number, ui?: Record<string, unknown>): unknown[] => [ms, null, null, null, null, ui ?? null];

const frames = [
  f(0, { orbs: [80, 99, 50, 70, 100, 100], inv: [995, 1000, 4151, 1], eq: [-1, 0, -1, 0, -1, 0, 4151, 1] }),
  f(600),
  f(1200, { orbs: [20, 99, 50, 70, 40, 50, 1_000_001], xp: [3, 40, 0, 120] }),
  f(1800, { inv: [], xp: [0, 100] }),
];

test('the orbs, pack and gear are the newest at or before the tick on screen', () => {
  const at0 = portraitHudAt(frames, 1);
  assert.equal(at0.orbs?.hp, 80);
  assert.equal(at0.inv[0].id, 995);
  assert.equal(at0.inv[0].qty, 1000);
  assert.equal(at0.eq[3].id, 4151, 'the weapon slot');
  const at2 = portraitHudAt(frames, 2);
  assert.equal(at2.orbs?.hp, 20);
  assert.equal(at2.inv[1].id, 4151, 'the pack is unchanged until a newer one');
  // Never ahead: tick 2 does not see tick 3's emptied pack.
  assert.notEqual(at2.inv[0].id, -1);
  assert.equal(portraitHudAt(frames, 3).inv[0].id, -1);
  assert.equal(portraitHudAt([], 0).orbs, null);
});

test('orbs: four in the client order, low and venom marked', () => {
  const o = portraitOrbs(portraitHudAt(frames, 2).orbs);
  assert.deepEqual(o.map((x) => x.id), ['hp', 'prayer', 'run', 'spec']);
  assert.equal(o[0].low, true);
  assert.equal(o[0].poison, 'venom');
  assert.equal(o[2].value, 40);
  assert.equal(portraitOrbs(null).length, 0);
});

test('worn items in reading order, stacks as the client writes them, experience by skill up to the tick', () => {
  const worn = wornItems(portraitHudAt(frames, 0).eq);
  assert.deepEqual(worn.map((w) => w.label), ['Weapon']);
  assert.equal(stackLabel(1), null);
  assert.equal(stackLabel(1000)?.text, '1000');
  assert.equal(stackLabel(250_000)?.text, '250K');
  assert.equal(stackLabel(12_000_000)?.text, '12M');
  assert.deepEqual(xpGained(frames, 2).map((x) => [x.name, x.xp]), [['Attack', 120], ['Hitpoints', 40]]);
  assert.deepEqual(xpGained(frames, 3).map((x) => [x.name, x.xp]), [['Attack', 220], ['Hitpoints', 40]]);
  assert.deepEqual(xpGained(frames, 1), [], 'nothing past the tick on screen');
});
