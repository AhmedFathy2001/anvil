// Pure tests for runs (lib/runKinds): Doom of Mokhaiotl delve levels and Colosseum / Inferno / Fight
// Caves waves reached, stored and judged as raid tiles but never shown as raids. The run choices and
// their keys, the depth and time rules (judged at the tile's depth only), supplies up to that depth,
// the tile-save checks, the facts parse and the match. No database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ANY_RAID_IDS } from '@/lib/tileCreatorConfig';
import { judgeRaidRun, pickWords, raidOffers, runSeconds, type TileConditions } from '@/lib/tileConditions';
import { conditionsKindError, raidKeys, validateConditions } from '@/lib/tileConditionsCheck';
import { isPlainRaidTile, normalizeConditions, parseRaidQuery } from '@/lib/raidQuery';
import { encounterUpTo } from '@/lib/gearRules';
import { RUN_KINDS, isRunConditions, runTileSentence } from '@/lib/runKinds';
import { parseFacts } from '@/lib/pluginFacts/parse';
import { matchFacts, type RaidTile } from '@/lib/pluginFacts/match';
import { raidText } from '@/lib/pluginFacts/plan';
import { RUN_ACTIVITIES } from '@/lib/timedActivities';
import { isRunTile, tileKindKey, tileKindLabel } from '@/lib/tileKinds';

const doom16: TileConditions = { v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 16, under: 20 * 60 }] };
// 16 delves cleared, delve 16 at 19:40; the whole descent (a failed delve 17 included) 23:10.
const sp16 = [60, 130, 210, 300, 400, 510, 630, 760, 840, 920, 990, 1050, 1110, 1150, 1170, 1180];

test('the run choices, their keys and labels; never part of any raid', () => {
  assert.deepEqual(
    RUN_KINDS.map((k) => [k.id, k.label, k.key, k.depth]),
    [
      ['doom', 'Delve level', 'doom of mokhaiotl', 'delve'],
      ['colo', 'Wave reached', 'fortis colosseum', 'wave'],
      ['inferno', 'Wave reached', 'inferno', 'wave'],
      ['caves', 'Wave reached', 'fight caves', 'wave'],
    ],
  );
  assert.deepEqual(raidKeys(doom16), ['doom of mokhaiotl']);
  // The plugin matches by substring.
  assert.ok(raidKeys({ v: 1, raids: [{ raid: 'caves', modes: ['normal'] }] })[0].includes('fight cave'));
  for (const id of ['doom', 'colo', 'inferno', 'caves'] as const) assert.ok(!ANY_RAID_IDS.includes(id));
  assert.ok(!(parseRaidQuery('5 any raid').conditions.raids ?? []).some((p) => !['cox', 'tob', 'toa', 'tfa'].includes(p.raid)));
  assert.ok(!RUN_ACTIVITIES.some((a) => ['doom of mokhaiotl', 'fortis colosseum', 'fight caves'].includes(a.key) && a.raid));
  assert.equal(raidOffers('doom', ['normal']).party, false);
  assert.equal(raidOffers('inferno', ['normal']).depth, true);
  // Words never call it a raid.
  assert.equal(pickWords(doom16.raids![0]), 'Doom of Mokhaiotl, delve 16, in 20:00 or less');
  assert.equal(runTileSentence(doom16, 3), 'Doom of Mokhaiotl, delve 16, in 20:00 or less, 3 times.');
  const stored = { tileType: 'raid', conditions: JSON.stringify(doom16) };
  assert.equal(isRunTile(stored), true);
  assert.equal(tileKindKey(stored), 'run');
  assert.equal(tileKindLabel(stored), 'Runs');
  assert.equal(isRunConditions(doom16), true);
});

test('a run counts only when it reached the depth; going deeper never hurts', () => {
  const c: TileConditions = { v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 16 }] };
  assert.equal(judgeRaidRun(c, { raid: 'doom', mode: 'normal', dl: 16, sp: sp16 }).ok, true);
  assert.equal(judgeRaidRun(c, { raid: 'doom', mode: 'normal', dl: 20 }).ok, true);
  assert.deepEqual(judgeRaidRun(c, { raid: 'doom', mode: 'normal', dl: 14 }), { ok: false, why: 'reached delve 14, needs 16' });
  assert.deepEqual(judgeRaidRun(c, { raid: 'doom', mode: 'normal' }), { ok: false, why: 'the delve reached was not seen' });
  const wave: TileConditions = { v: 1, raids: [{ raid: 'inferno', modes: ['normal'], depth: 30 }] };
  assert.deepEqual(judgeRaidRun(wave, { raid: 'inferno', mode: 'normal', dl: 29 }), { ok: false, why: 'reached wave 29, needs 30' });
  // A death after the depth doesn't fail a no-deaths tile: the run reached it alive.
  assert.equal(judgeRaidRun({ ...c, noDeaths: true }, { raid: 'doom', mode: 'normal', dl: 17, deaths: 1 }).ok, true);
});

test('the time is judged on when depth N was cleared, at most the limit', () => {
  assert.equal(judgeRaidRun(doom16, { raid: 'doom', mode: 'normal', dl: 17, sec: 1390, sp: sp16 }).ok, true);
  assert.equal(judgeRaidRun(doom16, { raid: 'doom', mode: 'normal', dl: 16, sp: [...sp16.slice(0, 15), 1200] }).ok, true);
  assert.deepEqual(judgeRaidRun(doom16, { raid: 'doom', mode: 'normal', dl: 16, sp: [...sp16.slice(0, 15), 1265] }), { ok: false, why: 'delve 16 took 21:05, needs 20:00 or less' });
  assert.deepEqual(judgeRaidRun(doom16, { raid: 'doom', mode: 'normal', dl: 16, sec: 900, sp: sp16.slice(0, 10) }), { ok: false, why: "the delve times weren't all seen" });
  assert.equal(runSeconds({ depth: 16 }, { sp: sp16 }), 1180);
  assert.equal(runSeconds({}, { sec: 1390, sp: sp16 }), 1390);
});

test('tile saves keep the depth in range, only on runs; runs and raids may share a tile', () => {
  const ok = validateConditions(doom16);
  assert.ok(ok.ok);
  assert.deepEqual(ok.ok && ok.value!.raids![0], { raid: 'doom', modes: ['normal'], under: 1200, depth: 16 });
  assert.ok(!validateConditions({ v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 0 }] }).ok);
  assert.ok(!validateConditions({ v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 301 }] }).ok);
  assert.ok(!validateConditions({ v: 1, raids: [{ raid: 'colo', modes: ['normal'], depth: 13 }] }).ok);
  assert.ok(validateConditions({ v: 1, raids: [{ raid: 'inferno', modes: ['normal'], depth: 69 }] }).ok);
  assert.ok(!validateConditions({ v: 1, raids: [{ raid: 'cox', modes: ['normal'], depth: 8 }] }).ok);
  const party = validateConditions({ v: 1, raids: [{ raid: 'doom', modes: ['normal'], party: { op: 'eq', n: 2 } }] });
  assert.ok(party.ok && !party.value!.raids![0].party);
  assert.equal(conditionsKindError('raid', { ...doom16, gear: { maxGp: 50_000_000 } } as TileConditions, false), null);
  // One tile may hold raids and runs, each judged its own way (the editor's Raids and waves picker).
  assert.equal(conditionsKindError('raid', { v: 1, raids: [...doom16.raids!, { raid: 'cox', modes: ['normal'] }] }, false), null);
  assert.equal(isPlainRaidTile({ v: 1, raids: [{ raid: 'doom', modes: ['normal'] }] }), false);
  assert.equal(normalizeConditions(doom16).raids![0].depth, 16);
});

test('the plugin fact: dl, sp, se and sd parsed, bad ones dropped', () => {
  const [f] = parseFacts([{ k: 'raid', key: 'Doom of Mokhaiotl', sec: 1390, dl: 16, sp: [60, 130.2], se: [0, -1], sd: [1, 2], deaths: 0, party: 1 }]);
  assert.deepEqual(
    { dl: (f as { dl?: number }).dl, sp: (f as { sp?: number[] }).sp, se: (f as { se?: number[] }).se, sd: (f as { sd?: number[] }).sd },
    { dl: 16, sp: [60, 131], se: [0, -1], sd: [1, 2] },
  );
  const [g] = parseFacts([{ k: 'raid', key: 'inferno', dl: 3, sp: [60, 50, 70], se: [0, -2] }]);
  assert.equal((g as { sp?: number[] }).sp, undefined);
  assert.equal((g as { se?: number[] }).se, undefined);
  assert.ok(!('sp' in parseFacts([{ k: 'raid', key: 'chambers of xeric', sec: 1 }])[0]));
});

test('supplies are cut to the depth', () => {
  const enc = { g: [1], e: [385, 385, 385], d: [2434] };
  assert.deepEqual(encounterUpTo(enc, 0, 1), { enc: { g: [1], e: [], d: [2434] }, unseen: [] });
  assert.deepEqual(encounterUpTo(enc, -1, 0).unseen, ['food']);
});

test('the match credits each tile at its own depth and refuses in plain words', () => {
  const tile = (conditions: TileConditions = doom16, compete?: string, tileId = 9, label = 'Doom 16'): RaidTile => ({ tileId, label, requiredAmount: 1, currentAmount: 0, keys: raidKeys(conditions), conditions, ...(compete ? { compete } : {}) });
  const deep = { k: 'raid' as const, key: 'doom of mokhaiotl', sec: 1390, dl: 17, sp: [...sp16, 1390], deaths: 1, party: 1 };
  // One deep run counts on a delve 10 tile and a delve 16 tile at once, each at its own time.
  const two = matchFacts([deep], { trackedRaids: [tile(), tile({ v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 10, under: 960 }] }, undefined, 10, 'Doom 10')] });
  assert.equal(two.credits.length, 2);
  assert.deepEqual(two.credits.map((c) => [c.raid!.sec, c.raid!.to]), [[1180, 16], [920, 10]]);
  assert.match(raidText(two.credits[0]).note, /Doom of Mokhaiotl, reached delve 17, delve 16 cleared at 19:40 of delve time/);
  assert.equal(raidText(two.credits[0]).title, 'BINGO RUN');
  const short = matchFacts([{ k: 'raid', key: 'doom of mokhaiotl', sec: 900, dl: 14, sp: sp16.slice(0, 14) }], { trackedRaids: [tile()] });
  assert.deepEqual(short.notes, ['Not counted: Doom 16: reached delve 14, needs 16.']);
  // A fastest tile ranks on delve 16's time, not the whole descent's.
  const fast = matchFacts([deep], { trackedRaids: [tile({ v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 16 }] }, 'fastest')] });
  assert.equal(fast.credits[0].runFacts?.sec, 1180);
  assert.equal(fast.credits[0].runFacts?.deaths, 0);
});

test('no food at wave 30 passes when they ate at wave 40; unseen supplies refuse', () => {
  const look = { name: (id: number) => (id === 385 ? 'Shark' : id === 2434 ? 'Prayer potion(4)' : undefined), price: () => undefined, fmt: (n: number) => `${n}` };
  const noFood: TileConditions = { v: 1, raids: [{ raid: 'inferno', modes: ['normal'], depth: 30 }], gear: { noFood: true } };
  const t = (): RaidTile => ({ tileId: 3, label: 'Inferno 30', requiredAmount: 1, currentAmount: 0, keys: raidKeys(noFood), conditions: noFood });
  const se = Array.from({ length: 45 }, (_, i) => (i < 39 ? 0 : 2));
  const sp = Array.from({ length: 45 }, (_, i) => (i + 1) * 60);
  const fact = { k: 'raid' as const, key: 'inferno', dl: 45, sp, se, sd: se.map(() => 0), enc: { g: [1], e: [385, 385] } };
  const ok = matchFacts([fact], { trackedRaids: [t()] }, look as never);
  assert.equal(ok.credits.length, 1, ok.notes.join(' '));
  const late = { ...fact, se: se.map((_, i) => (i < 29 ? 0 : 1)) };
  const bad = matchFacts([late], { trackedRaids: [t()] }, look as never);
  assert.equal(bad.credits.length, 0);
  assert.match(bad.notes[0], /you ate a Shark/);
  const unseen = matchFacts([{ ...fact, se: se.map(() => -1) }], { trackedRaids: [t()] }, look as never);
  assert.deepEqual(unseen.notes, ["Not counted: Inferno 30: what you ate by wave 30 wasn't seen."]);
});
