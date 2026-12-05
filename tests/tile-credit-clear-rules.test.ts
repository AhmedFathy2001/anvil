// "Clear credits" on a tile, the pure half (lib/tileCreditClearRules): the request, what goes and what
// stays, the words of the confirm, the quick keep picks, and the tile editor's guard on a kind change.
// Run: npx tsx --test tests/tile-credit-clear-rules.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  clearLine,
  clearQuestion,
  idsForPick,
  kindChangeQuestion,
  parseClearRequest,
  partitionCredits,
  recountsCompletions,
  shouldAskAboutCredits,
  stampMs,
  trackingChanged,
  type ClearableCredit,
} from '../src/lib/tileCreditClearRules.ts';

test('the request: an optional team, a list of credit ids to keep', () => {
  assert.deepEqual(parseClearRequest({}), { ok: true, value: { teamId: null, keepIds: [], overrideLock: false } });
  assert.deepEqual(parseClearRequest({ teamId: 4, keepIds: [9, 9, 10], overrideLock: true }), { ok: true, value: { teamId: 4, keepIds: [9, 10], overrideLock: true } });
  assert.equal(parseClearRequest(null).ok, false);
  assert.equal(parseClearRequest({ teamId: 'red' }).ok, false);
  assert.equal(parseClearRequest({ keepIds: 'all' }).ok, false);
  assert.equal(parseClearRequest({ keepIds: [1, -2] }).ok, false);
  assert.equal(parseClearRequest({ keepIds: [1.5] }).ok, false);
});

test('what goes and what stays; a kept id from elsewhere is called out', () => {
  assert.deepEqual(partitionCredits([1, 2, 3, 4], []), { remove: [1, 2, 3, 4], keep: [], foreign: [] });
  assert.deepEqual(partitionCredits([1, 2, 3, 4], [2, 4]), { remove: [1, 3], keep: [2, 4], foreign: [] });
  assert.deepEqual(partitionCredits([1, 2], [2, 99]), { remove: [1], keep: [2], foreign: [99] });
});

test('the confirm says exactly what goes', () => {
  assert.equal(
    clearQuestion({ tileLabel: 'Yama Unique', remove: 859, keep: 0, teamName: null, completions: 2 }),
    'Remove all 859 credits on Yama Unique (all teams) and the 2 completions they gave?',
  );
  assert.equal(
    clearQuestion({ tileLabel: 'Yama Unique', remove: 857, keep: 2, teamName: null, completions: 2 }),
    'Remove 857 credits on Yama Unique (all teams), keep 2, and the completions that no longer hold?',
  );
  assert.equal(clearQuestion({ tileLabel: 'Yama Unique', remove: 12, keep: 0, teamName: 'Reds', completions: 0 }), 'Remove all 12 credits on Yama Unique for Reds?');
  assert.equal(clearQuestion({ tileLabel: 'Fire cape', remove: 1, keep: 0, teamName: null, completions: 1 }), 'Remove the only credit on Fire cape (all teams) and the completion it gave?');
  assert.equal(clearQuestion({ tileLabel: 'Fire cape', remove: 3, keep: 1, teamName: null, completions: null }), 'Remove 3 credits on Fire cape (all teams), keep 1?');
  assert.ok(!clearQuestion({ tileLabel: 'A', remove: 3, keep: 1, teamName: 'B', completions: 1 }).includes(' · '));
});

test('the audit line names the counts and the scope', () => {
  assert.equal(clearLine({ tileLabel: 'Yama Unique', teamName: null, removed: 857, kept: 2, completionsRemoved: 2 }), 'Tile Yama Unique: cleared 857 credits for all teams, kept 2, 2 completions removed');
  assert.equal(clearLine({ tileLabel: 'Yama Unique', teamName: 'Reds', removed: 1, kept: 0, completionsRemoved: 1 }), 'Tile Yama Unique: cleared 1 credit for Reds, 1 completion removed');
});

test('a manual or competitive tile keeps its completions through a clear', () => {
  assert.equal(recountsCompletions({ autoTrackDisabled: 0, compete: null }), true);
  assert.equal(recountsCompletions({ autoTrackDisabled: 1, compete: null }), false);
  assert.equal(recountsCompletions({ autoTrackDisabled: 0, compete: 'most' }), false);
});

const credit = (id: number, over: Partial<ClearableCredit> = {}): ClearableCredit => ({
  id, teamId: 1, playerId: 10, playerName: 'Zezima', amount: 1, itemId: null, createdAt: '2026-12-01 10:00:00', imageUrl: null, ...over,
});

test('quick keep picks: with an item, with a picture, one player, after a moment', () => {
  const list = [
    credit(1),
    credit(2, { itemId: 30750 }),
    credit(3, { playerId: 11, playerName: 'Lynx', imageUrl: 'https://x/p.png' }),
    credit(4, { createdAt: '2026-12-03T12:00:00.000Z' }),
  ];
  assert.deepEqual(idsForPick(list, { kind: 'with-item' }), [2]);
  assert.deepEqual(idsForPick(list, { kind: 'with-proof' }), [3]);
  assert.deepEqual(idsForPick(list, { kind: 'player', playerId: 11 }), [3]);
  assert.deepEqual(idsForPick(list, { kind: 'after', at: '2026-12-02T00:00:00.000Z' }), [4]);
  assert.deepEqual(idsForPick(list, { kind: 'after', at: 'not a date' }), []);
  assert.equal(stampMs('2026-12-01 10:00:00'), Date.parse('2026-12-01T10:00:00Z'), 'the stored space format is UTC');
});

test('the guard: a change of what the tile counts, not of its name or goal', () => {
  const gather = { tileType: 'gain', trackedItemIds: [1515, 1513], requiredAmount: 5000, label: 'Logs' };
  assert.equal(trackingChanged(gather, { ...gather, label: 'Lots of logs', requiredAmount: 9000 }), false);
  assert.equal(trackingChanged(gather, { ...gather, trackedItemIds: [1513, 1515] }), false, 'order does not matter');
  assert.equal(trackingChanged(gather, { ...gather, trackedItemIds: [1515] }), true);
  const yama = { tileType: 'drop', itemRequirements: [{ itemId: 30750, name: 'Oathplate helm' }], trackedItemIds: [30750] };
  assert.equal(trackingChanged(gather, yama), true, 'gathering to a Yama unique');
  assert.equal(trackingChanged(yama, { ...yama, itemRequirements: [{ itemId: 30750, name: 'Oathplate helm (renamed)' }] }), false, 'item names hydrate; ids decide');
  assert.equal(trackingChanged({ tileType: 'kill', targetNpcs: ['Zulrah'] }, { tileType: 'kill', targetNpcs: ['Vorkath'] }), true);
  assert.equal(trackingChanged({ tileType: 'standard', statType: 'skill', trackedStat: 'mining' }, { tileType: 'standard', statType: 'skill', trackedStat: 'fishing' }), true);
  assert.equal(trackingChanged({ tileType: null }, { tileType: 'standard' }), false);
});

test('the guard asks only when the kind changed AND the tile holds credits', () => {
  const before = { tileType: 'gain', trackedItemIds: [1515] };
  const after = { tileType: 'drop', trackedItemIds: [30750] };
  assert.equal(shouldAskAboutCredits(before, after, 859), true);
  assert.equal(shouldAskAboutCredits(before, after, 0), false, 'no credits: nothing to ask');
  assert.equal(shouldAskAboutCredits(before, { ...before }, 859), false, 'no change of kind: nothing to ask');
  assert.equal(shouldAskAboutCredits(null, after, 859), false, 'no baseline yet: nothing to compare');
  assert.equal(kindChangeQuestion(859), 'This tile has 859 credits from before the change. Keep them, or clear them?');
  assert.equal(kindChangeQuestion(1), 'This tile has 1 credit from before the change. Keep them, or clear them?');
});
