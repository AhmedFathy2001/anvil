import assert from 'node:assert/strict';
import { test } from 'node:test';

import { analyzeEffort, mergeRates } from '../src/lib/balanceEffort';
import { BOSSES, COUNTER_TARGETS } from '../src/lib/constants';
import { AWAKENED_BOSSES, BLOOD_TORVA_KIT_ID, JAD_CHALLENGES, SIGIL_CONTRACTS, contentId, contentLevel, levelPoints } from '../src/lib/contentLevels';
import type { Tile } from '../src/lib/types';

const price = (tile: Partial<Tile>) =>
  analyzeEffort([{ id: 1, label: 'Tile', points: 10, position: 0, tileType: 'drop', requiredAmount: 1, ...tile } as Tile], { pointsMode: true }).perTile[0];
const drop = (itemId: number, sourceNpcs?: string[]) =>
  price({ trackedItemIds: JSON.stringify([itemId]), sourceNpcs: sourceNpcs ? JSON.stringify(sourceNpcs) : null });
const kill = (name: string) => price({ tileType: 'kill', targetNpcs: JSON.stringify([name]) });

test('every hiscores boss has a level', () => {
  assert.deepEqual(BOSSES.filter((b) => contentLevel(b.key) == null).map((b) => b.key), []);
});

test('a harder version of a fight sits above the ordinary one', () => {
  for (const [easy, hard] of [
    ['Theatre of Blood', 'Theatre of Blood: Hard Mode'],
    ['Chambers of Xeric', 'Chambers of Xeric Challenge Mode'],
    ['Tombs of Amascut', 'Tombs of Amascut: Expert Mode'],
    ['Vardorvis', 'Vardorvis (awakened)'],
    ['Yama', 'Contract of Forfeit Breath'],
  ]) assert.ok(contentLevel(hard)! > contentLevel(easy)!, hard);
});

test('the fire cape, the Fight Caves and Jad are one thing', () => {
  assert.equal(contentId('Fire cape'), contentId('TzTok-Jad'));
  assert.equal(contentId('Fight Caves'), contentId('tzTokJad'));
  assert.equal(contentId('Infernal cape'), contentId('Inferno'));
  assert.notEqual(contentId(JAD_CHALLENGES[0]), contentId('TzTok-Jad'));
  // Same work, same price, whichever way the tile asks for it.
  const kc = price({ tileType: 'standard', trackedStat: 'tzTokJad', statType: 'boss', statGoal: 1 });
  assert.deepEqual(drop(6570).hours, kc.hours);
  assert.ok(drop(28947).hours, 'quiver');
});

test('awakened bosses and Jad challenges are real counters, each with its own time', () => {
  const counters = new Set(COUNTER_TARGETS.map((c) => c.name));
  for (const name of [...AWAKENED_BOSSES, ...JAD_CHALLENGES]) {
    assert.ok(counters.has(name), name);
    const tile = kill(name);
    assert.ok(tile.hours![1] > 0.05, name);
    assert.doesNotMatch(tile.note ?? '', /generic/, name);
  }
});

test('the blood torva kit costs all four awakened kills', () => {
  const four = AWAKENED_BOSSES.reduce((sum, name) => sum + kill(name).hours![1], 0);
  assert.ok(Math.abs(drop(BLOOD_TORVA_KIT_ID).hours![1] - four) < 1e-9);
  assert.ok(Math.abs(drop(BLOOD_TORVA_KIT_ID, ['Vardorvis']).hours![1] - four) < 1e-9);
});

test('each sigil contract gives its own piece, so the set is five fights', () => {
  const one = drop(SIGIL_CONTRACTS[0].itemId, ['Yama']).hours![1];
  const set = price({
    requiredAmount: null,
    groupMode: 'all',
    itemRequirements: JSON.stringify(SIGIL_CONTRACTS.map((c) => ({ itemId: c.itemId, itemName: c.piece, requiredAmount: 1 }))),
  }).hours![1];
  assert.ok(Math.abs(set - 5 * one) < 1e-9);
});

test("a contract's guaranteed reward does not make oathplate a sure drop", () => {
  assert.ok(drop(30750).hours![1] > 10); // Oathplate helm
});

test('chest and casket loot has a price', () => {
  for (const [name, id] of [["Ahrim's hood", 4708], ['Ranger boots', 2577], ['Blue moon spear', 28988], ['Enhanced crystal weapon seed', 25859]] as const) {
    const h = drop(id).hours?.[1];
    assert.ok(h != null && h > 1 && h < 1000, `${name}: ${h}`);
  }
});

test('clues are timed per tier, not as a generic boss', () => {
  const hours = ['cluesBeginner', 'cluesEasy', 'cluesMedium', 'cluesHard', 'cluesElite', 'cluesMaster'].map((k) => {
    const tile = price({ tileType: 'standard', trackedStat: k, statType: 'boss', statGoal: 10 });
    assert.doesNotMatch(tile.note ?? '', /generic/, k);
    return tile.hours![1];
  });
  assert.deepEqual(hours, [...hours].sort((a, b) => a - b));
});

test('the average kill is slower than the efficient one', () => {
  for (const [name, a] of Object.entries(mergeRates(null).activities)) {
    const t = a.killSeconds;
    if (t) assert.ok(t[0] <= t[1] && t[1] <= t[2], name);
  }
  const vorkath = mergeRates(null).activities.vorkath.killSeconds!;
  assert.ok(vorkath[1] >= vorkath[0] * 1.14);
});

test('a level sets the rate and the least a first tile pays', () => {
  assert.equal(levelPoints(2, 1), 20);
  assert.equal(levelPoints(2, 5), 150);
  assert.equal(levelPoints(10, 5), 300);
  assert.equal(levelPoints(2, 5, false), 60);
});
