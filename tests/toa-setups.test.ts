// Pure tests for a raid tile with two setups of the same raid: "<19 Solo / <17 4's Expert ToA", as the
// spreadsheet's conditions cell writes it and the editor's "+ Another ToA setup" makes it. Each clear
// the plugin reports goes through the facts parse and the match, and counts only when one setup takes
// it whole (party, level and time together). No database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readConditionsCell } from '@/lib/conditionsCell';
import { judgeRaidRun, type TileConditions } from '@/lib/tileConditions';
import { raidKeys } from '@/lib/tileConditionsCheck';
import { anotherSetup } from '@/lib/tileEditorTypes';
import { parseFacts } from '@/lib/pluginFacts/parse';
import { matchFacts, type RaidTile } from '@/lib/pluginFacts/match';

const CELL = 'toa 300+ solo under 19:00 or toa 300+ 4 man under 17:00';

function conditions(): TileConditions {
  const read = readConditionsCell(CELL);
  assert.ok(read.ok);
  return read.conditions!;
}

function tile(c: TileConditions): RaidTile {
  return { tileId: 38, label: '<19 Solo / <17 4’s Expert ToA', requiredAmount: 1, currentAmount: 0, keys: raidKeys(c), conditions: c };
}

/** A ToA clear as the plugin sends it: the total completion time in whole seconds, the party seen, the level at the chest. */
function clear(party: number, clock: string, lvl = 310) {
  const [m, s] = clock.split(':').map(Number);
  return parseFacts([{ k: 'raid', key: 'Tombs of Amascut: Expert Mode', sec: m * 60 + s, party, lvl, deaths: 0 }]);
}

test('the cell reads as two ToA setups, each its own party, level and time', () => {
  assert.deepEqual(conditions().raids, [
    { raid: 'toa', toa: { min: 300, entry: false }, party: { op: 'eq', n: 1 }, under: 19 * 60 },
    { raid: 'toa', toa: { min: 300, entry: false }, party: { op: 'eq', n: 4 }, under: 17 * 60 },
  ]);
  assert.ok(raidKeys(conditions()).includes('tombs of amascut: expert mode'));
});

test('a solo 18:59 counts', () => {
  const r = matchFacts(clear(1, '18:59'), { trackedRaids: [tile(conditions())] });
  assert.equal(r.credits.length, 1);
  assert.equal(r.notes.length, 0);
});

test('a 4-man 16:59 counts', () => {
  const r = matchFacts(clear(4, '16:59'), { trackedRaids: [tile(conditions())] });
  assert.equal(r.credits.length, 1);
});

test('a 4-man 17:30 does not count, and says it was the time', () => {
  const r = matchFacts(clear(4, '17:30'), { trackedRaids: [tile(conditions())] });
  assert.equal(r.credits.length, 0);
  assert.equal(r.notes.length, 1);
  // The 4-man setup is the one that nearly took it: its time is the reason, not "needs solo".
  assert.match(r.notes[0], /17:30, needs under 17:00/);
});

test('a 3-man 16:00 does not count: neither setup is a trio', () => {
  const r = matchFacts(clear(3, '16:00'), { trackedRaids: [tile(conditions())] });
  assert.equal(r.credits.length, 0);
  assert.match(r.notes[0], /party of 3/);
});

test('the edges: exactly the listed time is not under it; the level and a solo 4-man time', () => {
  const c = conditions();
  assert.equal(judgeRaidRun(c, { raid: 'toa', mode: 'expert', sec: 19 * 60, party: 1, lvl: 300 }).ok, false);
  assert.equal(judgeRaidRun(c, { raid: 'toa', mode: 'expert', sec: 17 * 60, party: 4, lvl: 300 }).ok, false);
  // Under 300 fails both setups, however fast.
  assert.equal(judgeRaidRun(c, { raid: 'toa', mode: 'normal', sec: 10 * 60, party: 1, lvl: 295 }).ok, false);
  // No level seen at the chest: never assumed.
  assert.equal(judgeRaidRun(c, { raid: 'toa', mode: 'expert', sec: 10 * 60, party: 1 }).ok, false);
  // No party seen: refused, not assumed solo.
  assert.equal(judgeRaidRun(c, { raid: 'toa', mode: 'expert', sec: 10 * 60, lvl: 300 }).ok, false);
  // The setup that took it comes back.
  const v = judgeRaidRun(c, { raid: 'toa', mode: 'expert', sec: 1000, party: 4, lvl: 400 });
  assert.ok(v.ok && v.pick.party?.n === 4);
});

test('the editor’s "+ Another setup" adds the same shape the cell writes', () => {
  const one: TileConditions = { v: 1, raids: [{ raid: 'toa', toa: { min: 300, entry: false }, party: { op: 'eq', n: 1 }, under: 19 * 60 }] };
  const two = anotherSetup(one, 'toa');
  assert.equal(two.raids!.length, 2);
  // A copy of the last setup of that raid, so only what differs needs changing.
  assert.deepEqual(two.raids![1], one.raids![0]);
  const edited: TileConditions = { ...two, raids: [two.raids![0], { ...two.raids![1], party: { op: 'eq', n: 4 }, under: 17 * 60 }] };
  assert.deepEqual(edited, conditions());
  // The copy is its own object: editing it leaves the first alone.
  assert.notEqual(two.raids![1], two.raids![0]);
});
