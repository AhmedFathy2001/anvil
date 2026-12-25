// "Most" on items, XP and hiscores kill counts (lib/competeMore): what each counts, how a team ranks,
// the server's measure rule for those kinds, and drops past the goal still counting. Pure: no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cappedItemRuns, competeUnit, isSoloMode, statGainRuns } from '@/lib/competeMore';
import { competeError, rankCompete, resultWords } from '@/lib/competeRules';
import { matchFacts, type DropTile, type FactBoard, type Tracked } from '@/lib/pluginFacts/match';
import { buildRuleTable } from '@/lib/pluginFacts/rules';

const board: FactBoard = { eventId: 1, teamId: 2, playerId: 3 };

test('only Most is a contest on items, XP and kill counts', () => {
  for (const k of ['drop', 'gain', 'stat']) {
    assert.equal(competeError(k, 'most'), null, k);
    for (const m of ['fastest', 'cheapest', 'supplies', 'longest', 'score'] as const) assert.ok(competeError(k, m), `${k} ${m}`);
  }
  assert.ok(competeError('diary', 'most'));
});

test('the words say what was counted', () => {
  assert.deepEqual(competeUnit({ tileType: 'drop' }), { one: 'item', many: 'items' });
  assert.deepEqual(competeUnit({ tileType: 'standard', statType: 'skill', trackedStat: 'fishing' }), { one: 'XP', many: 'XP' });
  assert.deepEqual(competeUnit({ tileType: 'standard', statType: 'boss', trackedStat: 'zulrah' }), { one: 'kill', many: 'kills' });
  assert.equal(resultWords('most', 12, String, null, competeUnit({ tileType: 'gain' })), '12 items');
  assert.equal(resultWords('most', 4_200_000, String, null, competeUnit({ statType: 'skill', trackedStat: 'fishing' })), '4,200,000 XP');
  assert.equal(resultWords('most', 3, String), '3 kills', 'a fight tile reads as before');
  assert.ok(isSoloMode('individual') && isSoloMode('solo') && !isSoloMode('team'));
});

test('an item set ranks by how many of its items each team has, each up to its own count', () => {
  const reqs = [{ itemId: 1, requiredAmount: 1 }, { itemId: 2, requiredAmount: 2 }];
  const at = (n: number) => 1000 + n;
  const rows = [
    // Team 10: three hoods (only one counts), one of two staves.
    { id: 1, teamId: 10, playerId: 1, itemId: 1, amount: 1, at: at(1) },
    { id: 2, teamId: 10, playerId: 1, itemId: 1, amount: 2, at: at(2) },
    { id: 3, teamId: 10, playerId: 2, itemId: 2, amount: 1, at: at(3) },
    // Team 20: both staves and a hood, and an item the set doesn't list.
    { id: 4, teamId: 20, playerId: 5, itemId: 2, amount: 2, at: at(4) },
    { id: 5, teamId: 20, playerId: 6, itemId: 1, amount: 1, at: at(5) },
    { id: 6, teamId: 20, playerId: 6, itemId: 99, amount: 5, at: at(6) },
  ];
  const standings = rankCompete('most', cappedItemRuns(rows, reqs));
  assert.deepEqual(standings.map((s) => [s.teamId, s.value]), [[20, 3], [10, 2]]);
});

test('XP and kill count gains: a team adds its players up; a Solo tile goes by its best player', () => {
  const players = [
    { playerId: 1, teamId: 10, gained: 3_000_000 },
    { playerId: 2, teamId: 10, gained: 2_000_000 },
    { playerId: 5, teamId: 20, gained: 4_500_000 },
    { playerId: 9, teamId: null, gained: 9_000_000 },
    { playerId: 6, teamId: 20, gained: 0 },
  ];
  assert.deepEqual(rankCompete('most', statGainRuns(players)).map((s) => [s.teamId, s.value]), [[10, 5_000_000], [20, 4_500_000]]);
  assert.deepEqual(rankCompete('most', statGainRuns(players), true).map((s) => [s.teamId, s.value, s.playerId]), [[20, 4_500_000, 5], [10, 3_000_000, 1]]);
});

test('a Most drop tile keeps counting past its goal; a pass or fail one stops', () => {
  const tile = (compete: string | null): DropTile => ({ tileId: 1, label: 'Zulrah scales', requiredAmount: 3, currentAmount: 3, itemIds: [12934], board, compete } as DropTile);
  const facts = [{ k: 'loot' as const, src: 'Zulrah', kind: 'npc' as const, items: [[12934, 500]] as [number, number][] }];
  const plain = matchFacts(facts, { trackedDrops: [tile(null)] } as Tracked);
  assert.equal(plain.credits.length, 0);
  const most = matchFacts(facts, { trackedDrops: [tile('most')] } as Tracked);
  assert.equal(most.credits.length, 1);
  assert.equal(most.credits[0].amount, 500, 'the whole stack ranks');
  // The plugin is still handed the rule once the goal is reached.
  assert.equal(Object.keys(buildRuleTable({ trackedDrops: [tile('most')] }).drops ?? {}).length, 1);
  assert.equal(Object.keys(buildRuleTable({ trackedDrops: [tile(null)] }).drops ?? {}).length, 0);
});

// Most loot: a loot value (total) tile as a contest. Every haul at its sources is a result.

test('Most loot: only a loot value total tile takes it, and only by Most', () => {
  assert.equal(competeError('valuetotal', 'most'), null);
  assert.ok(competeError('valuetotal', 'fastest'));
  assert.ok(competeError('value', 'most'), 'one haul is not a contest');
  assert.deepEqual(competeUnit({ tileType: 'valuetotal' }), { one: 'gp', many: 'gp' });
  assert.equal(resultWords('most', 12_500_000, (n) => `${(n / 1e6).toFixed(1)}m`, null, competeUnit({ tileType: 'valuetotal' })), '12.5m gp');
});

test('Most loot: the plugin rule never fills, and hauls keep crediting past the goal', () => {
  const board = { eventId: 1, teamId: 2 } as FactBoard;
  const tile = { tileId: 9, label: 'Most loot', thresholdGp: 1_000_000, mode: 'total', compete: 'most', board };
  const rule = buildRuleTable({ trackedValues: [tile] } as Parameters<typeof buildRuleTable>[0]).values[0];
  assert.equal(rule.have, 0);
  assert.ok(rule.of >= 1_000_000_000);
  const t: Tracked = { trackedValues: [{ ...tile }] };
  const out = matchFacts([
    { k: 'value', src: 'Vorkath', kind: 'npc', gp: 800_000 },
    { k: 'value', src: 'Vorkath', kind: 'npc', gp: 900_000 },
  ] as Parameters<typeof matchFacts>[0], t);
  assert.equal(out.credits.length, 2);
  assert.ok(out.credits.every((c) => c.compete && !c.completes && c.have < c.of));
  assert.deepEqual(out.credits.map((c) => c.amount), [800_000, 900_000]);
});
