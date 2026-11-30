import { test } from 'node:test';
import assert from 'node:assert/strict';

import { oneRaidEach, togetherRuns } from '../src/lib/bossRushRules.ts';
import {
  correctedGain,
  correctedRush,
  correctionLine,
  keptRaids,
  parseCorrection,
  raidKey,
  summarize,
} from '../src/lib/weeklyCorrectionsRules.ts';

const row = (kind: string, delta = 0, ref: string | null = null, undoneAt: string | null = null) => ({ kind, delta, ref, undoneAt });

test('only corrections in force count; undone ones are kept but ignored', () => {
  const c = summarize([row('gain', 500), row('gain', -200), row('gain', 9000, null, '2026-11-30 10:00:00'), row('kc', 3), row('deaths', -1), row('death_shot', 0, '42'), row('raid_kill', 0, 'chambers of xeric|1000')]);
  assert.equal(c.gain, 300);
  assert.equal(c.kc, 3);
  assert.equal(c.deaths, -1);
  assert.deepEqual([...c.removedDeathShots], [42]);
  assert.deepEqual([...c.removedRaids], ['chambers of xeric|1000']);
  assert.equal(c.any, true);
  assert.equal(summarize([row('gain', 5, null, '2026-11-30 10:00:00')]).any, false);
});

test('a skill or boss week gain moves by the correction and never goes below nothing', () => {
  assert.equal(correctedGain(1_000_000, 250_000), 1_250_000);
  assert.equal(correctedGain(1_000, -5_000), 0);
  assert.equal(correctedGain(40, 0), 40);
});

test('rush deaths: a removed death comes off, and a later push does not bring it back', () => {
  // Three deaths counted, one taken out by staff (its screenshot row is flagged).
  assert.equal(correctedRush({ kc: 0, deaths: 3 }, { kc: 0, deaths: 0 }, 1, 0).deaths, 2);
  // The plugin reports a NEW death: the counter goes to 4, the removed row stays removed.
  assert.equal(correctedRush({ kc: 0, deaths: 4 }, { kc: 0, deaths: 0 }, 1, 0).deaths, 3);
  // An untimed death taken off by hand.
  assert.equal(correctedRush({ kc: 0, deaths: 2 }, { kc: 0, deaths: -1 }, 0, 0).deaths, 1);
  assert.equal(correctedRush({ kc: 0, deaths: 0 }, { kc: 0, deaths: -3 }, 0, 0).deaths, 0);
});

test('rush kills: removed raid kills and a hand adjustment move the count, never below zero', () => {
  assert.equal(correctedRush({ kc: 10, deaths: 0 }, { kc: 0, deaths: 0 }, 0, 2).kc, 8);
  assert.equal(correctedRush({ kc: 10, deaths: 0 }, { kc: 5, deaths: 0 }, 0, 0).kc, 15);
  assert.equal(correctedRush({ kc: 1, deaths: 0 }, { kc: -9, deaths: 0 }, 0, 0).kc, 0);
});

test('a removed raid kill leaves the raid list, so its time and its synergy go with it', () => {
  const a: [string, number][] = [['Chambers of Xeric', 1_000], ['Chambers of Xeric', 50_000_000]];
  const b: [string, number][] = [['Chambers of Xeric', 1_000]];
  const before = togetherRuns(new Map([['a', a], ['b', b]]));
  assert.equal(before.length, 1);
  const kept = keptRaids(a, new Set([raidKey('Chambers of Xeric', 1_000)]));
  assert.deepEqual(oneRaidEach(kept).map(([, at]) => at), [50_000_000]);
  assert.equal(togetherRuns(new Map([['a', kept], ['b', b]])).length, 0, 'the shared run is gone');
  assert.deepEqual(keptRaids(a, new Set()), a);
});

test('input: a reason is required, kinds belong to their competition, amounts are checked', () => {
  const sotw = { type: 'skill', rush: false };
  const rush = { type: 'hunt', rush: true };
  assert.deepEqual(parseCorrection({ kind: 'gain', delta: 100, reason: ' wrong baseline ' }, sotw), { ok: true, kind: 'gain', ref: null, delta: 100, reason: 'wrong baseline' });
  assert.equal(parseCorrection({ kind: 'gain', delta: 100, reason: '  ' }, sotw).ok, false);
  assert.equal(parseCorrection({ kind: 'gain', delta: 0, reason: 'x' }, sotw).ok, false);
  assert.equal(parseCorrection({ kind: 'kc', delta: 2, reason: 'x' }, sotw).ok, false, 'kill counts are a rush correction');
  assert.equal(parseCorrection({ kind: 'gain', delta: 2, reason: 'x' }, { type: 'hunt', rush: false }).ok, false, 'a hunt is corrected through its drops');
  assert.deepEqual(parseCorrection({ kind: 'death_shot', ref: 42, reason: 'lag' }, rush), { ok: true, kind: 'death_shot', ref: '42', delta: 0, reason: 'lag' });
  assert.equal(parseCorrection({ kind: 'death_shot', ref: 'abc', reason: 'lag' }, rush).ok, false);
  assert.deepEqual(parseCorrection({ kind: 'raid_kill', ref: 'Chambers of Xeric|1000', reason: 'dup' }, rush), { ok: true, kind: 'raid_kill', ref: 'chambers of xeric|1000', delta: 0, reason: 'dup' });
  assert.equal(parseCorrection({ kind: 'nope', reason: 'x' }, rush).ok, false);
  assert.equal(parseCorrection({ kind: 'gain', delta: 5, reason: 'x' }, { type: 'efficiency', rush: false }).ok, false, 'efficiency is not offered yet');
  assert.equal(correctionLine({ kind: 'gain', delta: 1500, ref: null }, 'XP'), '+1,500 XP');
  assert.equal(correctionLine({ kind: 'raid_kill', delta: 0, ref: 'chambers of xeric|1' }, 'XP'), 'A chambers of xeric kill taken out');
});
