// Pure tests for Point Hunt region unlocks (lib/regionUnlocks): the thresholds and the settings line,
// how many regions a score earns, the pick rules, the lock rule, the auto-tag map and the rules key.
//
// Run: npx tsx --test tests/region-unlocks.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ANYWHERE, CONTENT_REGION, DEFAULT_REGION_UNLOCKS, autoRegion, heldRegions, lockedReason, parseRegionUnlocks, pickRefusal,
  regionArt, regionAutoLine, regionOpen, regionPlanLine, regionProgress, regionUnlocksError, regionsAllowed, tileRegion, unlockThresholds,
  type RegionUnlockRules,
} from '@/lib/regionUnlocks';
import { REGION_KEYS } from '@/lib/gameModes/territoryMap';
import { BOSSES } from '@/lib/constants';
import { parseEventRules, validateEventRules } from '@/lib/eventRules';

const R = (p: Partial<RegionUnlockRules> = {}): RegionUnlockRules => ({ ...DEFAULT_REGION_UNLOCKS, ...p });

test('even steps: up to 4 regions, one every 200', () => {
  assert.deepEqual(unlockThresholds(R()), [200, 400, 600]);
  assert.equal(regionPlanLine(R()), 'Start with 1, unlock at 200, 400 and 600 points.');
  assert.equal(regionPlanLine(R({ max: 2, every: 150 })), 'Start with 1, unlock at 150 points.');
  assert.equal(regionPlanLine(R({ max: 1 })), 'Every team keeps its starting region. No unlocks.');
  assert.deepEqual(unlockThresholds(R({ max: 1 })), []);
});

test('custom thresholds win, carry on in even steps when short, and always climb', () => {
  assert.deepEqual(unlockThresholds(R({ thresholds: [100, 300, 600] })), [100, 300, 600]);
  assert.deepEqual(unlockThresholds(R({ max: 6, thresholds: [100, 300, 600] })), [100, 300, 600, 800, 1000]);
  assert.deepEqual(unlockThresholds(R({ max: 3, thresholds: [100, 300, 600] })), [100, 300]);
  assert.deepEqual(unlockThresholds(R({ thresholds: [300, 200, 250] })), [300, 301, 302]);
});

test('regions earned by points: the start plus one per threshold reached', () => {
  const r = R();
  assert.equal(regionsAllowed(r, 0), 1);
  assert.equal(regionsAllowed(r, 199), 1);
  assert.equal(regionsAllowed(r, 200), 2);
  assert.equal(regionsAllowed(r, 342), 2);
  assert.equal(regionsAllowed(r, 600), 4);
  assert.equal(regionsAllowed(r, 99999), 4);
});

test('progress: a pick waiting, the next threshold, and the max', () => {
  const r = R();
  assert.deepEqual(regionProgress(r, 342, 1), { allowed: 2, held: 1, pending: 1, reached: 200, next: 400, toGo: 58, full: false });
  assert.deepEqual(regionProgress(r, 342, 2), { allowed: 2, held: 2, pending: 0, reached: null, next: 400, toGo: 58, full: false });
  const done = regionProgress(r, 700, 4);
  assert.equal(done.pending, 0);
  assert.equal(done.next, null);
  assert.equal(done.full, true);
  // The starting pick (nothing held yet) owes one with no threshold.
  assert.deepEqual(regionProgress(r, 0, 0), { allowed: 1, held: 0, pending: 1, reached: null, next: 200, toGo: 200, full: false });
});

test('picking: start before the event, later picks only when earned, never past max, never twice', () => {
  const r = R();
  const base = { rules: r, points: 0, started: false, ended: false };
  assert.equal(pickRefusal({ ...base, region: 'kourend', held: new Set() }), null);
  assert.equal(pickRefusal({ ...base, region: 'kourend', held: new Set(['misthalin']) }), 'Picks open once the event starts.');
  assert.equal(pickRefusal({ ...base, started: true, points: 150, region: 'kourend', held: new Set(['misthalin']) }), 'Your next pick opens at 200 points.');
  assert.equal(pickRefusal({ ...base, started: true, points: 200, region: 'kourend', held: new Set(['misthalin']) }), null);
  assert.equal(pickRefusal({ ...base, started: true, points: 200, region: 'misthalin', held: new Set(['misthalin']) }), 'Misthalin is already yours.');
  assert.equal(pickRefusal({ ...base, started: true, points: 900, region: 'desert', held: new Set(['misthalin', 'kourend', 'asgarnia', 'karamja']) }), 'Your team holds all 4 regions.');
  assert.equal(pickRefusal({ ...base, started: true, points: 900, region: 'anywhere', held: new Set() }), 'Pick one of the regions.');
  assert.equal(pickRefusal({ ...base, ended: true, region: 'kourend', held: new Set() }), 'The event is over.');
});

test('held regions: Misthalin implied under "Everyone starts in Misthalin"', () => {
  assert.deepEqual([...heldRegions(R({ start: 'misthalin' }), [])], ['misthalin']);
  assert.deepEqual([...heldRegions(R({ start: 'misthalin' }), ['kourend'])].sort(), ['kourend', 'misthalin']);
  assert.deepEqual([...heldRegions(R({ start: 'pick' }), ['desert', 'nowhere'])], ['desert']);
});

test('the lock rule: Anywhere always scores, a region only when held', () => {
  const held = new Set(['misthalin', 'asgarnia']);
  assert.equal(regionOpen(ANYWHERE, held), true);
  assert.equal(regionOpen('asgarnia', held), true);
  assert.equal(regionOpen('kourend', held), false);
  assert.equal(lockedReason('kourend'), 'Unlock Kourend to score this.');
});

test('auto-tag: bosses, raids, activities, diaries, drop sources and tile names', () => {
  assert.equal(autoRegion({ trackedStat: 'alchemicalHydra', statType: 'boss' }).region, 'kourend');
  assert.equal(autoRegion({ trackedStat: 'alchemicalHydra', statType: 'boss' }).from, 'Alchemical Hydra');
  assert.equal(autoRegion({ trackedStat: 'sarachnis' }).region, 'kourend');
  assert.equal(autoRegion({ trackedStat: 'chambersOfXeric' }).region, 'kourend');
  assert.equal(autoRegion({ trackedStat: 'theatreOfBlood' }).region, 'morytania');
  assert.equal(autoRegion({ trackedStat: 'barrows' }).region, 'morytania');
  assert.equal(autoRegion({ trackedStat: 'tombsOfAmascut' }).region, 'desert');
  assert.equal(autoRegion({ trackedStat: 'kalphiteQueen' }).region, 'desert');
  assert.equal(autoRegion({ trackedStat: 'vorkath' }).region, 'fremennik');
  assert.equal(autoRegion({ trackedStat: 'dagannothRex' }).region, 'fremennik');
  assert.equal(autoRegion({ trackedStat: 'zulrah' }).region, 'tirannwn');
  assert.equal(autoRegion({ trackedStat: 'callisto' }).region, 'wilderness');
  assert.equal(autoRegion({ trackedStat: 'tzTokJad' }).region, 'karamja');
  assert.equal(autoRegion({ trackedStat: 'tzKalZuk' }).region, 'karamja');
  assert.equal(autoRegion({ trackedStat: 'giantMole' }).region, 'asgarnia');
  assert.equal(autoRegion({ trackedStat: 'scurrius' }).region, 'misthalin');
  assert.equal(autoRegion({ trackedStat: 'hueycoatl' }).region, 'varlamore');
  // A list spanning two regions, or something we don't know: Anywhere.
  assert.equal(autoRegion({ trackedStat: 'zulrah,vorkath' }).region, ANYWHERE);
  assert.equal(autoRegion({ trackedStat: 'cluesElite' }).region, ANYWHERE);
  assert.equal(autoRegion({ tileType: 'timed', timedActivity: 'Fight Caves' }).region, 'karamja');
  assert.equal(autoRegion({ tileType: 'timed', timedActivity: 'Fortis Colosseum' }).region, 'varlamore');
  assert.equal(autoRegion({ tileType: 'diary', targetNpcs: '["Ardougne Elite"]' }).region, 'kandarin');
  assert.equal(autoRegion({ tileType: 'diary', targetNpcs: ['Kourend & Kebos Hard'] }).region, 'kourend');
  assert.equal(autoRegion({ tileType: 'diary', targetNpcs: ['Any Elite'] }).region, ANYWHERE);
  assert.equal(autoRegion({ tileType: 'kill', targetNpcs: '["Vorkath"]' }).region, 'fremennik');
  assert.equal(autoRegion({ tileType: 'drop', sourceNpcs: '["Chambers of Xeric"]' }).region, 'kourend');
  assert.equal(autoRegion({ label: 'Any Chambers of Xeric purple' }).region, 'kourend');
  assert.equal(autoRegion({ label: 'Fire cape' }).region, 'karamja');
  assert.equal(autoRegion({ label: 'Full Barrows set' }).region, 'morytania');
  assert.equal(autoRegion({ label: 'Vorkath’s head' }).region, 'fremennik');
  assert.equal(autoRegion({ label: 'Gain 2m Agility xp' }).region, ANYWHERE);
  assert.equal(autoRegion({ label: '10 elite clue scrolls' }).region, ANYWHERE);
});

test('every mapped content key is a real boss or activity and every region gets content', () => {
  const keys = new Set(BOSSES.map((b) => b.key));
  for (const k of Object.keys(CONTENT_REGION)) assert.ok(keys.has(k) || k === 'colosseumGlory', `${k} is not a boss key`);
  for (const r of REGION_KEYS) assert.ok(Object.values(CONTENT_REGION).includes(r), `${r} has no content`);
});

test('a region set by hand wins over the auto tag, and the drawer says so', () => {
  const hydra = { trackedStat: 'alchemicalHydra', label: 'Alchemical Hydra, 50 kills' };
  assert.equal(tileRegion(hydra), 'kourend');
  assert.equal(tileRegion({ ...hydra, region: 'varlamore' }), 'varlamore');
  assert.equal(tileRegion({ ...hydra, region: 'nonsense' }), 'kourend');
  assert.equal(regionAutoLine(hydra), 'Set from the boss: Alchemical Hydra lives in Kourend. Change it if your board needs to.');
  assert.equal(regionAutoLine({ ...hydra, region: 'varlamore' }), 'Changed by hand. Alchemical Hydra is normally in Kourend.');
});

test('the rules key: off by default, validated, canonical on save', () => {
  assert.equal(parseEventRules(null).regionUnlocks, undefined);
  assert.equal(parseRegionUnlocks(null), null);
  assert.deepEqual(parseRegionUnlocks({}), DEFAULT_REGION_UNLOCKS);
  assert.deepEqual(parseRegionUnlocks({ max: 40, every: 300, start: 'misthalin' }), { max: 11, every: 300, thresholds: null, start: 'misthalin' });
  assert.equal(regionUnlocksError({ max: 0 }), 'rules.regionUnlocks.max must be a whole number from 1 to 11');
  assert.equal(regionUnlocksError({ thresholds: [300, 200] }), 'each unlock must need more points than the one before');
  assert.equal(regionUnlocksError({ start: 'kourend' }), "rules.regionUnlocks.start must be 'pick' or 'misthalin'");
  const ok = validateEventRules({ regionUnlocks: { max: 4, every: 200, start: 'pick' } });
  assert.ok('rules' in ok && ok.rules);
  assert.deepEqual(parseEventRules((ok as { rules: string }).rules).regionUnlocks, { max: 4, every: 200, thresholds: null, start: 'pick' });
  assert.ok('error' in validateEventRules({ regionUnlocks: { max: 99 } }));
  // Off stores nothing.
  assert.deepEqual(validateEventRules({ regionUnlocks: null }), { rules: null });
});

test('region art: every region has a drawing with a square box', () => {
  for (const r of REGION_KEYS) {
    const art = regionArt(r);
    const [, , w, h] = art.viewBox.split(' ').map(Number);
    assert.ok(w > 0 && w === h, `${r} box`);
    assert.ok(art.path.length > 10);
  }
});
