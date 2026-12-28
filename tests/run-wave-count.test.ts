// Counting runs by their waves: a boss of the week's rule (lib/runCount) and a bingo run tile's
// waves pick (RaidPick.waves), from the plugin's run fact to the amount credited.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { competitionStat } from '@/lib/weeklyMetric';
import { counterCut, counterStart, parseRunCount, runCountCredit, runCountFromInput, runCountOf, runCountWords, runOfMetric } from '@/lib/runCount';
import { judgeRaidRun, pickWords, type TileConditions } from '@/lib/tileConditions';
import { raidKeys, validateConditions } from '@/lib/tileConditionsCheck';
import { parseFacts } from '@/lib/pluginFacts/parse';
import { matchFacts, type RaidTile } from '@/lib/pluginFacts/match';
import { RUN_KINDS, runTileSentence } from '@/lib/runKinds';
import { conditionsCell, readConditionsCell } from '@/lib/conditionsCell';

test('a run adds its waves in range, or one when it reached the wave', () => {
  assert.equal(runCountCredit({ by: 'waves' }, 11), 11);
  assert.equal(runCountCredit({ by: 'waves', upTo: 8 }, 11), 8);
  assert.equal(runCountCredit({ by: 'waves', upTo: 8 }, 5), 5);
  assert.equal(runCountCredit({ by: 'waves', from: 9 }, 12), 4);
  assert.equal(runCountCredit({ by: 'waves', from: 9 }, 8), 0);
  assert.equal(runCountCredit({ by: 'runs', from: 6 }, 6), 1);
  assert.equal(runCountCredit({ by: 'runs', from: 6 }, 12), 1);
  assert.equal(runCountCredit({ by: 'runs', from: 8 }, 7), 0);
  assert.equal(runCountCredit({ by: 'waves' }, null), 0);
});

test('a bonus for every so many waves in one run, never across runs', () => {
  const rule = { by: 'waves', bonus: { every: 8, add: 1 } } as const;
  assert.deepEqual([1, 7, 8, 15, 16, 24].map((dl) => runCountCredit(rule, dl)), [1, 7, 9, 16, 18, 27]);
  assert.equal(runCountCredit({ ...rule, from: 3 }, 9), 7, 'only waves that count earn it');
  assert.equal(runCountCredit({ by: 'waves', upTo: 8, bonus: { every: 4, add: 3 } }, 20), 14);
  assert.deepEqual(runCountFromInput('doom', rule), { ok: true, value: rule });
  assert.equal(runCountFromInput('doom', { by: 'waves', bonus: { every: 1, add: 1 } }).ok, false);
  assert.equal(runCountFromInput('doom', { by: 'waves', bonus: { every: 8, add: 999 } }).ok, false);
  assert.equal(runCountWords('doom', rule), 'Delves cleared (+1 for every 8 in one run)');
});

test('starting at wave 3: only the waves from there on, or the whole run once it gets there', () => {
  const runs = [2, 3, 5];
  assert.deepEqual(runs.map((dl) => runCountCredit({ by: 'waves', from: 3 }, dl)), [0, 1, 3]);
  assert.deepEqual(runs.map((dl) => runCountCredit({ by: 'waves', min: 3 }, dl)), [0, 3, 5]);
  assert.equal(runCountFromInput('doom', { by: 'waves', min: 16, upTo: 8 }).ok, false);
});

test('a run must reach the minimum to count, and then counts in full', () => {
  const rule = { by: 'waves', min: 16, bonus: { every: 8, add: 1 } } as const;
  assert.deepEqual([1, 15, 16, 17].map((dl) => runCountCredit(rule, dl)), [0, 0, 18, 19]);
  assert.deepEqual(runCountFromInput('doom', rule), { ok: true, value: rule });
  assert.deepEqual(runCountFromInput('doom', { by: 'waves', min: 1 }), { ok: true, value: { by: 'waves' } });
  assert.equal(runCountFromInput('colo', { by: 'waves', min: 13 }).ok, false);
  assert.equal(runCountWords('doom', rule), 'Delves cleared (only runs reaching delve 16, +1 for every 8 in one run)');
});

test('only a run boss on its own can count waves, and the rule is checked', () => {
  assert.equal(runOfMetric('boss', 'solHeredit'), 'colo');
  assert.equal(runOfMetric('boss', 'doomOfMokhaiotl'), 'doom');
  assert.equal(runOfMetric('boss', 'zulrah'), null);
  assert.equal(runOfMetric('boss', 'solHeredit,zulrah'), null);
  assert.deepEqual(runCountFromInput('colo', { by: 'kc' }), { ok: true, value: null });
  assert.deepEqual(runCountFromInput('colo', { by: 'waves', from: 1, upTo: 8 }), { ok: true, value: { by: 'waves', upTo: 8 } });
  assert.deepEqual(runCountFromInput('doom', { by: 'runs', from: 8 }), { ok: true, value: { by: 'runs', from: 8 } });
  assert.equal(runCountFromInput('colo', { by: 'waves', upTo: 13 }).ok, false);
  assert.equal(runCountFromInput('colo', { by: 'waves', from: 6, upTo: 3 }).ok, false);
  assert.equal(runCountFromInput(null, { by: 'waves' }).ok, false);
  assert.equal(runCountWords('colo', { by: 'waves', upTo: 8 }), 'Waves cleared (waves 1 to 8 count)');
  assert.equal(runCountWords('doom', { by: 'waves', from: 9 }), 'Delves cleared (delves 9 and deeper count)');
  assert.equal(runCountWords('doom', { by: 'runs', from: 8 }), 'Runs reaching delve 8');
});

test('a wave-counted competition is not read off the hiscores; a kills one still is', () => {
  const waves = { type: 'boss', metric: 'solHeredit', runCount: JSON.stringify({ by: 'waves', upTo: 8 }) };
  assert.equal(competitionStat(waves), null);
  assert.deepEqual(runCountOf(waves), { run: 'colo', rule: { by: 'waves', upTo: 8 } });
  assert.deepEqual(competitionStat({ type: 'boss', metric: 'solHeredit', runCount: null }), { type: 'boss', metric: 'solHeredit' });
  // A stored rule on a boss that isn't a run (a retarget gone wrong) is ignored: kills as usual.
  assert.equal(parseRunCount(JSON.stringify({ by: 'waves' }), 'boss', 'zulrah'), null);
  assert.deepEqual(competitionStat({ type: 'boss', metric: 'zulrah', runCount: JSON.stringify({ by: 'waves' }) }), { type: 'boss', metric: 'zulrah' });
});

const coloWaves: TileConditions = { v: 1, raids: [{ raid: 'colo', modes: ['normal'], waves: { upTo: 8 } }] };
const coloKey = RUN_KINDS.find((k) => k.id === 'colo')!.key;

test('a bingo waves pick: saved, said, and judged on any run that cleared a wave in range', () => {
  const saved = validateConditions(coloWaves);
  assert.ok(saved.ok);
  assert.deepEqual(saved.ok && saved.value!.raids![0].waves, { upTo: 8 });
  assert.equal(validateConditions({ v: 1, raids: [{ raid: 'colo', modes: ['normal'], waves: {}, depth: 6 }] }).ok, false);
  assert.equal(validateConditions({ v: 1, raids: [{ raid: 'tob', modes: ['normal'], waves: {} }] }).ok, false);
  assert.equal(pickWords(coloWaves.raids![0]), 'Fortis Colosseum, waves cleared, waves 1 to 8 count');
  assert.equal(runTileSentence(coloWaves, 30), 'Fortis Colosseum, 30 waves cleared, waves 1 to 8 count.');
  assert.equal(judgeRaidRun(coloWaves, { raid: 'colo', mode: 'normal', dl: 3, deaths: 1 }).ok, true);
  const deep: TileConditions = { v: 1, raids: [{ raid: 'doom', modes: ['normal'], waves: { from: 9 } }] };
  assert.equal(judgeRaidRun(deep, { raid: 'doom', mode: 'normal', dl: 8 }).ok, false);
});

test('the plugin run fact credits its waves in range to the tile', () => {
  const tile: RaidTile = { tileId: 9, label: 'Colo waves', requiredAmount: 30, currentAmount: 0, keys: raidKeys(coloWaves), conditions: coloWaves };
  const [fact] = parseFacts([{ k: 'raid', key: coloKey, dl: 11, sec: 1500, sp: [60, 120, 200, 300, 400, 500, 600, 700, 800, 900, 1000] }]) as never[];
  const out = matchFacts([fact], { trackedRaids: [tile] });
  assert.equal(out.credits.length, 1, out.notes.join(' '));
  assert.equal(out.credits[0].amount, 8);
  assert.equal(out.credits[0].have, 8);
  // A report past the last wave counts as the last wave, never more.
  const open: TileConditions = { v: 1, raids: [{ raid: 'colo', modes: ['normal'], waves: {} }] };
  const [huge] = parseFacts([{ k: 'raid', key: coloKey, dl: 900 }]) as never[];
  const big = matchFacts([huge], { trackedRaids: [{ tileId: 10, label: 'All waves', requiredAmount: 100, currentAmount: 0, keys: raidKeys(open), conditions: open }] });
  assert.equal(big.credits[0]?.amount, 12);
});

test('the spreadsheet cell reads and writes a wave range', () => {
  const read = readConditionsCell('colosseum waves 1-8');
  assert.ok(read.ok, !read.ok ? read.error : '');
  assert.deepEqual(read.ok && read.conditions!.raids![0].waves, { upTo: 8 });
  assert.equal(conditionsCell(coloWaves), 'colosseum waves 1-8');
  const deep = readConditionsCell('doom delves 9+');
  assert.deepEqual(deep.ok && deep.conditions!.raids![0].waves, { from: 9 });
  // A depth is still a depth.
  const reach = readConditionsCell('colosseum wave 12');
  assert.equal(reach.ok && reach.conditions!.raids![0].depth, 12);
});

test('the counter check: a cut only when the waves outrun what the game counted', () => {
  assert.equal(counterStart(100, 11), 89);
  assert.equal(counterStart(5, 11), 0);
  assert.equal(counterCut(8, 11, 22), null);
  assert.equal(counterCut(8, 11, 11), null);
  assert.deepEqual(counterCut(24, 36, 12), { score: 8, raw: 36, rose: 12 });
  assert.deepEqual(counterCut(10, 10, -3), { score: 0, raw: 10, rose: 0 });
});
