// Boss stats the game keeps, and per-wave clears since tracking began (lib/gameValues).
//
// Run: node --experimental-strip-types --test tests/game-values.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  GAME_VALUES,
  cleanRuns,
  formatLogTime,
  formatTicks,
  gameStatsByPage,
  logTimeKey,
  splitLogTimes,
  gameValueMoves,
  isWaveKey,
  pluginGameValues,
  waveKey,
  WAVE_SINCE_KEY,
} from '../src/lib/gameValues.ts';
import { cleanProgress, progressSummary, progressUpdates } from '../src/lib/memberProgress.ts';

test('the shipped list is key + source only, every key unique, every var id checked against gameval', () => {
  const shipped = pluginGameValues();
  assert.equal(new Set(shipped.map((v) => v.key)).size, shipped.length);
  for (const v of shipped) assert.deepEqual(Object.keys(v).sort(), ['key', 'source']);
  const id = (key: string) => GAME_VALUES.find((v) => v.key === key)!.source;
  // runelite-api 1.13.9 VarPlayerID / VarbitID.
  assert.equal(GAME_VALUES.some((v) => v.key === 'doomDeepest'), false, 'DOM_DEEPEST_LEVEL is the last depth, not the deepest');
  assert.deepEqual(id('doomDelves'), { type: 'varp', id: 4807 });
  assert.deepEqual(id('doomLevel1'), { type: 'varp', id: 4808 });
  assert.deepEqual(id('doomLevel8'), { type: 'varp', id: 4815 });
  assert.deepEqual(id('doomLevel8Plus'), { type: 'varp', id: 4816 });
  assert.deepEqual(id('doomBest1'), { type: 'varbit', id: 17759 });
  assert.deepEqual(id('doomBest8Plus'), { type: 'varbit', id: 17767 });
  assert.deepEqual(id('colosseumHighestWave'), { type: 'varbit', id: 11410 });
  assert.deepEqual(id('colosseumWaves'), { type: 'varp', id: 4131 });
  assert.deepEqual(id('colosseumBestKill'), { type: 'varbit', id: 9811 });
  assert.deepEqual(id('colosseumLatestKill'), { type: 'varbit', id: 9812 });
  assert.deepEqual(id('colosseumGlory'), { type: 'varp', id: 4130 });
  // Sol failures are not collected (owner's call), nor TzHaar-Ket-Rak's challenges any more.
  assert.ok(!GAME_VALUES.some((v) => v.source.id === 9810));
  assert.ok(!GAME_VALUES.some((v) => v.key.startsWith('jadChallenge')));
});

test('the progress push accepts game values by key, inside their ceilings', () => {
  const clean = cleanProgress([
    { key: 'doomDelves', value: 1036 },
    { key: 'colosseumHighestWave', value: 13 }, // past the last wave: refused
    { key: 'jadChallenge3', value: 4 }, // dropped from the list: refused like any unknown key
    { key: 'somethingElse', value: 1 },
    { key: logTimeKey('Doom of Mokhaiotl', 'Personal Best'), value: 1 }, // only the clog route writes these
  ]);
  assert.deepEqual([...clean], [['doomDelves', 1036]]);
});

test('a client cannot write its own wave counts through the progress rows', () => {
  const clean = cleanProgress([
    { key: waveKey('colosseum', 12), value: 500 },
    { key: WAVE_SINCE_KEY, value: 1 },
    { key: 'waveRun.inferno', value: 9_999_999 },
  ]);
  assert.equal(clean.size, 0);
  assert.ok(isWaveKey(waveKey('inferno', 69)) && isWaveKey(WAVE_SINCE_KEY) && !isWaveKey('doomDelves'));
});

test('counts only rise; a best time only falls and never to 0; a latest time follows the game', () => {
  assert.equal(gameValueMoves('max', 10, 9), false);
  assert.equal(gameValueMoves('max', 10, 11), true);
  assert.equal(gameValueMoves('min', null, 0), false, '0 is "no time yet"');
  assert.equal(gameValueMoves('min', null, 500), true);
  assert.equal(gameValueMoves('min', 500, 480), true);
  assert.equal(gameValueMoves('min', 500, 520), false);
  assert.equal(gameValueMoves('latest', 500, 520), true);
  assert.equal(gameValueMoves('latest', 500, 0), false);

  const stored = new Map([['doomBest1', 100], ['colosseumLatestKill', 2500], ['doomDelves', 1000]]);
  const updates = progressUpdates(stored, new Map([['doomBest1', 90], ['colosseumLatestKill', 2600], ['doomDelves', 999]]));
  assert.deepEqual([...updates], [['doomBest1', 90], ['colosseumLatestKill', 2600]]);
});

test("game values and wave counts don't light up the account card", () => {
  const summary = progressSummary([{ key: 'doomDelves', value: 5 }, { key: waveKey('inferno', 1), value: 2 }]);
  assert.equal(summary.empty, true);
});

test('runs: known activity, waves in range, a sane start; the start time is the identity', () => {
  const now = Date.UTC(2026, 11, 5);
  const at = Date.UTC(2026, 11, 4, 20);
  const runs = cleanRuns([
    { a: 'fortis colosseum', from: 1, to: 7, at },
    { a: 'Inferno', from: 1, to: 69, at }, // no longer counted
    { a: 'fight cave', from: 30, to: 63, at }, // no longer counted
    { a: 'doom of mokhaiotl', from: 1, to: 8, at }, // lifetime per level comes from the game
    { a: 'fortis colosseum', from: 1, to: 13, at }, // no wave 13
    { a: 'fortis colosseum', from: 5, to: 4, at },
    { a: 'fortis colosseum', from: 1, to: 2, at: Date.UTC(2025, 5, 1) }, // before tracking existed
    { a: 'fortis colosseum', from: 1, to: 2, at: now + 3 * 86_400_000 }, // in the future
  ], now);
  assert.deepEqual(runs.map((r) => [r.activity.id, r.from, r.to, r.at]), [
    ['colosseum', 1, 7, at / 1000],
  ]);
  assert.deepEqual(cleanRuns(null), []);
});

test('ticks read as the game prints times', () => {
  assert.equal(formatTicks(100), '1:00.00');
  assert.equal(formatTicks(2453), '24:31.80');
  assert.equal(formatTicks(6001), '1:00:00.60');
});

test('a page shows what we hold and nothing we do not', () => {
  const stats = gameStatsByPage([
    { key: 'doomDeepest', value: 10 }, // stored before the list dropped it: kept, not shown
    { key: 'doomDelves', value: 1036 },
    { key: 'doomLevel1', value: 200 },
    { key: 'doomLevel8', value: 21 },
    { key: 'doomLevel8Plus', value: 11 },
    { key: 'doomBest1', value: 97 },
    { key: 'doomBest2', value: 0 },
    { key: 'colosseumWaves', value: 340 },
    { key: 'colosseumBestKill', value: 2453 },
    { key: waveKey('colosseum', 1), value: 40 },
    { key: waveKey('colosseum', 12), value: 3 },
    { key: WAVE_SINCE_KEY, value: Date.UTC(2026, 11, 5) / 1000 },
    { key: 'questPoints', value: 300 },
    { key: 'jadChallenge1', value: 6 }, // stored before the list dropped it: kept, not shown
    { key: waveKey('inferno', 3), value: 2 }, // likewise
    { key: logTimeKey('Doom of Mokhaiotl', 'Personal Best'), value: 57_200 },
  ]);
  assert.deepEqual(Object.keys(stats).sort(), ['Doom of Mokhaiotl', 'Fortis Colosseum']);
  const doom = stats['Doom of Mokhaiotl'];
  assert.deepEqual(doom.facts, [
    { label: 'Total delves', value: '1,036' },
    { label: 'Deep delves', value: '32' }, // level 8 and past it, together, as the log counts them
    { label: 'Personal best', value: '9:32', from: 'log' },
  ]);
  assert.deepEqual(doom.levels, [
    { level: '1', clears: 200, best: '0:58.20' },
    { level: '8', clears: 21, best: null },
    { level: '8+', clears: 11, best: null },
  ]);
  const col = stats['Fortis Colosseum'];
  assert.deepEqual(col.facts, [
    { label: 'Waves completed', value: '340' },
    { label: 'Best run time', value: '24:31.80' },
  ]);
  assert.deepEqual(col.waves, {
    since: '2026-12-05T00:00:00.000Z',
    lifetime: { label: 'Waves completed', value: 340 },
    cells: [{ wave: 1, clears: 40 }, { wave: 12, clears: 3 }],
  });
});

test('a page push: time lines come out of the counts, marked, in range', () => {
  const split = splitLogTimes({ 'Total delves': 1046, 'cs:Personal Best': 57_200, 'cs:Zero': 0, 'cs:Huge': 99_999_999, 'cs:': 5, 'cs:Junk 1': 500, 'cs:Junk 2': 600 });
  assert.deepEqual(split.counts, { 'Total delves': 1046 });
  assert.deepEqual(split.times, [{ label: 'Personal Best', centis: 57_200 }]);
});

test('log times print as the log does', () => {
  assert.equal(formatLogTime(57_200), '9:32');
  assert.equal(formatLogTime(6505), '1:05.05');
  assert.equal(formatLogTime(372_340), '1:02:03.40');
});
