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
});

// Real lines from a recorded session (2026-12-11): a CoX CM with CoX Additions on, a ToB HM, an Expert ToA.
const realCox = [
  'Combat room `Tekton` complete! Duration: 1:07 Total: 1:07',
  'Puzzle `Crabs` complete! Duration: 1:06 Total: 2:14',
  'Puzzle `Ice demon` complete! Duration: 2:40 Total: 4:54',
  'Combat room `Shamans` complete! Duration: 1:31 Total: 6:26',
  'Upper level complete! Duration: 9:51',
  'Combat room `Vanguards` complete! Duration: 2:51 Total: 12:42',
  'Puzzle `Thieving` complete! Duration: 1:22 Total: 14:05',
  'Combat room `Vespula` complete! Duration: 1:28 Total: 15:34',
  'Puzzle `Tightrope` complete! Duration: 1:53 Total: 17:27',
  'Middle level complete! Duration: 17:44',
  'Combat room `Guardians` complete! Duration: 1:37 Total: 19:22',
  'Combat room `Vasa` complete! Duration: 1:36 Total: 20:58',
  'Combat room `Mystics` complete! Duration: 1:52 Total: 22:51',
  'Combat room `Muttadiles` complete! Duration: 2:33 Total: 25:24',
  'Lower level complete! Duration: 26:01',
];
const realTob = [
  "Wave 'The Maiden of Sugadinti' (Hard Mode) complete!Duration: 1:42 Total: 1:42",
  "Wave 'The Pestilent Bloat' (Hard Mode) complete!Duration: 1:32 Total: 3:14",
  "Wave 'The Nylocas' (Hard Mode) complete!Duration: 4:36 Total: 7:50",
  "Wave 'Sotetseg' (Hard Mode) complete!Duration: 2:38 Total: 10:28",
  "Wave 'Xarpus' (Hard Mode) complete!Duration: 2:43 Total: 13:11",
  "Wave 'The Final Challenge' (Hard Mode) complete!Duration: 5:01Theatre of Blood completion time: 18:11. Personal best: 17:11",
];
const realToa = [
  'Challenge complete: Path of Apmeken. Duration: 1:54. Total: 1:54',
  'Challenge complete: Ba-Ba. Duration: 3:47. Total: 5:41',
  'Challenge complete: Path of Scabaras. Duration: 0:56. Total: 6:37',
  'Challenge complete: Kephri. Duration: 5:21. Total: 11:58',
  'Challenge complete: Path of Crondis. Duration: 1:01. Total: 12:58',
  'Challenge complete: Zebak. Duration: 4:53. Total: 18:29',
  'Challenge complete: Path of Het. Duration: 0:53. Total: 19:23',
  'Challenge complete: Akkha. Duration: 5:50. Total: 25:13',
  'Challenge complete: The Wardens. Duration: 8:50Tombs of Amascut: Expert Mode challenge completion time: 34:04. Personal best: 21:04',
];

test('a recorded CoX, ToB and ToA read whole', () => {
  const cox = Object.fromEntries(roomTimes('cox', realCox, 31 * 60 + 40).map((t) => [t.room, t.sec]));
  assert.deepEqual(cox, {
    tekton: 67, crabs: 66, icedemon: 160, shamans: 91, upper: 591, vanguards: 171, thieving: 82, vespula: 88, middle: 473,
    tightrope: 113, guardians: 97, vasa: 96, mystics: 112, muttadiles: 153, lower: 497, olm: 339,
  });
  // Without CoX Additions only the game's floor lines come: floors and the Olm still read.
  const floors = roomTimes('cox', realCox.filter((l) => l.includes(' level ')), 1900).map((t) => t.room);
  assert.deepEqual(floors, ['upper', 'middle', 'lower', 'olm']);
  assert.deepEqual(roomTimes('tob', realTob).map((t) => [t.room, t.sec]), [['maiden', 102], ['bloat', 92], ['nylocas', 276], ['sotetseg', 158], ['xarpus', 163], ['verzik', 301]]);
  assert.deepEqual(roomTimes('toa', realToa).map((t) => [t.room, t.sec]), [['apmeken', 114], ['baba', 227], ['scabaras', 56], ['kephri', 321], ['crondis', 61], ['zebak', 293], ['het', 53], ['akkha', 350], ['wardens', 530]]);
});

test('TFA challenges read like ToA challenges (lines from screenshots)', () => {
  const lines = [
    'Challenge complete: Archive Guardian. Duration: 2:03.00. Total: 2:03.00. Personal best: 1:39.60',
    'Challenge complete: Bork. Duration: 3:01.20. Total: 5:25.20. Personal best: 2:36.60',
    "Challenge complete: The Dagon'hai. Duration: 4:00.00. Total: 13:00.00",
    'Challenge complete: Ocellus. Duration: 9:50.40. Total: 22:54.00. Personal best: 9:31.20',
  ];
  assert.deepEqual(roomTimes('tfa', lines).map((t) => [t.room, Math.round(t.sec * 10) / 10]), [['guardian', 123], ['bork', 181.2], ['dagonhai', 240], ['ocellus', 590.4]]);
  assert.equal(raidOffers('tfa', ['normal']).room, true);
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
});

test('the save check keeps a known room and refuses others', () => {
  const ok = validateConditions(shamans);
  assert.ok(ok.ok);
  assert.deepEqual(ok.ok && ok.value!.raids![0].room, { id: 'shamans', under: 180 });
  assert.equal(validateConditions({ v: 1, raids: [{ raid: 'cox', modes: ['normal'], room: { id: 'maiden', under: 60 } }] }).ok, false);
  assert.equal(validateConditions({ v: 1, raids: [{ raid: 'tfa', modes: ['normal'], room: { id: 'x', under: 60 } }] }).ok, false);
  assert.ok(validateConditions({ v: 1, raids: [{ raid: 'tfa', modes: ['normal'], room: { id: 'ocellus', under: 600 } }] }).ok);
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
  // "olm" alone names CoX; after a CoX it is the Great Olm's room.
  assert.deepEqual(parseRaidQuery('cox olm under 5:00').conditions.raids, [{ raid: 'cox', modes: ['normal', 'cm'], room: { id: 'olm', under: 300 } }]);
  assert.deepEqual(parseRaidQuery('tfa ocellus under 9:00').conditions.raids?.[0].room, { id: 'ocellus', under: 540 });
  assert.deepEqual(parseRaidQuery('tfa archive guardian under 2:00').conditions.raids?.[0].room, { id: 'guardian', under: 120 });
  assert.deepEqual(parseRaidQuery('cox upper floor under 10:00').conditions.raids?.[0].room, { id: 'upper', under: 600 });
});
