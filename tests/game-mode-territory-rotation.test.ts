// Pure tests for territory war's rotating regions (lib/gameModes/territory, territoryStarter,
// territoryMapPost, competeRules windows): which tile is live when, repeats, the windows results
// count in, keep vs open at a switch, the generator's counts and repeat flags, and that a board with
// no pools or rotation off plays exactly as before.
//
// Run: npx tsx --test tests/game-mode-territory-rotation.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { REGION_KEYS } from '@/lib/gameModes/territoryMap';
import {
  HOUR_MS, activeRegionTiles, nextRotationMs, poolNeed, regionOrder, regionPools, regionTiles, regionTilesAt, regionWindows, regionsToOpen, resolveCaptures,
  rotationSlot, slotDay, territoryWatchTiles, tileWhat,
} from '@/lib/gameModes/territory';
import { TERRITORY_CONTENT, planPoolFill, swapRow, territoryContentRows, territoryStarterRows } from '@/lib/gameModes/territoryStarter';
import { DEFAULT_TERRITORY, gameModeRulesError, parseTerritory } from '@/lib/gameModes/rules';
import { gainInWindow, inCompeteWindow, rankCompete, type CompeteRun } from '@/lib/competeRules';
import { mapPostText, todayTilesText } from '@/lib/gameModes/territoryMapPost';
import { TIMED_ACTIVITY_SUGGESTIONS } from '@/lib/timedActivities';
import { BOSSES } from '@/lib/constants';

const DAY = 24 * HOUR_MS;
const START = 20_000 * HOUR_MS;
// 11 starter tiles (ids 1..11, positions 0..10) and a Kourend pool of 1, 50, 51.
const board = [...Array.from({ length: 11 }, (_, i) => ({ id: i + 1, position: i })), { id: 50, position: 11 }, { id: 51, position: 12 }];
const rules = { regions: {}, pools: { kourend: [1, 50, 51] }, rotateHours: 24, onRotate: 'keep' as const };
const empty = () => Object.fromEntries(REGION_KEYS.map((k) => [k, null])) as Record<string, number | null>;

test('active tile: pool[slot % length], repeating in order; other regions keep their single tile', () => {
  assert.equal(activeRegionTiles(rules, board, START, START - HOUR_MS).kourend, 1, 'before the start: the first tile');
  assert.equal(activeRegionTiles(rules, board, START, START).kourend, 1);
  assert.equal(activeRegionTiles(rules, board, START, START + DAY - 1).kourend, 1);
  assert.equal(activeRegionTiles(rules, board, START, START + DAY).kourend, 50);
  assert.equal(activeRegionTiles(rules, board, START, START + 2 * DAY + 5).kourend, 51);
  assert.equal(activeRegionTiles(rules, board, START, START + 3 * DAY).kourend, 1, 'a short pool starts over');
  assert.equal(activeRegionTiles(rules, board, START, START + 4 * DAY).kourend, 50);
  // The pool's other tiles never fall to another region by position.
  for (const slot of [0, 1, 2, 3]) {
    const map = regionTilesAt(rules, board, slot);
    assert.equal(map.varlamore, 2);
    assert.equal(map.desert, 11);
    assert.equal(new Set(Object.values(map)).size, 11);
  }
  // 12h rotation: two tiles a day.
  const half = { ...rules, rotateHours: 12 };
  assert.equal(activeRegionTiles(half, board, START, START + 13 * HOUR_MS).kourend, 50);
  assert.equal(rotationSlot(half, START, START + DAY), 2);
  assert.equal(slotDay(half, 3), 2);
  assert.equal(nextRotationMs(rules, START, START + 7 * DAY, START + 5 * HOUR_MS), START + DAY);
  assert.equal(nextRotationMs(rules, START, START + 7 * DAY, START + 6 * DAY + 1), null, 'no switch at the very end');
  assert.equal(nextRotationMs({ rotateHours: 0 }, START, null, START), null);
});

test('regionOrder and pools: a tile sits in one pool only, tiles off the board drop out', () => {
  const pools = regionPools({ regions: {}, pools: { kourend: [1, 50, 999], varlamore: [50, 51] } }, board);
  assert.deepEqual(pools.kourend, [1, 50]);
  assert.deepEqual(pools.varlamore, [51]);
  const order = regionOrder(rules, board);
  assert.deepEqual(order.kourend, [1, 50, 51]);
  assert.deepEqual(order.fremennik, [3]);
});

test('windows: only the live tile window counts, and a repeated tile starts from nothing', () => {
  const w0 = regionWindows(rules, board, START, START + 3 * HOUR_MS).kourend!;
  assert.deepEqual([w0.tileId, w0.fromMs, w0.toMs], [1, START, START + DAY]);
  const w3 = regionWindows(rules, board, START, START + 3 * DAY + HOUR_MS).kourend!;
  assert.equal(w3.tileId, 1);
  assert.equal(w3.fromMs, START + 3 * DAY, 'the repeat window, not the first one');
  assert.equal(w3.index, 0);
  // A region with one tile has one window for the whole war.
  const one = regionWindows(rules, board, START, START + 5 * DAY).fremennik!;
  assert.deepEqual([one.fromMs, one.toMs], [START, null]);
  // Rotation off: one window, the pool's first tile.
  const off = regionWindows({ ...rules, rotateHours: 0 }, board, START, START + 5 * DAY).kourend!;
  assert.deepEqual([off.tileId, off.fromMs, off.toMs], [1, START, null]);

  // The window filter: a run from the earlier window is out, one inside is in.
  const win = { fromMs: w3.fromMs, toMs: w3.toMs };
  assert.equal(inCompeteWindow(START + HOUR_MS, win), false);
  assert.equal(inCompeteWindow(START + 3 * DAY + 2 * HOUR_MS, win), true);
  assert.equal(inCompeteWindow(START + 4 * DAY, win), false);
  assert.equal(inCompeteWindow(START, null), true, 'no window: everything counts, as before');
  // A hiscores gain counts from the window's opening.
  const stat = { ...win, gainAtStart: { 7: 40 } };
  assert.equal(gainInWindow(55, 7, stat), 15);
  assert.equal(gainInWindow(30, 7, stat), 0);
  assert.equal(gainInWindow(12, 8, stat), 12, 'a player with nothing captured counts in full');
  assert.equal(gainInWindow(55, 7, null), 55);

  // Ranked on the window only: team 2's old best on day 1 no longer holds the repeat window.
  const runs: CompeteRun[] = [
    { teamId: 2, playerId: 20, value: 60, at: START + HOUR_MS },
    { teamId: 1, playerId: 10, value: 95, at: START + 3 * DAY + 2 * HOUR_MS },
  ];
  const ranked = rankCompete('fastest', runs.filter((r) => inCompeteWindow(r.at, win)));
  assert.deepEqual(ranked.map((s) => s.teamId), [1]);
});

test('keep: the holder stays until a team allowed to attack beats them on the new tile', () => {
  const holdings = empty();
  holdings.kourend = 1;
  holdings.varlamore = 2;
  // A new window, nobody has a result: nothing moves.
  assert.deepEqual(resolveCaptures(holdings, { kourend: [] }, 'adjacent'), []);
  // The holder posts first and best: still theirs.
  assert.deepEqual(resolveCaptures(holdings, { kourend: [1, 2] }, 'adjacent'), []);
  // A bordering team beats them on the new tile: it changes hands.
  assert.deepEqual(resolveCaptures(holdings, { kourend: [2, 1] }, 'adjacent'), [{ region: 'kourend', from: 1, to: 2 }]);
  // Keep never opens a region at the switch.
  assert.deepEqual(regionsToOpen(rules, board, START, START + DAY + 5, [{ regionKey: 'kourend', fromMs: START }]), []);
});

test('open: a region on a new tile opens at the switch, once, and only regions that changed', () => {
  const open = { ...rules, onRotate: 'open' as const };
  const holds = [
    { regionKey: 'kourend', fromMs: START },
    { regionKey: 'fremennik', fromMs: START },
  ];
  // Day 1: the first window, nothing opens.
  assert.deepEqual(regionsToOpen(open, board, START, START + HOUR_MS, holds), []);
  // Day 2: Kourend changed tile, so its hold closes at the switch itself; Fremennik has one tile.
  assert.deepEqual(regionsToOpen(open, board, START, START + DAY + 7 * 60_000, holds), [{ region: 'kourend', atMs: START + DAY }]);
  // Taken again after the switch: stays taken (idempotent).
  assert.deepEqual(regionsToOpen(open, board, START, START + DAY + HOUR_MS, [{ regionKey: 'kourend', fromMs: START + DAY + 30 * 60_000 }]), []);
  // Unheld in between: the next result takes it (no holder to beat).
  const holdings = empty();
  assert.deepEqual(resolveCaptures(holdings, { kourend: [3] }, 'adjacent'), [{ region: 'kourend', from: null, to: 3 }]);
  // Rotation off: nothing opens even with 'open' chosen.
  assert.deepEqual(regionsToOpen({ ...open, rotateHours: 0 }, board, START, START + DAY + 5, holds), []);
});

test('the plugin watches only the live tile of a pool; the rest of the pool is not a plain tile', () => {
  const holdings = empty();
  const day1 = territoryWatchTiles({ ...rules, attack: 'adjacent' }, board, holdings, 1, { startMs: START, nowMs: START + HOUR_MS });
  assert.ok(day1.has(1) && !day1.has(50) && !day1.has(51));
  assert.equal(day1.size, 11);
  const day2 = territoryWatchTiles({ ...rules, attack: 'adjacent' }, board, holdings, 1, { startMs: START, nowMs: START + DAY + HOUR_MS });
  assert.ok(day2.has(50) && !day2.has(1) && !day2.has(51));
});

test('generator: tiles needed = ceil(length / rotation), drawn from the region list, short lists repeat and are flagged', () => {
  assert.equal(poolNeed({ rotateHours: 24 }, START, START + 7 * DAY), 7);
  assert.equal(poolNeed({ rotateHours: 12 }, START, START + 7 * DAY), 14);
  assert.equal(poolNeed({ rotateHours: 48 }, START, START + 5 * DAY), 3);
  assert.equal(poolNeed({ rotateHours: 24 }, START, START + 7 * DAY + HOUR_MS), 8);
  assert.equal(poolNeed({ rotateHours: 0 }, START, START + 7 * DAY), 1);
  assert.equal(poolNeed({ rotateHours: 24 }, null, null), 7, 'no dates: a week');

  const starter = territoryStarterRows();
  const k = planPoolFill('kourend', [starter[0].label!], 7);
  assert.equal(k.add.length, 6);
  assert.equal(k.size, 7);
  assert.equal(k.repeats, false);
  assert.ok(!k.add.some((r) => r.label === starter[0].label), 'never the same tile twice');
  // Kandarin has four: it stops at four and is flagged; its tiles repeat from day 5.
  const kan = planPoolFill('kandarin', [starter[4].label!], 7);
  assert.equal(kan.size, 4);
  assert.equal(kan.repeats, true);
  assert.equal(slotDay({ rotateHours: 24 }, kan.size), 5);
  // Days differ: consecutive tiles alternate Most and Fastest at the start of every list.
  for (const key of REGION_KEYS) {
    const rows = territoryContentRows(key);
    assert.notEqual(rows[0].compete, rows[1].compete, key);
  }
  // A full fill from nothing covers the need where the list allows.
  const desert = planPoolFill('desert', [], 7);
  assert.equal(desert.size, 7);
  // Swap: the next unused entry after the current one, null once the list is used up.
  const have = TERRITORY_CONTENT.kandarin.map((_, i) => territoryContentRows('kandarin')[i].label!);
  assert.equal(swapRow('kandarin', have[0], have), null);
  assert.equal(swapRow('kandarin', have[0], have.slice(0, 2))?.label, have[2]);
});

test('content lists: tracking that exists, labels lead with the region, first entry is the starter tile', () => {
  const starter = territoryStarterRows();
  REGION_KEYS.forEach((key, i) => {
    const rows = territoryContentRows(key);
    assert.equal(rows[0].label, starter[i].label);
    assert.equal(new Set(rows.map((r) => r.label)).size, rows.length, `${key} has a duplicate`);
    for (const row of rows) {
      assert.equal(row.points, 0);
      if (row.trackedStat) {
        assert.equal(row.compete, 'most');
        assert.ok(BOSSES.some((b) => b.key === row.trackedStat), `${key}: ${row.trackedStat}`);
      } else {
        assert.equal(row.compete, 'fastest');
        assert.ok(TIMED_ACTIVITY_SUGGESTIONS.includes(row.timedActivity!), `${key}: ${row.timedActivity}`);
      }
    }
  });
  assert.equal(tileWhat('Kourend: fastest Alchemical Hydra kill', 'kourend'), 'fastest Alchemical Hydra kill');
});

test('back-compat: no pools, or rotation off, is exactly the old board', () => {
  const parsed = parseTerritory({ regions: {}, flip: 'instant' })!;
  assert.deepEqual(parsed.pools, {});
  assert.equal(parsed.rotateHours, 0, 'a stored war without the setting never rotates');
  assert.equal(parsed.onRotate, 'keep');
  assert.equal(DEFAULT_TERRITORY.rotateHours, 0);
  const plain = { regions: { desert: 5 } };
  const tiles = Array.from({ length: 13 }, (_, i) => ({ id: 100 + i, position: 12 - i }));
  for (const slot of [0, 1, 5]) assert.deepEqual(regionTilesAt(plain, tiles, slot), regionTiles(plain, tiles));
  const at = { startMs: START, nowMs: START + 3 * DAY };
  const holdings = empty();
  holdings.desert = 1;
  assert.deepEqual(
    [...territoryWatchTiles({ ...plain, attack: 'adjacent', rotateHours: 24 }, tiles, holdings, 1, at)].sort(),
    [...territoryWatchTiles({ ...plain, attack: 'adjacent' }, tiles, holdings, 1)].sort(),
  );
  assert.deepEqual(regionsToOpen({ ...plain, rotateHours: 24, onRotate: 'open' }, tiles, START, START + 3 * DAY, [{ regionKey: 'desert', fromMs: START }]), []);
  // Pools with rotation off: the first of each pool, all war long.
  assert.equal(activeRegionTiles({ ...rules, rotateHours: 0 }, board, START, START + 6 * DAY).kourend, 1);
});

test('rules: pools, rotateHours and onRotate parse and validate', () => {
  const r = parseTerritory({ pools: { kourend: [3, 3, 4, -1, 'x'], 'Bad Key': [9], varlamore: [4, 5] }, rotateHours: 12, onRotate: 'open' })!;
  assert.deepEqual(r.pools, { kourend: [3, 4], varlamore: [5] });
  assert.equal(r.rotateHours, 12);
  assert.equal(r.onRotate, 'open');
  assert.equal(parseTerritory({ rotateHours: 7 })!.rotateHours, 0);
  assert.match(gameModeRulesError({ territory: { rotateHours: 7 } }) ?? '', /rotateHours/);
  assert.match(gameModeRulesError({ territory: { onRotate: 'later' } }) ?? '', /onRotate/);
  assert.equal(gameModeRulesError({ territory: { rotateHours: 24, onRotate: 'keep', pools: { kourend: [1] } } }), null);
});

test('daily map post: names today’s tiles, then the rule at the switch', () => {
  const standings = [{ teamId: 1, name: 'Wolves', color: '#fff', regions: 3, points: 50 }];
  const tiles = [
    { region: 'Fremennik', what: 'most Dagannoth Rex kills' },
    { region: 'Kandarin', what: 'fastest Kraken kill' },
    { region: 'Kourend', what: 'fastest Alchemical Hydra kill' },
    { region: 'Desert', what: 'most Tempoross kills' },
  ];
  const keep = todayTilesText({ tiles, onRotate: 'keep' });
  assert.equal(
    keep,
    "Today Fremennik's tile is most Dagannoth Rex kills, Kandarin's is fastest Kraken kill and Kourend's is fastest Alchemical Hydra kill. Full list on the event page. Holders keep their regions until a team beats them on the new tile.",
  );
  assert.match(todayTilesText({ tiles: tiles.slice(0, 1), onRotate: 'open' }), /^Today Fremennik's tile is most Dagannoth Rex kills\. Every region on a new tile opened up/);
  assert.ok(mapPostText(4, standings, { tiles, onRotate: 'keep' }).description.includes(keep));
  // Rotation off: the post is as before.
  assert.equal(mapPostText(4, standings).description, mapPostText(4, standings, null).description);
  assert.ok(!mapPostText(null, standings, { tiles, onRotate: 'keep' }).description.includes('Today'), 'the final post names no tiles');
  assert.ok(!keep.includes(' · '));
});
