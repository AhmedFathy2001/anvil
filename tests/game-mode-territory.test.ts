// Pure tests for territory war (lib/gameModes/territory, territoryMap, territoryStarter): the map's
// borders and areas, who may attack what, who holds a region after a tick, home dealing, and points.
//
// Run: npx tsx --test tests/game-mode-territory.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AREAS, BORDERS, DISTANCES, REGIONS, REGION_KEYS, neighbours } from '@/lib/gameModes/territoryMap';
import {
  HOUR_MS, areasHeld, canAttack, dealHomes, flipDue, heldByTeam, incomePerHour, reachableRegions, regionTiles, regionWorth, resolveCaptures, territoryWatchTiles, resolveHolder, seedOf, territoryAwards, territoryPoints,
} from '@/lib/gameModes/territory';
import { TERRITORY_REGION_ORDER, TERRITORY_STARTER_WORTH, territoryStarterRows } from '@/lib/gameModes/territoryStarter';
import { TIMED_ACTIVITY_SUGGESTIONS } from '@/lib/timedActivities';
import { BOSSES } from '@/lib/constants';
import { competeError, isCompeteMeasure } from '@/lib/competeRules';
import { parseTerritory } from '@/lib/gameModes/rules';

test('the map: 11 regions, borders symmetric, no self or duplicate borders, connected', () => {
  assert.equal(REGIONS.length, 11);
  assert.equal(new Set(REGION_KEYS).size, 11);
  const seen = new Set<string>();
  for (const { a, b } of BORDERS) {
    assert.notEqual(a, b);
    const k = [a, b].sort().join('|');
    assert.ok(!seen.has(k), `duplicate border ${k}`);
    seen.add(k);
  }
  for (const r of REGION_KEYS) {
    assert.ok(neighbours(r).length > 0, `${r} borders nothing`);
    for (const n of neighbours(r)) assert.ok(neighbours(n).includes(r), `${r}–${n} not symmetric`);
  }
  for (const a of REGION_KEYS) for (const b of REGION_KEYS) assert.ok(DISTANCES[a][b] !== undefined, `${a} cannot reach ${b}`);
});

test('the map: every region in exactly one area, areas of 2 or 3', () => {
  const count = new Map<string, number>();
  for (const area of AREAS) {
    assert.ok(area.regions.length >= 2 && area.regions.length <= 3, area.key);
    for (const r of area.regions) count.set(r, (count.get(r) ?? 0) + 1);
  }
  for (const r of REGION_KEYS) assert.equal(count.get(r), 1, r);
});

test('regionTiles: mapped tiles stick, the rest go by position, missing tiles are null', () => {
  const tiles = Array.from({ length: 11 }, (_, i) => ({ id: 100 + i, position: 10 - i }));
  // By position: the lowest position first (id 110 at position 0).
  const plain = regionTiles({ regions: {} }, tiles);
  assert.equal(plain.kourend, 110);
  assert.equal(plain.desert, 100);
  const mapped = regionTiles({ regions: { desert: 110, kourend: 999 } }, tiles);
  assert.equal(mapped.desert, 110);
  // kourend's mapping is not on the board; its position tile (110) is taken, so the first free one.
  assert.equal(mapped.kourend, 109);
  assert.equal(new Set(Object.values(mapped)).size, 11);
  const few = regionTiles({ regions: {} }, tiles.slice(0, 3));
  assert.equal(Object.values(few).filter((v) => v != null).length, 3);
  assert.equal(few.desert, null);
});

test('canAttack: held, bordering, anywhere, and a team with nothing', () => {
  const held = new Set(['asgarnia']);
  assert.ok(canAttack('asgarnia', held, 'adjacent'));
  assert.ok(canAttack('misthalin', held, 'adjacent'));
  assert.ok(canAttack('karamja', held, 'adjacent'), 'by sea');
  assert.ok(!canAttack('morytania', held, 'adjacent'));
  assert.ok(canAttack('morytania', held, 'any'));
  assert.ok(canAttack('morytania', new Set(), 'adjacent'));
});

test('resolveHolder: best eligible team wins; ineligible results are skipped; no result keeps it', () => {
  const held = new Map<number, Set<string>>([[1, new Set(['asgarnia'])], [2, new Set(['kourend'])]]);
  // Team 2 is best on Misthalin but does not border it: team 1 takes it.
  assert.equal(resolveHolder('misthalin', null, [2, 1], held, 'adjacent'), 1);
  // Only an ineligible result: stays unclaimed.
  assert.equal(resolveHolder('misthalin', null, [2], held, 'adjacent'), null);
  // Anywhere: team 2 takes it.
  assert.equal(resolveHolder('misthalin', null, [2, 1], held, 'any'), 2);
  // The holder keeps it when nobody eligible beats it, and with no results at all.
  assert.equal(resolveHolder('asgarnia', 1, [2], held, 'adjacent'), 1);
  assert.equal(resolveHolder('asgarnia', 1, [], held, 'adjacent'), 1);
  // A team that is no longer in the event is skipped.
  assert.equal(resolveHolder('misthalin', null, [3, 1], held, 'adjacent', new Set([1, 2])), 1);
});

test('resolveCaptures: from the holdings the tick found, one region at a time per front', () => {
  const holdings = Object.fromEntries(REGION_KEYS.map((k) => [k, null])) as Record<string, number | null>;
  holdings.asgarnia = 1;
  holdings.morytania = 2;
  const caps = resolveCaptures(holdings, { misthalin: [1], desert: [1], morytania: [1] }, 'adjacent');
  // Misthalin borders Asgarnia; the desert only borders Misthalin, which team 1 does not hold yet.
  assert.deepEqual(caps, [{ region: 'misthalin', from: null, to: 1 }]);
  assert.equal(heldByTeam(holdings).get(1)?.size, 1);
});

test('flipDue: instant every tick; hourly on the first tick past each hour', () => {
  const h = 10 * HOUR_MS;
  assert.ok(flipDue('instant', h + 5, h));
  assert.ok(!flipDue('hourly', h + 30 * 60_000, h + 60_000));
  assert.ok(flipDue('hourly', h + HOUR_MS + 60_000, h + 30 * 60_000));
  assert.ok(flipDue('hourly', h + 60_000, null));
  assert.ok(!flipDue('hourly', h + 30 * 60_000, null));
});

test('dealHomes: spread apart, deterministic, keeps fixed homes, every team a different region', () => {
  const diameter = Math.max(...REGION_KEYS.flatMap((a) => REGION_KEYS.map((b) => DISTANCES[a][b])));
  const two = dealHomes([1, 2], new Map(), seedOf(7, 1, 2));
  const [a, b] = [...two.values()];
  assert.equal(DISTANCES[a][b], diameter, 'two teams start as far apart as the map goes');
  assert.deepEqual([...dealHomes([1, 2], new Map(), seedOf(7, 1, 2))], [...two]);
  const four = dealHomes([1, 2, 3, 4], new Map(), seedOf(9));
  assert.equal(new Set(four.values()).size, 4);
  const homes = [...four.values()];
  for (let i = 0; i < homes.length; i++) for (let j = i + 1; j < homes.length; j++) assert.ok(DISTANCES[homes[i]][homes[j]] >= 2, 'no two homes border');
  const fixed = dealHomes([1, 2, 3], new Map([[2, 'asgarnia']]), 5);
  assert.equal(fixed.get(2), 'asgarnia');
  for (const t of [1, 3]) assert.ok(DISTANCES.asgarnia[fixed.get(t)!] >= 2);
  const crowd = dealHomes(Array.from({ length: 13 }, (_, i) => i + 1), new Map(), 1);
  assert.equal(crowd.size, 11);
});

test('territoryPoints: clamps to the window, sums fractions before flooring, pays areas', () => {
  const start = 1_000 * HOUR_MS;
  const rules = { pointsPerHour: 1, areaBonus: 1 };
  const holds = [
    // 2.5 hours of Asgarnia, then lost.
    { region: 'asgarnia', teamId: 1, fromMs: start, toMs: start + 2.5 * HOUR_MS },
    // Held from before the start (clamped) for 1.5 hours of event time.
    { region: 'misthalin', teamId: 1, fromMs: start - HOUR_MS, toMs: start + 1.5 * HOUR_MS },
    // Still open: counts to now.
    { region: 'kourend', teamId: 2, fromMs: start, toMs: null },
  ];
  const pts = territoryPoints(holds, { startMs: start, endMs: start + 10 * HOUR_MS }, start + 3 * HOUR_MS, rules);
  // Team 1: 2.5 + 1.5 = 4 region-hours; the heartlands whole for 1.5 hours: 5.5 → 5.
  assert.equal(pts.get(1)?.points, 5);
  assert.equal(pts.get(1)?.areaHours, 1.5);
  assert.equal(pts.get(2)?.points, 3);
  // After the end, an open hold stops at the end.
  const late = territoryPoints(holds, { startMs: start, endMs: start + 10 * HOUR_MS }, start + 50 * HOUR_MS, rules);
  assert.equal(late.get(2)?.points, 10);
  // Twelve 5-minute holds make an hour.
  const bits = Array.from({ length: 12 }, (_, i) => ({ region: 'karamja', teamId: 3, fromMs: start + i * 10 * 60_000, toMs: start + i * 10 * 60_000 + 5 * 60_000 }));
  assert.equal(territoryPoints(bits, { startMs: start, endMs: null }, start + 5 * HOUR_MS, rules).get(3)?.points, 1);
  // Weights.
  const w = territoryPoints(holds, { startMs: start, endMs: null }, start + 2 * HOUR_MS, { pointsPerHour: 3, areaBonus: 10 });
  // Team 1: 2h asgarnia + 1.5h misthalin = 3.5 × 3 = 10.5, plus 1.5h area × 10 = 15: 25.5 → 25.
  assert.equal(w.get(1)?.points, 25);
});

test('income and whole areas', () => {
  const held = new Set(['kourend', 'varlamore', 'asgarnia']);
  assert.deepEqual(areasHeld(held), ['zeah']);
  assert.equal(incomePerHour(held, { pointsPerHour: 1, areaBonus: 2 }), 5);
});

test('starter board: 11 rows in region order, labels lead with the region, tracking that exists', () => {
  const rows = territoryStarterRows();
  assert.equal(rows.length, 11);
  assert.deepEqual([...TERRITORY_REGION_ORDER], [...REGION_KEYS]);
  rows.forEach((row, i) => {
    assert.ok(row.label?.startsWith(`${REGIONS[i].name}: `), row.label);
    assert.ok(isCompeteMeasure(row.compete));
    if (row.trackedStat) {
      assert.equal(row.compete, 'most');
      assert.equal(row.statType, 'boss');
      assert.ok(BOSSES.some((b) => b.key === row.trackedStat), row.trackedStat);
    } else {
      assert.equal(competeError(row.tileType, row.compete as 'fastest'), null);
      assert.ok(TIMED_ACTIVITY_SUGGESTIONS.includes(row.timedActivity!), row.timedActivity!);
    }
  });
});

test('rules: defaults parse', () => {
  const r = parseTerritory(true)!;
  assert.equal(r.flip, 'instant');
  assert.equal(r.homes, 'random');
  assert.equal(r.attack, 'adjacent');
});

test('region worth: a region can earn more than the base, missing ones earn the base', () => {
  const rules = { pointsPerHour: 1, areaBonus: 0, regionWorth: { kourend: 2 } };
  assert.equal(regionWorth('kourend', rules), 2);
  assert.equal(regionWorth('asgarnia', rules), 1);
  assert.equal(regionWorth('asgarnia', { pointsPerHour: 3 }), 3);
  assert.equal(incomePerHour(new Set(['kourend', 'asgarnia']), rules), 3);
  const start = 2_000 * HOUR_MS;
  const holds = [
    { region: 'kourend', teamId: 1, fromMs: start, toMs: null },
    { region: 'asgarnia', teamId: 1, fromMs: start, toMs: null },
  ];
  const pts = territoryPoints(holds, { startMs: start, endMs: null }, start + 4 * HOUR_MS, rules);
  // 4h × 2 + 4h × 1 = 12; regionHours stays plain hours.
  assert.equal(pts.get(1)?.points, 12);
  assert.equal(pts.get(1)?.regionHours, 8);
  // Boards made before worth existed score exactly as before.
  assert.equal(territoryPoints(holds, { startMs: start, endMs: null }, start + 4 * HOUR_MS, { pointsPerHour: 1, areaBonus: 0 }).get(1)?.points, 8);
});

test('parseTerritory keeps region worths, clamped, and defaults to none', () => {
  assert.deepEqual(parseTerritory({})!.regionWorth, {});
  const r = parseTerritory({ regionWorth: { kourend: 2, desert: 5000, 'Bad Key': 3, morytania: 'x' } })!;
  assert.deepEqual(r.regionWorth, { kourend: 2, desert: 1000 });
  for (const [k, v] of Object.entries(TERRITORY_STARTER_WORTH)) {
    assert.ok(REGION_KEYS.includes(k as never));
    assert.equal(v, 2);
  }
});

test('territoryAwards: longest hold, most captures (homes excluded), last-minute steal', () => {
  const start = 3_000 * HOUR_MS;
  const end = start + 48 * HOUR_MS;
  const holds = [
    // Homes open at the start: they count for the longest hold, not as captures.
    { regionKey: 'asgarnia', teamId: 1, fromMs: start, toMs: null },
    { regionKey: 'morytania', teamId: 2, fromMs: start, toMs: start + 10 * HOUR_MS },
    // Team 2 takes two regions, team 1 one.
    { regionKey: 'misthalin', teamId: 2, fromMs: start + 2 * HOUR_MS, toMs: null },
    { regionKey: 'desert', teamId: 2, fromMs: start + 5 * HOUR_MS, toMs: end - 20 * 60_000 },
    { regionKey: 'morytania', teamId: 1, fromMs: start + 10 * HOUR_MS, toMs: end - 50 * 60_000 },
    // The final hour: 50 minutes left, then 20.
    { regionKey: 'morytania', teamId: 2, fromMs: end - 50 * 60_000, toMs: null },
    { regionKey: 'desert', teamId: 1, fromMs: end - 20 * 60_000, toMs: null },
  ];
  const a = territoryAwards(holds, { startMs: start, endMs: end });
  assert.deepEqual(a.longestHold, { teamId: 1, region: 'asgarnia', hours: 48 });
  assert.deepEqual(a.mostCaptures, { teamId: 2, count: 3 });
  assert.deepEqual(a.lastSteal, { teamId: 1, region: 'desert', minutesLeft: 20 });
  // Hidden teams are left out.
  const b = territoryAwards(holds, { startMs: start, endMs: end }, (t) => t === 2);
  assert.equal(b.longestHold?.teamId, 2);
  assert.equal(b.lastSteal?.minutesLeft, 50);
});

test('reachableRegions: held plus borders on adjacent, everything on any or when holding nothing', () => {
  const holdings = Object.fromEntries(REGION_KEYS.map((k) => [k, null])) as Record<string, number | null>;
  holdings.asgarnia = 1;
  holdings.kourend = 2;
  assert.deepEqual(
    [...reachableRegions(1, holdings, 'adjacent')].sort(),
    ['asgarnia', 'fremennik', 'kandarin', 'karamja', 'misthalin', 'wilderness'],
  );
  // A rival's region that borders yours is still reachable: that is how you take it.
  holdings.misthalin = 2;
  assert.ok(reachableRegions(1, holdings, 'adjacent').has('misthalin'));
  assert.equal(reachableRegions(1, holdings, 'any').size, REGION_KEYS.length);
  // Team 3 holds nothing: it may strike anywhere.
  assert.equal(reachableRegions(3, holdings, 'adjacent').size, REGION_KEYS.length);
});

test('territoryWatchTiles: only reachable region tiles, extras kept, map changes move the set', () => {
  // 13 board cells: the first 11 decide regions in board order, the last two decide none.
  const tiles = Array.from({ length: 13 }, (_, i) => ({ id: 100 + i, position: i }));
  const rules = { regions: {}, attack: 'adjacent' as const };
  const byRegion = regionTiles(rules, tiles);
  const holdings = Object.fromEntries(REGION_KEYS.map((k) => [k, null])) as Record<string, number | null>;

  // Before the start nobody holds anything: the whole board.
  assert.equal(territoryWatchTiles(rules, tiles, holdings, 1).size, 13);

  holdings.morytania = 1;
  const watch = territoryWatchTiles(rules, tiles, holdings, 1);
  const expect = new Set([byRegion.morytania, byRegion.misthalin, byRegion.desert, 111, 112]);
  assert.deepEqual([...watch].sort(), [...expect].sort());
  assert.ok(!watch.has(byRegion.kourend!));

  // The team takes Misthalin: its borders open up.
  holdings.misthalin = 1;
  const after = territoryWatchTiles(rules, tiles, holdings, 1);
  assert.ok(after.has(byRegion.asgarnia!) && after.has(byRegion.wilderness!));
  assert.ok(!after.has(byRegion.kourend!));

  // Attack 'any': every tile.
  assert.equal(territoryWatchTiles({ ...rules, attack: 'any' }, tiles, holdings, 1).size, 13);

  // Lose everything: strike anywhere again.
  holdings.morytania = 2;
  holdings.misthalin = 2;
  assert.equal(territoryWatchTiles(rules, tiles, holdings, 1).size, 13);
});

test('territoryWatchTiles: host-mapped regions follow the rules, not board order', () => {
  const tiles = Array.from({ length: 11 }, (_, i) => ({ id: 200 + i, position: i }));
  const rules = { regions: { desert: 200 }, attack: 'adjacent' as const };
  const holdings = Object.fromEntries(REGION_KEYS.map((k) => [k, null])) as Record<string, number | null>;
  holdings.desert = 7;
  const watch = territoryWatchTiles(rules, tiles, holdings, 7);
  assert.ok(watch.has(200), 'the home region tile');
  const byRegion = regionTiles(rules, tiles);
  for (const n of neighbours('desert')) assert.ok(watch.has(byRegion[n]!));
  assert.equal(watch.size, 1 + neighbours('desert').length);
});
