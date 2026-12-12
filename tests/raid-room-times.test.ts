// Pure tests for raid room times (lib/raidRooms): the game's room lines read into names and times,
// the "a room under a time" bar on a raid pick, its save check, the facts parse and the match. No database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roomTimes, clockToSeconds } from '@/lib/raidRooms';
import { judgeRaidRun, pickWords, raidOffers, type TileConditions } from '@/lib/tileConditions';
import { raidKeys, validateConditions } from '@/lib/tileConditionsCheck';
import { parseFacts } from '@/lib/pluginFacts/parse';
import { matchFacts, type RaidTile } from '@/lib/pluginFacts/match';

const coxLines = [
  'Combat room `Tekton` complete! Duration: 3:12 Total: 4:01',
  'Puzzle room `Crabs` complete! Duration: 1:02 Total: 5:40',
  'Combat room `Shamans` complete! Duration: 2:43 Total: 9:31',
];

test('room lines read into room times, CoX ToB and ToA', () => {
  assert.deepEqual(roomTimes('cox', coxLines), [
    { room: 'tekton', sec: 192 },
    { room: 'crabs', sec: 62 },
    { room: 'shamans', sec: 163 },
  ]);
  assert.deepEqual(roomTimes('tob', ["Wave 'The Maiden of Sugadinti' (Normal Mode) complete!Duration: 1:22.80Total: 1:22.80"]), [{ room: 'maiden', sec: 82.8 }]);
  assert.deepEqual(roomTimes('tob', ["Wave 'The Final Challenge' (Hard Mode) complete! Duration: 4:01 Total: 24:10"]), [{ room: 'verzik', sec: 241 }]);
  assert.deepEqual(roomTimes('toa', ['Challenge complete: The Wardens. Duration: 7:05. Total: 34:50']), [{ room: 'wardens', sec: 425 }]);
  assert.deepEqual(roomTimes('toa', ['Challenge complete: Path of Het. Duration: 1:30. Total: 3:00']), [{ room: 'het', sec: 90 }]);
  assert.equal(clockToSeconds('1:02:03'), 3723);
  assert.deepEqual(roomTimes('cox', null), []);
  assert.deepEqual(roomTimes('tfa', coxLines), []);
});

test('lines from an earlier unfinished raid are dropped when the total goes back down', () => {
  const lines = ['Combat room `Shamans` complete! Duration: 1:10 Total: 12:00', 'Combat room `Tekton` complete! Duration: 3:00 Total: 3:30', 'Combat room `Vasa` complete! Duration: 2:00 Total: 6:00'];
  assert.deepEqual(roomTimes('cox', lines).map((t) => t.room), ['tekton', 'vasa']);
});

const shamans: TileConditions = { v: 1, raids: [{ raid: 'cox', modes: ['normal', 'cm'], room: { id: 'shamans', under: 180 } }] };

test('a room under a time: judged on the room line, refused in words', () => {
  const run = { raid: 'cox' as const, mode: 'normal' as const, sec: 1800, rm: coxLines };
  assert.equal(judgeRaidRun(shamans, run).ok, true);
  const slow = judgeRaidRun({ v: 1, raids: [{ raid: 'cox', modes: ['normal'], room: { id: 'shamans', under: 150 } }] }, run);
  assert.deepEqual(slow, { ok: false, why: 'Shamans took 2:43, needs under 2:30' });
  const unseen = judgeRaidRun({ v: 1, raids: [{ raid: 'cox', modes: ['normal'], room: { id: 'vasa', under: 150 } }] }, run);
  assert.deepEqual(unseen, { ok: false, why: 'the Vasa room time was not seen' });
  assert.equal(pickWords(shamans.raids![0]), 'CoX Normal/CM, Shamans under 3:00');
  assert.equal(raidOffers('cox', ['normal']).room, true);
  assert.equal(raidOffers('tfa', ['normal']).room, false);
});

test('the save check keeps a known room and refuses others', () => {
  const ok = validateConditions(shamans);
  assert.ok(ok.ok);
  assert.deepEqual(ok.ok && ok.value!.raids![0].room, { id: 'shamans', under: 180 });
  assert.equal(validateConditions({ v: 1, raids: [{ raid: 'cox', modes: ['normal'], room: { id: 'maiden', under: 60 } }] }).ok, false);
  assert.equal(validateConditions({ v: 1, raids: [{ raid: 'tfa', modes: ['normal'], room: { id: 'x', under: 60 } }] }).ok, false);
});

test('the plugin fact carries its room lines to the match, which credits the room time', () => {
  const [fact] = parseFacts([{ k: 'raid', key: 'chambers of xeric', sec: 1800, party: 3, rm: coxLines }]) as never[];
  assert.deepEqual((fact as { rm: string[] }).rm, coxLines);
  const tile: RaidTile = { tileId: 7, label: 'Fast shamans', requiredAmount: 1, currentAmount: 0, keys: raidKeys(shamans), conditions: shamans };
  const out = matchFacts([fact], { trackedRaids: [tile] });
  assert.equal(out.credits.length, 1, out.notes.join(' '));
  assert.equal(out.credits[0].raid!.sec, 163);
});

test('the raid box reads and writes a room under a time', async () => {
  const { parseRaidQuery, raidQueryText, isPlainRaidTile } = await import('@/lib/raidQuery');
  const r = parseRaidQuery('5 cox shamans under 2:00');
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.conditions.raids?.[0].room, { id: 'shamans', under: 120 });
  assert.equal(isPlainRaidTile(r.conditions), false);
  const again = parseRaidQuery(raidQueryText(r.conditions, 5));
  assert.deepEqual(again.conditions.raids?.[0].room, { id: 'shamans', under: 120 });
  assert.deepEqual(parseRaidQuery('toa ice demon under 1:00').problems.length, 1);
  assert.deepEqual(parseRaidQuery('cox ice demon under 1:30').conditions.raids?.[0].room, { id: 'icedemon', under: 90 });
  assert.deepEqual(parseRaidQuery('toa wardens under 7:00').conditions.raids?.[0].room, { id: 'wardens', under: 420 });
});
