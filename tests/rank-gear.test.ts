// Rank-up gear checks (lib/rankGear): the rules for passing, consent and how long a result lasts.
//
// Run: npx tsx --test tests/rank-gear.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { consentOpen, evaluateGear, gearHash, GEAR_PRESETS, isBrokenName, readAfter, stampValid, type Stamp } from '../src/lib/rankGear.ts';
import { cleanReq, type GearSpec } from '../src/lib/rankLadders.ts';
import { gearPresets } from '../src/lib/rankGearItems.ts';

const spec: GearSpec = {
  lines: [
    { slot: 'Weapon', options: [1, 2], rule: 'must' },
    { slot: 'Shield', options: [3], rule: 'can_miss' },
    { slot: 'Ring', options: [4], rule: 'can_miss' },
    { slot: 'Cape', options: [5], rule: 'staff' },
  ],
  allowMissing: 1,
  beyond: 'staff',
};
const holding = (ids: number[]) => (opts: number[]) => opts.some((o) => ids.includes(o));

test('must have, can be missing, staff decide', () => {
  assert.equal(evaluateGear(spec, holding([2, 3, 4, 5])).result, 'yes');
  assert.deepEqual(evaluateGear(spec, holding([3, 4, 5])), { result: 'no', missing: ['Weapon'] });
  assert.equal(evaluateGear(spec, holding([1, 5])).result, 'staff'); // two can-miss lines missing, one allowed
  assert.equal(evaluateGear({ ...spec, beyond: 'no' }, holding([1, 5])).result, 'no');
  assert.equal(evaluateGear(spec, holding([1, 3])).result, 'staff'); // ring may go, the cape is staff's call
});

test('a changed list is a new check', () => {
  const h = gearHash(spec);
  assert.equal(gearHash({ ...spec, lines: [...spec.lines].map((l) => ({ ...l, options: [...l.options].reverse() })) }), h);
  assert.notEqual(gearHash({ ...spec, allowMissing: 2 }), h);
  const now = Date.parse('2026-12-10T12:00:00Z');
  const stamp: Stamp = { r: 'yes', at: '2026-12-08T12:00:00Z', via: 'bank', h };
  assert.equal(stampValid(stamp, spec, now), true);
  assert.equal(stampValid(stamp, { ...spec, allowMissing: 0 }, now), false);
  assert.equal(stampValid({ ...stamp, at: '2026-11-30T12:00:00Z' }, spec, now), false); // older than a week
  assert.equal(consentOpen({ at: '2026-12-10T00:00:00Z', h }, spec, now), true);
  assert.equal(consentOpen({ at: '2026-12-08T00:00:00Z', h }, spec, now), false); // allowed two days ago, never opened
});

test('only a bank read after the go-ahead counts', () => {
  assert.equal(readAfter('2026-12-10T12:00:01Z', '2026-12-10T12:00:00Z'), true);
  assert.equal(readAfter('2026-12-10T11:59:59Z', '2026-12-10T12:00:00Z'), false);
  assert.equal(readAfter(null, '2026-12-10T12:00:00Z'), false);
});

test('broken gear never counts', () => {
  assert.ok(isBrokenName("Dharok's platebody 0"));
  assert.ok(isBrokenName('Torva full helm (damaged)') === false);
  assert.ok(isBrokenName('Broken pickaxe'));
  assert.ok(isBrokenName('Torag platebody (broken)'));
  assert.ok(!isBrokenName("Dharok's platebody 100"));
  assert.ok(!isBrokenName('Abyssal whip'));
});

test('gear needs clean, and every preset item exists', () => {
  assert.equal(cleanReq({ type: 'gear', gear: { lines: [] } }), null);
  const r = cleanReq({ type: 'gear', gear: { lines: [{ slot: 'Weapon', options: [4151, 4151, -1], rule: 'weird' }], allowMissing: 99 } });
  assert.deepEqual(r?.gear, { lines: [{ slot: 'Weapon', options: [4151], rule: 'must' }], allowMissing: 20, beyond: 'staff' });
  const presets = gearPresets();
  for (const p of presets) {
    const want = GEAR_PRESETS[p.key].lines;
    assert.equal(p.gear.lines.length, want.length, p.key);
    p.gear.lines.forEach((l, i) => assert.equal(l.options.length, want[i][2].length, `${p.key} ${l.slot}`));
  }
});
