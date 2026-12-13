// Pure tests for the plugin-facts pipeline: tile matching (match.ts), the rule table (rules.ts),
// submission planning (plan.ts) and fact parsing (parse.ts). No database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  coalesce,
  crossesProofMilestone,
  killTargetKey,
  killTargetKeys,
  matchFacts,
  matchLoot,
  planPings,
  type Credit,
  type DropTile,
  type FactBoard,
  type KillTile,
  type LootFact,
  type Tracked,
  type ValueTile,
} from '@/lib/pluginFacts/match';
import { buildEventRules, buildRuleTable, diaryKeys, pvpKeys, ruleVersion, statStep } from '@/lib/pluginFacts/rules';
import { creditOutcome, dropDetail, planSubmissions, retryFacts, tileText, type Outcome } from '@/lib/pluginFacts/plan';
import { appendBoardTiles } from '@/lib/pluginBoardTiles';
import { parseFacts } from '@/lib/pluginFacts/parse';
import { decideFactClaim, factIdOfKey, factKey, factTileKey, parseFactId, parseFactIds, settledIds, splitDuplicates } from '@/lib/pluginFacts/factIds';
import { pluginTileCounts, withTileCounts } from '@/lib/pluginTileCounts';

const board: FactBoard = { eventId: 1, teamId: 2, playerId: 3 };

function drop(over: Partial<DropTile> & { tileId: number }): DropTile {
  return { label: `Tile ${over.tileId}`, requiredAmount: 3, currentAmount: 0, board, ...over } as DropTile;
}

function kill(over: Partial<KillTile> & { tileId: number }): KillTile {
  return { label: `Kill ${over.tileId}`, requiredAmount: 10, currentAmount: 0, board, ...over } as KillTile;
}

function loot(items: [number, number][], over: Partial<LootFact> = {}): LootFact {
  return { k: 'loot', src: 'Tekton', kind: 'npc', items, ...over };
}

function run(tracked: Tracked, facts: Parameters<typeof matchFacts>[0]) {
  return matchFacts(facts, tracked);
}

// ---------------------------------------------------------------------------------------------
// match.matchLoot

test('matchLoot: a simple drop tile is credited and its count moves', () => {
  const tile = drop({ tileId: 1, itemIds: [100], requiredAmount: 3, currentAmount: 0 });
  const t: Tracked = { trackedDrops: [tile] };
  const out = { credits: [], notes: [] } as { credits: Credit[]; notes: string[] };
  matchLoot(loot([[100, 1]]), t, out);
  assert.equal(out.credits.length, 1);
  assert.equal(out.credits[0].amount, 1);
  assert.equal(out.credits[0].have, 1);
  assert.equal(out.credits[0].of, 3);
  assert.equal(tile.currentAmount, 1);
});

test('matchLoot: the credit is clamped to what the tile still needs', () => {
  const tile = drop({ tileId: 1, itemIds: [100], requiredAmount: 3, currentAmount: 2 });
  const out = { credits: [], notes: [] } as { credits: Credit[]; notes: string[] };
  matchLoot(loot([[100, 5]]), { trackedDrops: [tile] }, out);
  assert.equal(out.credits.length, 1);
  assert.equal(out.credits[0].amount, 1);
});

test('matchLoot: a PvP loot is rejected unless the tile accepts pvp', () => {
  const pvpFact = loot([[100, 1]], { kind: 'pvp', src: 'SomePlayer' });
  const none = run({ trackedDrops: [drop({ tileId: 1, itemIds: [100] })] }, [pvpFact]);
  assert.equal(none.credits.length, 0);

  const accepted = run({ trackedDrops: [drop({ tileId: 1, itemIds: [100], acceptedSources: ['pvp'] })] }, [pvpFact]);
  assert.equal(accepted.credits.length, 1);
});

test('matchLoot: sourceNpcs match the reported source, with wiki qualifiers stripped', () => {
  const exact = run({ trackedDrops: [drop({ tileId: 1, itemIds: [100], sourceNpcs: ['Tekton'] })] }, [loot([[100, 1]], { src: 'Tekton' })]);
  assert.equal(exact.credits.length, 1);

  const qualified = run(
    { trackedDrops: [drop({ tileId: 1, itemIds: [100], sourceNpcs: ["Armoured zombie (Zemouregal's Fort)"] })] },
    [loot([[100, 1]], { src: 'Armoured zombie' })],
  );
  assert.equal(qualified.credits.length, 1);

  const other = run({ trackedDrops: [drop({ tileId: 1, itemIds: [100], sourceNpcs: ['Tekton'] })] }, [loot([[100, 1]], { src: 'Vasa' })]);
  assert.equal(other.credits.length, 0);
});

test('matchLoot: a party-size tile needs exactly that party', () => {
  const tile = () => ({ trackedDrops: [drop({ tileId: 1, itemIds: [100], partySize: 3 })] });

  const short = run(tile(), [loot([[100, 1]], { party: 2 })]);
  assert.equal(short.credits.length, 0);
  assert.ok(short.notes.some((n) => n.includes('party of 2')), `notes: ${JSON.stringify(short.notes)}`);

  const right = run(tile(), [loot([[100, 1]], { party: 3 })]);
  assert.equal(right.credits.length, 1);

  const solo = run(tile(), [loot([[100, 1]], { party: null })]);
  assert.equal(solo.credits.length, 0);
});

test('matchLoot: perKillCap limits the total credited from one kill', () => {
  const tile = drop({ tileId: 1, itemIds: [1, 2], requiredAmount: 5, perKillCap: 1 });
  const out = { credits: [], notes: [] } as { credits: Credit[]; notes: string[] };
  matchLoot(loot([[1, 1], [2, 1]]), { trackedDrops: [tile] }, out);
  const total = out.credits.reduce((sum, c) => sum + c.amount, 0);
  assert.equal(total, 1);
});

test('matchLoot: countMode distinct credits each item once', () => {
  const tile = drop({ tileId: 1, itemIds: [1, 2], requiredAmount: 5, countMode: 'distinct', countedItemIds: [1] });
  const out = { credits: [], notes: [] } as { credits: Credit[]; notes: string[] };
  matchLoot(loot([[1, 1], [2, 3]]), { trackedDrops: [tile] }, out);
  assert.equal(out.credits.length, 1);
  assert.equal(out.credits[0].itemId, 2);
  assert.equal(out.credits[0].amount, 1);
});

test('matchLoot: a per-item collection tile credits the item and is gated on completedTiles', () => {
  const tile = drop({
    tileId: 1,
    requiredAmount: 2,
    itemRequirements: [
      { itemId: 10, requiredAmount: 1, currentAmount: 0 },
      { itemId: 11, requiredAmount: 1, currentAmount: 0 },
    ],
  });
  const out = { credits: [], notes: [] } as { credits: Credit[]; notes: string[] };
  matchLoot(loot([[10, 1]]), { trackedDrops: [tile] }, out);
  assert.equal(out.credits.length, 1);
  assert.equal(out.credits[0].itemId, 10);
  assert.equal(out.credits[0].have, 1);
  assert.equal(out.credits[0].of, 2);

  const completed = run(
    {
      trackedDrops: [
        drop({
          tileId: 1,
          requiredAmount: 2,
          itemRequirements: [{ itemId: 10, requiredAmount: 1, currentAmount: 0 }, { itemId: 11, requiredAmount: 1, currentAmount: 0 }],
        }),
      ],
      completedTiles: [{ tileId: 1 }],
    },
    [loot([[10, 1]])],
  );
  assert.equal(completed.credits.length, 0);
});

test('matchLoot: an "all of these" tile takes another form of a listed item, filed under the listed id', () => {
  // The log's Pharaoh's sceptre is 26945; Pyramid Plunder gives 9050.
  const tile = drop({
    tileId: 1,
    requiredAmount: 2,
    itemRequirements: [
      { itemId: 26945, requiredAmount: 1, currentAmount: 0 },
      { itemId: 9008, requiredAmount: 1, currentAmount: 0 },
    ],
  });
  const out = { credits: [], notes: [] } as { credits: Credit[]; notes: string[] };
  matchLoot(loot([[9050, 1]]), { trackedDrops: [tile] }, out);
  assert.equal(out.credits.length, 1);
  assert.equal(out.credits[0].itemId, 26945);
  assert.equal(out.credits[0].have, 1);
  // Its line is full: a second sceptre adds nothing.
  const again = { credits: [], notes: [] } as { credits: Credit[]; notes: string[] };
  matchLoot(loot([[26950, 1]]), { trackedDrops: [tile] }, again);
  assert.equal(again.credits.length, 0);
});

test('buildRuleTable: an "all of these" tile lists every form of its items for the plugin', () => {
  const table = buildRuleTable({
    trackedDrops: [drop({ tileId: 1, requiredAmount: 1, itemRequirements: [{ itemId: 26945, requiredAmount: 1, currentAmount: 0 }] })],
  } as Parameters<typeof buildRuleTable>[0]);
  assert.ok(table.drops['26945']);
  assert.ok(table.drops['9050']);
});

test('matchLoot: one item tracked by two tiles credits both', () => {
  const t: Tracked = {
    trackedDrops: [drop({ tileId: 1, itemIds: [100] }), drop({ tileId: 2, itemIds: [100] })],
  };
  const result = run(t, [loot([[100, 1]])]);
  assert.equal(result.credits.length, 2);
  assert.deepEqual(result.credits.map((c) => c.tileId).sort(), [1, 2]);
});

// ---------------------------------------------------------------------------------------------
// match.matchValue

test('matchValue: single mode completes once at the threshold', () => {
  const tile = (): ValueTile => ({ tileId: 7, label: 'Haul', thresholdGp: 1_000_000, mode: 'single', board });
  const t: Tracked = { trackedValues: [tile()] };

  const below = run(t, [{ k: 'value', src: 'Tekton', kind: 'npc', gp: 999_999 }]);
  assert.equal(below.credits.length, 0);

  const big = run(t, [{ k: 'value', src: 'Tekton', kind: 'npc', gp: 2_000_000 }]);
  assert.equal(big.credits.length, 1);
  assert.equal(big.credits[0].completes, true);

  const again = run(t, [{ k: 'value', src: 'Tekton', kind: 'npc', gp: 2_000_000 }]);
  assert.equal(again.credits.length, 0, 'a completed tile is not credited again');
});

test('matchValue: total mode sums every qualifying haul', () => {
  const t: Tracked = {
    trackedValues: [{ tileId: 7, label: 'Haul', thresholdGp: 1_000_000, mode: 'total', board }],
  };
  const result = run(t, [
    { k: 'value', src: 'Tekton', kind: 'npc', gp: 300_000 },
    { k: 'value', src: 'Tekton', kind: 'npc', gp: 400_000 },
  ]);
  assert.equal(result.credits.length, 2);
  assert.equal(result.credits[1].have, 700_000);
});

test('matchValue: a bank reading meets only a one-haul tile that names Bank', () => {
  const t: Tracked = {
    trackedValues: [
      { tileId: 7, label: 'Any haul', thresholdGp: 1_000_000, mode: 'single', board },
      { tileId: 8, label: 'Bank total', thresholdGp: 5_000_000, mode: 'total', sources: ['Bank'], board },
      { tileId: 9, label: '1B bank', thresholdGp: 1_000_000_000, mode: 'single', sources: ['Bank'], board },
    ],
  };
  const low = run(t, [{ k: 'value', src: 'Bank', kind: 'bank', gp: 900_000_000 }]);
  assert.equal(low.credits.length, 0);
  const rich = run(t, [{ k: 'value', src: 'Bank', kind: 'bank', gp: 1_200_000_000 }]);
  assert.deepEqual(rich.credits.map((c) => c.tileId), [9]);
  // Loot named "Bank" by some source never meets a Bank tile.
  const loot = run({ trackedValues: [{ tileId: 9, label: '1B bank', thresholdGp: 1, mode: 'single', sources: ['Bank'], board }] }, [{ k: 'value', src: 'Bank', kind: 'npc', gp: 5 }]);
  assert.equal(loot.credits.length, 0);
});

test('parseFacts: bank kind rides value facts only', () => {
  const out = parseFacts([
    { k: 'value', src: 'Bank', kind: 'bank', gp: 4_000_000_000_000 },
    { k: 'loot', src: 'Bank', kind: 'bank', items: [[995, 1]] },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].k, 'value');
});

test('matchValue: sources PvP matches only pvp kills', () => {
  const mk = (): Tracked => ({
    trackedValues: [{ tileId: 7, label: 'Haul', thresholdGp: 1000, mode: 'single', sources: ['PvP'], board }],
  });
  const pvp = run(mk(), [{ k: 'value', src: 'SomePlayer', kind: 'pvp', gp: 5000 }]);
  assert.equal(pvp.credits.length, 1);

  const npc = run(mk(), [{ k: 'value', src: 'Vorkath', kind: 'npc', gp: 5000 }]);
  assert.equal(npc.credits.length, 0);
});

// ---------------------------------------------------------------------------------------------
// match.matchKill (via matchFacts)

test('matchKill: a wiki-mode target only answers to its own name', () => {
  const t = (): Tracked => ({
    trackedKills: [
      kill({ tileId: 1, targetNpcs: ['Vardorvis (awakened)'] }),
      kill({ tileId: 2, targetNpcs: ['Vardorvis'] }),
    ],
  });

  const plain = run(t(), [{ k: 'kill', n: { vardorvis: 1 } }]);
  assert.deepEqual(plain.credits.map((c) => c.tileId), [2]);

  const awakened = run(t(), [{ k: 'kill', n: { 'vardorvis (awakened)': 1 } }]);
  assert.deepEqual(awakened.credits.map((c) => c.tileId), [1]);
});

test('matchKill: one tile with several targets takes the largest moved amount, once', () => {
  const result = run({ trackedKills: [kill({ tileId: 1, targetNpcs: ['A', 'B'] })] }, [{ k: 'kill', n: { a: 2, b: 3 } }]);
  assert.equal(result.credits.length, 1);
  assert.equal(result.credits[0].amount, 3);
});

test('matchKill: an unverified counter is flagged unverified_counter', () => {
  const result = run({ trackedKills: [kill({ tileId: 1, targetNpcs: ['A'] })] }, [{ k: 'kill', n: { a: 1 }, unv: ['a'] }]);
  assert.equal(result.credits.length, 1);
  assert.equal(result.credits[0].inferred, 'unverified_counter');
});

test('matchKill: a cap counter is not credited once its cap tile is complete', () => {
  const result = run(
    { trackedKills: [kill({ tileId: 1, targetNpcs: ['X'], capOf: 50 })], completedTiles: [{ tileId: 50 }] },
    [{ k: 'kill', n: { x: 1 } }],
  );
  assert.equal(result.credits.length, 0);
});

test('matchKill: a tile already at its requirement is not credited', () => {
  const result = run(
    { trackedKills: [kill({ tileId: 1, targetNpcs: ['X'], requiredAmount: 5, currentAmount: 5 })] },
    [{ k: 'kill', n: { x: 1 } }],
  );
  assert.equal(result.credits.length, 0);
});

// ---------------------------------------------------------------------------------------------
// plan / match helpers

test('crossesProofMilestone: 25% steps on large tiles, every credit on small ones', () => {
  assert.equal(crossesProofMilestone(1, 25, 100), true);
  assert.equal(crossesProofMilestone(1, 26, 100), false);
  assert.equal(crossesProofMilestone(1, 3, 10), true);
});

test('planPings: splits into pings only under a pingMax, else null when too big', () => {
  assert.equal(planPings([3, 4, 5], 12, 0), null);
  assert.deepEqual(planPings([5], 5, 0), [5]);
  assert.deepEqual(planPings([4, 4, 4], 12, 8), [8, 4]);
});

test('coalesce: same-tile kill credits fold into one with summed amount and joined parts', () => {
  const credits: Credit[] = [
    { kind: 'kill', tileId: 1, label: 'Kill', amount: 1, have: 1, of: 100, parts: [1] },
    { kind: 'kill', tileId: 1, label: 'Kill', amount: 2, have: 3, of: 100, parts: [2] },
  ];
  const out = coalesce(credits);
  assert.equal(out.length, 1);
  assert.equal(out[0].amount, 3);
  assert.deepEqual(out[0].parts, [1, 2]);
});

test('planSubmissions: a small kill without a milestone goes as an image-less ping', () => {
  const credit: Credit = { kind: 'kill', tileId: 1, label: 'Kill', amount: 1, have: 5, of: 100, parts: [1] };
  const bodies = planSubmissions([credit], () => board, 'u', null, null);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].body.imageUrl, null);
});

test('planSubmissions: a kill crossing a milestone carries the image and the BINGO KILL banner', () => {
  const credit: Credit = { kind: 'kill', tileId: 1, label: 'Kill', amount: 1, have: 25, of: 100, parts: [1] };
  const bodies = planSubmissions([credit], () => board, 'u', { tz: 'UTC' }, null);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].body.imageUrl, 'u');
  assert.equal((bodies[0].body.proof as { title: string }).title, 'BINGO KILL');
});

test('planSubmissions: a drop credit always carries the image', () => {
  const credit: Credit = { kind: 'drop', tileId: 1, label: 'Drop', amount: 1, have: 1, of: 3 };
  const bodies = planSubmissions([credit], () => board, 'u', null, null);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].body.imageUrl, 'u');
});

test('planSubmissions: an oversized kill with no image splits into pings of at most 10', () => {
  const credit: Credit = { kind: 'kill', tileId: 1, label: 'Kill', amount: 23, have: 30, of: 1000, parts: [23] };
  const bodies = planSubmissions([credit], () => board, null, null, null);
  assert.deepEqual(bodies.map((b) => b.body.amount), [10, 10, 3]);
});

// ---------------------------------------------------------------------------------------------
// rules.buildRuleTable

test('statStep: about a tenth of the goal, rounded to a clean number, 0 for small goals', () => {
  assert.equal(statStep(1_000_000, 'xp'), 100_000);
  assert.equal(statStep(5_000, 'xp'), 0);
  assert.equal(statStep(50, 'kc'), 5);
  assert.equal(statStep(8, 'kc'), 0);
  assert.equal(statStep(130_000_000, 'xp'), 10_000_000);
});

test('buildRuleTable drops index: simple tiles appear under each item id, others are flagged', () => {
  const table = buildRuleTable({
    trackedDrops: [
      drop({ tileId: 1, itemIds: [100, 101] }),
      drop({ tileId: 2, itemIds: [200], countMode: 'distinct' }),
      drop({ tileId: 3, itemIds: [300], requiredAmount: 3, currentAmount: 3 }),
    ],
  });
  assert.equal(table.drops['100'][0].simple, true);
  assert.equal(table.drops['101'][0].simple, true);
  assert.equal(table.drops['200'][0].simple, false);
  assert.equal(table.drops['300'], undefined, 'a completed tile is excluded');
});

test('buildRuleTable kills: keyed by killTargetKey (lowercase, wiki qualifier stripped)', () => {
  const table = buildRuleTable({
    trackedKills: [
      kill({ tileId: 1, targetNpcs: ["Armoured zombie (Zemouregal's Fort)", 'Vardorvis (awakened)'] }),
    ],
  });
  assert.ok(table.kills['armoured zombie'], `keys: ${Object.keys(table.kills).join(', ')}`);
  assert.ok(table.kills['vardorvis (awakened)']);
  assert.equal(table.kills['vardorvis'], undefined, 'the awakened mode never keys the base boss');
  assert.equal(table.kills['armoured zombie'][0].t, 1);
});

test('killTargetKeys: clue tiers fold to the plugin name, game-named qualifiers stay, wiki ones also key bare', () => {
  assert.deepEqual(killTargetKeys('Clue Scroll (Hard)'), ['clue scroll (hard)']);
  assert.deepEqual(killTargetKeys('Clue Scroll (beginner)'), ['clue scroll (beginner)']);
  assert.deepEqual(killTargetKeys('Reward casket (master)'), ['clue scroll (master)']);
  assert.deepEqual(killTargetKeys('Vardorvis (awakened)'), ['vardorvis (awakened)']);
  assert.deepEqual(killTargetKeys('Casket (Tempoross)'), ['casket (tempoross)']);
  assert.deepEqual(killTargetKeys('Supply crate (Wintertodt)'), ['supply crate (wintertodt)']);
  assert.deepEqual(killTargetKeys("Armoured zombie (Zemouregal's Fort)"), ['armoured zombie', "armoured zombie (zemouregal's fort)"]);
  assert.equal(killTargetKeys('Vorkath')[0], 'vorkath');
  // A boss's other names that lead back to it: the game's "Your Lunar Chest count is" reaches a
  // "Lunar Chests" / "Moons of Peril" tile, and a normal CoX tile never takes Challenge Mode's name.
  assert.ok(killTargetKeys('Lunar Chests').includes('lunar chest'));
  assert.ok(killTargetKeys('Moons of Peril').includes('lunar chest'));
  assert.ok(!killTargetKeys('Chambers of Xeric').includes('chambers of xeric challenge mode'));
  assert.equal(killTargetKeys('Tombs of Amascut: Expert Mode')[0], 'tombs of amascut: expert mode');
  assert.ok(!killTargetKeys('Tombs of Amascut: Expert Mode').includes('tombs of amascut'));
  assert.deepEqual(killTargetKeys('  '), []);
  assert.equal(killTargetKey('Clue Scroll (Elite)'), 'clue scroll (elite)');
});

test('buildRuleTable kills: a clue tile keys its tier only, the plugin lowercases "Clue Scroll (Hard)" onto it', () => {
  const table = buildRuleTable({ trackedKills: [kill({ tileId: 7, targetNpcs: ['Clue Scroll (Hard)'] })] });
  assert.deepEqual(Object.keys(table.kills), ['clue scroll (hard)']);
  assert.equal(table.kills['Clue Scroll (Hard)'.toLowerCase()][0].t, 7);
});

test('kill index: a Tempoross casket tile is not credited by a fished "Casket" open', () => {
  const t = { trackedKills: [{ tileId: 1, label: 'Tempoross caskets', requiredAmount: 5, currentAmount: 0, targetNpcs: ['Casket (Tempoross)'] }] };
  assert.equal(matchFacts([{ k: 'kill', n: { Casket: 1 } }], t).credits.length, 0);
  assert.equal(matchFacts([{ k: 'kill', n: { 'Casket (Tempoross)': 1 } }], t).credits.length, 1);
});

test('buildRuleTable stats: a skill rides xp with active gating, a boss rides kc under its names', () => {
  const table = buildRuleTable({
    trackedStats: [
      { tileId: 1, label: 'Agility', statName: 'agility', statType: 'skill', currentAmount: 0, goalAmount: 1_000_000 },
      { tileId: 2, label: 'Vorkath', statName: 'vorkath', statType: 'boss', currentAmount: 0, goalAmount: 100 },
    ],
  });
  const skill = table.stats.find((s) => s.t === 1);
  assert.ok(skill);
  assert.equal(skill.on, 'xp');
  assert.deepEqual(skill.names, ['agility']);
  assert.equal(skill.step, 100_000);
  assert.deepEqual(skill.active, [5, 10]);

  const boss = table.stats.find((s) => s.t === 2);
  assert.ok(boss);
  assert.equal(boss.on, 'kc');
  assert.ok(boss.names.includes('vorkath'), `names: ${boss.names.join(', ')}`);
});

test('buildRuleTable blackout: only when there are drop tiles and every one is done', () => {
  const drop = (tileId: number, currentAmount: number) => ({ tileId, label: 'D', itemIds: [1], currentAmount, requiredAmount: 2 });
  assert.equal(buildRuleTable({}).blackout, false);
  assert.equal(buildRuleTable({ trackedDrops: [] }).blackout, false);
  assert.equal(buildRuleTable({ trackedDrops: [drop(1, 2), drop(2, 1)] }).blackout, false);
  assert.equal(buildRuleTable({ trackedDrops: [drop(1, 2), drop(2, 3)] }).blackout, true);
});

test('buildRuleTable stats: names come folded to letters and digits, a composite tile carries every mode', () => {
  const table = buildRuleTable({
    trackedStats: [
      { tileId: 3, label: "Kree'Arra", statName: 'kreeArra', statType: 'boss', currentAmount: 0, goalAmount: 50 },
      { tileId: 4, label: 'CoX + CoX: CM', statName: 'chambersOfXeric,chambersOfXericChallengeMode', statType: 'boss', currentAmount: 0, goalAmount: 50 },
    ],
  });
  const kree = table.stats.find((s) => s.t === 3)!;
  assert.ok(kree.names.includes('kreearra'), `names: ${kree.names.join(', ')}`);
  assert.ok(kree.names.every((n) => /^[a-z0-9]+$/.test(n)));
  const cox = table.stats.find((s) => s.t === 4)!;
  assert.ok(cox.names.includes('chambersofxeric') && cox.names.includes('chambersofxericchallengemode'), `names: ${cox.names.join(', ')}`);
  assert.equal(new Set(cox.names).size, cox.names.length);
});

// ---------------------------------------------------------------------------------------------
// parse.parseFacts

test('parseFacts: drops malformed, unknown-kind and negative-id facts, keeps valid loot, value and kill', () => {
  const out = parseFacts([
    { k: 'loot', kind: 'npc', src: 'Vorkath', items: [[100, 1], [-5, 1], [1, -1]] },
    { k: 'loot', kind: 'bogus', src: 'x', items: [[1, 1]] },
    { k: 'loot', kind: 'npc', src: 'x', items: [[-1, 1]] },
    { k: 'value', kind: 'npc', src: 'Vorkath', gp: 500_000 },
    { k: 'value', kind: 'nope', src: 'x', gp: 5 },
    { k: 'value', kind: 'npc', src: 'x', gp: -3 },
    { k: 'kill', n: { vorkath: 1 } },
    { k: 'kill', n: {} },
    { k: 'bogus' },
    null,
    'not a fact',
    42,
  ]);
  assert.deepEqual(
    out.map((f) => f.k),
    ['loot', 'value', 'kill'],
  );
  const lootFact = out[0];
  assert.ok(lootFact.k === 'loot');
  assert.deepEqual(lootFact.items, [[100, 1]], 'negative ids and quantities are dropped from the items');
  const valueFact = out[1];
  assert.ok(valueFact.k === 'value');
  assert.equal(valueFact.gp, 500_000);
  const killFact = out[2];
  assert.ok(killFact.k === 'kill');
  assert.deepEqual(killFact.n, { vorkath: 1 });
});

// ---------------------------------------------------------------------------------------------
// pluginTileCounts (the config's `tiles`)

test('pluginTileCounts: one row per tile, highest count, first goal, sets marked, plain timed and values left out', () => {
  const rows = pluginTileCounts({
    trackedDrops: [
      { tileId: 1, currentAmount: 2, requiredAmount: 5 },
      { tileId: 2, currentAmount: 3, requiredAmount: 4, itemRequirements: [{ itemId: 1 }] },
    ],
    trackedKills: [{ tileId: 1, currentAmount: 4, requiredAmount: 9 }, { tileId: 3, requiredAmount: 10 }],
    trackedStats: [{ tileId: 4, currentAmount: 500, goalAmount: 1000 }],
    trackedTimed: [{ tileId: 5, thresholdSeconds: 60 }, { tileId: 6, currentAmount: 1, requiredAmount: 3 }],
    trackedValues: [{ tileId: 7, currentGp: 10, thresholdGp: 100 }],
    trackedCombos: [{ tileId: 8, done: 1, needed: 2 }],
  });
  const by = new Map(rows.map((r) => [r.t, r]));
  assert.deepEqual(by.get(1), { t: 1, have: 4, of: 5 });
  assert.deepEqual(by.get(2), { t: 2, have: 3, of: 4, set: true });
  assert.deepEqual(by.get(3), { t: 3, have: 0, of: 10 });
  assert.deepEqual(by.get(4), { t: 4, have: 500, of: 1000 });
  assert.equal(by.has(5), false);
  assert.deepEqual(by.get(6), { t: 6, have: 1, of: 3 });
  assert.equal(by.has(7), false);
  assert.equal(by.has(8), false);
  const body: Record<string, unknown> = { trackedGains: [{ tileId: 9, currentAmount: 1, requiredAmount: 2 }] };
  assert.equal(withTileCounts(body), body);
  assert.deepEqual(body.tiles, [{ t: 9, have: 1, of: 2 }]);
});

// ---------------------------------------------------------------------------------------------
// `tile` facts: the kinds the plugin judges itself

const proofMeta = { tz: 'UTC', capturedAt: 1, tick: 2, chat: [] };

test('parseFacts tile: keeps a well-formed tile fact with its extras, drops a bad id, amount or seconds', () => {
  const out = parseFacts([
    { k: 'tile', t: 7, n: 1, sec: 95, lvl: 500, tr: true, what: 'x'.repeat(10) },
    { k: 'tile', t: -41, n: 2, note: 'old', item: 4151, inf: 'inferred_duplicate_pet' },
    { k: 'tile', t: 0, n: 1 },
    { k: 'tile', t: 7, n: 0 },
    { k: 'tile', t: 7, n: 10_001 },
    { k: 'tile', t: 1.5, n: 1 },
    { k: 'tile', t: 7, n: 1, sec: 99_999, pg: 'yes' },
    { k: 'tile', t: 8, n: 5_000_000, note: '[Auto] loot worth 5.0M gp' },
  ]);
  assert.equal(out.length, 4);
  assert.ok(out[3].k === 'tile' && out[3].n === 5_000_000, 'a replayed older value proof keeps its gp');
  assert.deepEqual(out[0], { k: 'tile', t: 7, n: 1, sec: 95, what: 'xxxxxxxxxx', tier: undefined, pg: undefined, tr: true, lvl: 500, party: undefined, place: undefined, kills: undefined, item: undefined, inf: undefined, note: undefined });
  assert.ok(out[1].k === 'tile' && out[1].t === -41 && out[1].note === 'old' && out[1].item === 4151);
  assert.ok(out[2].k === 'tile' && out[2].sec === undefined && out[2].pg === undefined, 'an out-of-range sec and a non-boolean pg are dropped');
});

test('matchTile: credits only the caller\'s tiles of a plugin-judged kind; timed needs its seconds', () => {
  const tracked: Tracked = {
    trackedDrops: [drop({ tileId: 1, itemIds: [5] })],
    trackedTimed: [{ tileId: 2, label: 'Inferno', activity: 'Inferno', thresholdSeconds: 3600, currentAmount: 0, requiredAmount: 1, board }],
    trackedDiaries: [{ tileId: 3, label: 'Diaries', currentAmount: 1, requiredAmount: 3, board }],
  };
  const r = run(tracked, [
    { k: 'tile', t: 1, n: 1 },
    { k: 'tile', t: 99, n: 1 },
    { k: 'tile', t: 2, n: 1 },
    { k: 'tile', t: 2, n: 1, sec: 3000 },
    { k: 'tile', t: 3, n: 1, what: 'Ardougne Elite' },
  ]);
  assert.deepEqual(r.credits.map((c) => [c.tileId, c.tileKind, c.have, c.of]), [[2, 'timed', 1, 1], [3, 'diary', 2, 3]]);
  assert.equal(r.credits[1].board, board);
});

test('matchTile: a replayed older proof may name a drop tile; a combo part speaks with its combo name for gains and clog', () => {
  const tracked: Tracked = {
    trackedDrops: [drop({ tileId: 1, itemIds: [5] })],
    trackedGains: [{ tileId: 4, label: 'Sharks', partOf: 9, currentAmount: 10, requiredAmount: 12 }],
    trackedPvp: [{ tileId: 5, label: 'PKs', partOf: 9, currentAmount: 0, requiredAmount: 2 }],
    trackedCombos: [{ tileId: 9, label: 'Sea' }],
  };
  const r = run(tracked, [
    { k: 'tile', t: 1, n: 1, note: '[Auto] Tile 1 detected by RuneLite plugin', item: 5 },
    { k: 'tile', t: 4, n: 5 },
    { k: 'tile', t: 5, n: 1, what: 'Zezima' },
  ]);
  assert.deepEqual(r.credits.map((c) => [c.tileId, c.tileKind, c.label, c.have]), [
    [1, 'drop', 'Tile 1', 1],
    [4, 'gain', 'Sea — Sharks', 12],
    [5, 'pvp', 'PKs', 1],
  ]);
});

test('coalesce leaves tile credits alone: two runs of one tile stay two submissions', () => {
  const tracked: Tracked = { trackedTimed: [{ tileId: 2, label: 'Trials', activity: 'Gwenith Glide Marlin', currentAmount: 0, requiredAmount: 3, board }] };
  const r = run(tracked, [{ k: 'tile', t: 2, n: 1, sec: 100, tr: true }, { k: 'tile', t: 2, n: 1, sec: 90, tr: true }]);
  const out = coalesce(r.credits);
  assert.equal(out.length, 2);
  const plans = planSubmissions(out, (c) => c.board ?? null, 'https://m/x.jpg', proofMeta, null);
  assert.deepEqual(plans.map((p) => p.body.durationSeconds), [100, 90]);
  assert.deepEqual(plans.map((p) => (p.body.proof as { detail: string }).detail), ['Gwenith Glide Marlin  1:40', 'Gwenith Glide Marlin  1:30']);
});

test('planSubmissions tile: each kind gets the banner and note the plugin used to write', () => {
  const tracked: Tracked = {
    trackedTimed: [{ tileId: 1, label: 'ToA', activity: 'Tombs of Amascut', thresholdSeconds: 1800, board }],
    trackedDeathless: [{ tileId: 2, label: 'ToB', activity: 'Theatre of Blood', partySize: 4, currentAmount: 0, requiredAmount: 2, coopCredit: 'per-kill', board }],
    trackedLms: [{ tileId: 3, label: 'LMS', placementCap: 3, currentAmount: 0, requiredAmount: 5, board }],
    trackedPvp: [{ tileId: 4, label: 'PK', currentAmount: 0, requiredAmount: 3, board }],
    trackedDiaries: [{ tileId: 5, label: 'Diary', currentAmount: 0, requiredAmount: 1, board }],
    trackedCombatTasks: [{ tileId: 6, label: 'CA', currentAmount: 0, requiredAmount: 1, board }],
    trackedClog: [{ tileId: 7, label: 'Clog', currentAmount: 0, requiredAmount: 5, board }],
  };
  const r = run(tracked, [
    { k: 'tile', t: 1, n: 1, sec: 1500, lvl: 400 },
    { k: 'tile', t: 2, n: 1, party: 4 },
    { k: 'tile', t: 3, n: 1, place: 2, kills: 1 },
    { k: 'tile', t: 4, n: 1, what: 'Zezima' },
    { k: 'tile', t: 5, n: 1, what: 'Ardougne Elite' },
    { k: 'tile', t: 6, n: 1, what: 'Whack-a-Mole', tier: 'Master' },
    { k: 'tile', t: 7, n: 1, what: 'Abyssal whip' },
    { k: 'tile', t: 7, n: 1, what: 'Vorkath', pg: true },
  ]);
  const plans = planSubmissions(r.credits, (c) => c.board ?? null, 'https://m/x.jpg', proofMeta, { teammates: ['a', 'b'], partySize: 4 });
  const banner = plans.map((p) => { const pr = p.body.proof as { title: string; detail: string }; return [pr.title, pr.detail, p.body.note]; });
  assert.deepEqual(banner, [
    ['BINGO TIMED', 'Tombs of Amascut  25:00  (cap 30:00)  level 400', '[Auto] Tombs of Amascut cleared in 25:00 by RuneLite plugin'],
    ['BINGO DEATHLESS', 'Theatre of Blood  deathless  party 4  (1/2)', '[Auto] Theatre of Blood deathless run detected by RuneLite plugin'],
    ['BINGO LMS', 'Placed 2nd — 1 kill  (needs top 3)', '[Auto] LMS 2nd place, 1 kill — detected by RuneLite plugin'],
    ['BINGO PVP KILL', 'Killed Zezima  (1/3)', '[Auto] PvP kill on Zezima — detected by RuneLite plugin'],
    ['DIARY COMPLETE', 'Ardougne Elite Diary', '[Auto] Ardougne Elite diary completed — detected by RuneLite plugin'],
    ['COMBAT TASK', 'Master: Whack-a-Mole', '[Auto] Master combat task "Whack-a-Mole" completed — detected by RuneLite plugin'],
    ['COLLECTION LOG', 'Abyssal whip', '[Auto] New collection log slot: Abyssal whip — detected by RuneLite plugin'],
    ['COLLECTION LOG PAGE', 'Vorkath', '[Auto] Finished collection log page: Vorkath'],
  ]);
  assert.equal(plans[0].body.durationSeconds, 1500);
  assert.deepEqual([plans[1].body.coopGroup, plans[1].body.coopPartySize], [['a', 'b'], 4], 'a shared-run deathless tile carries who was there');
  assert.equal(plans[0].body.coopGroup, undefined, 'nothing else does');
  assert.ok(plans.every((p) => p.body.imageUrl === 'https://m/x.jpg' && p.body.teamId === 2 && p.body.creditPlayerId === 3 && p.body.amount === 1));
  assert.equal((plans[0].body.proof as { tz: string }).tz, 'UTC', 'the client\'s proof metadata rides along');
});

test('planSubmissions tile: a gain batch without a screenshot is a count-only ping, the completing one a proof', () => {
  const tracked: Tracked = { trackedGains: [{ tileId: 1, label: 'Sharks', currentAmount: 0, requiredAmount: 20, board }] };
  const ping = planSubmissions(run(tracked, [{ k: 'tile', t: 1, n: 12 }]).credits, (c) => c.board ?? null, null, null, null);
  assert.deepEqual(ping[0].body, { tileId: 1, teamId: 2, creditPlayerId: 3, amount: 12, note: '[Auto] Sharks gain(s) counted by RuneLite plugin', imageUrl: null });
  const proof = planSubmissions(run(tracked, [{ k: 'tile', t: 1, n: 8 }]).credits, (c) => c.board ?? null, 'https://m/y.jpg', proofMeta, null);
  assert.equal(proof[0].body.note, '[Auto] Sharks gain(s) detected by RuneLite plugin');
  assert.equal((proof[0].body.proof as { detail: string }).detail, 'Sharks  ×8  (20/20)');
});

test('planSubmissions tile: a replayed older proof keeps its note, banner, item, flag and company', () => {
  const tracked: Tracked = { trackedDrops: [drop({ tileId: 1, itemIds: [5] })] };
  const old = { tz: 'UTC', title: 'BINGO DROP', detail: 'Tile 1' };
  const r = run(tracked, [{ k: 'tile', t: 1, n: 1, note: 'old note', item: 5, inf: 'inferred_duplicate_pet' }]);
  const [p] = planSubmissions(r.credits, (c) => c.board ?? null, 'https://m/z.jpg', old, { teammates: ['a'], partySize: 2 });
  assert.deepEqual(p.body, {
    tileId: 1, teamId: 2, creditPlayerId: 3, amount: 1, note: 'old note', imageUrl: 'https://m/z.jpg',
    itemId: 5, inferred: 'inferred_duplicate_pet', coopGroup: ['a'], coopPartySize: 2, proof: old,
  });
});

test('tileText: a Barracuda Trials rank tile shows no cap', () => {
  const tracked: Tracked = { trackedTimed: [{ tileId: 1, label: 'T', activity: 'Gwenith Glide — Marlin', thresholdSeconds: 0, board }] };
  const [c] = run(tracked, [{ k: 'tile', t: 1, n: 1, sec: 61 }]).credits;
  assert.equal(tileText(c, true).detail, 'Gwenith Glide — Marlin  1:01');
});

test('appendBoardTiles: another board\'s plugin-judged tiles say which board in their label, once; drops do not', () => {
  const body: Record<string, unknown> = {};
  const lb = { eventId: 5, name: 'Spring', clan: 'c', clanId: 1, clanName: 'C', teamId: 6, teamName: 'T', playerId: 7, rsn: 'r' };
  appendBoardTiles(body, { trackedGains: [{ tileId: 1, label: 'Sharks' }, { tileId: 2, label: 'Logs · Spring' }], trackedDrops: [{ tileId: 3, label: 'Whip' }] }, lb);
  assert.deepEqual((body.trackedGains as { label: string }[]).map((g) => g.label), ['Sharks · Spring', 'Logs · Spring']);
  assert.deepEqual((body.trackedDrops as { label: string }[]).map((g) => g.label), ['Whip']);
});

test('retryFacts: only facts with a passing failure come back, carrying the tiles they landed on', () => {
  const t: Tracked = {
    trackedDrops: [drop({ tileId: 1, itemIds: [10] }), drop({ tileId: 2, itemIds: [10] }), drop({ tileId: 3, itemIds: [30] })],
    trackedKills: [kill({ tileId: 4, targetNpcs: ['Zulrah'] })],
  };
  const facts = parseFacts([
    { k: 'loot', src: 'Tekton', kind: 'npc', items: [[10, 1]] },
    { k: 'loot', src: 'Tekton', kind: 'npc', items: [[30, 1]] },
    { k: 'kill', n: { zulrah: 1 } },
    { k: 'kill', n: { zulrah: 1 } },
  ]);
  const credits = coalesce(matchFacts(facts, t).credits);
  assert.deepEqual(credits.map((c) => [c.tileId, c.fi]), [[1, [0]], [2, [0]], [3, [1]], [4, [2, 3]]]);
  // Tile 2 failed (5xx), tile 1 landed, tile 3 was refused, the kill failed.
  const by: Record<number, Outcome> = { 1: 'ok', 2: 'retry', 3: 'refused', 4: 'retry' };
  const retry = retryFacts(facts, credits, (c) => by[c.tileId]);
  assert.deepEqual(retry.map((f) => [f.k, f.done]), [['loot', [1]], ['kill', undefined], ['kill', undefined]]);
  // Re-sent: the landed tile is skipped, only the failed one is filed.
  const again = matchFacts(parseFacts(JSON.parse(JSON.stringify(retry))), {
    trackedDrops: [drop({ tileId: 1, itemIds: [10], currentAmount: 1 }), drop({ tileId: 2, itemIds: [10] })],
    trackedKills: [kill({ tileId: 4, targetNpcs: ['Zulrah'] })],
  });
  assert.deepEqual(again.credits.map((c) => [c.tileId, c.amount]), [[2, 1], [4, 1], [4, 1]]);
  // Everything in, or no board to file on: nothing comes back. A second failure keeps the earlier done.
  assert.deepEqual(retryFacts(facts, credits, () => 'ok'), []);
  assert.deepEqual(retryFacts(facts, credits, () => undefined), []);
  const second = retryFacts(parseFacts(JSON.parse(JSON.stringify(retry))), coalesce(again.credits), (c) => (c.tileId === 2 ? 'retry' : 'ok'));
  assert.deepEqual(second.map((f) => f.done), [[1]]);
});

test('creditOutcome: any landed submission lands the credit; else a passing failure retries it', () => {
  assert.equal(creditOutcome(['retry', 'ok']), 'ok');
  assert.equal(creditOutcome(['refused', 'retry']), 'retry');
  assert.equal(creditOutcome(['refused']), 'refused');
});

test('parseFacts: keeps a re-sent fact\'s done tiles and takes a larger cap when asked', () => {
  const [f] = parseFacts([{ k: 'tile', t: 7, n: 1, done: [3, 'x', -4] }]);
  assert.deepEqual(f.done, [3, -4]);
  const many = Array.from({ length: 60 }, () => ({ k: 'value', src: null, kind: 'npc', gp: 5 }));
  assert.equal(parseFacts(many).length, 50);
  assert.equal(parseFacts(many.slice(50), Infinity).length, 10);
});

test('diaryKeys: concrete "<area> <tier>" keys, * for Any, an area taking every diary area containing it', () => {
  assert.deepEqual(diaryKeys(['Ardougne Elite']), ['ardougne elite']);
  assert.deepEqual(diaryKeys(['Any Elite', 'Wilderness Any', 'Any Any']), ['* elite', 'wilderness *', '* *']);
  assert.deepEqual(diaryKeys(['Lumbridge Any']), ['lumbridge *', 'lumbridgedraynor *']);
  assert.deepEqual(diaryKeys(['Kourend & Kebos Hard', 'bad']), ['kourendkebos hard']);
});

test('pvpKeys: any is *, team:other every rival on the roster, rsn:<name> that name, folded like the client', () => {
  const roster = [{ name: 'Mate One', teamId: 1 }, { name: 'Rival_Two', teamId: 2 }, { name: 'Rival  Three', teamId: 3 }];
  assert.deepEqual(pvpKeys(['team:other'], roster, 1), ['rival two', 'rival three']);
  assert.deepEqual(pvpKeys(['team:other'], roster, null), []);
  assert.deepEqual(pvpKeys(['ANY', 'rsn: Bounty_Guy '], roster, 1), ['*', 'bounty guy']);
});

test('buildEventRules: each plugin-judged kind becomes an event rule the client only checks for equality', () => {
  const rules = buildEventRules({
    team: { id: 1 },
    completedTiles: [{ tileId: 99 }],
    pvpRoster: [{ name: 'Foe', teamId: 2 }],
    trackedCombos: [{ tileId: 50, label: 'Log or pet ' }],
    trackedTimed: [
      { tileId: 1, label: 'Inferno', activity: 'Inferno', thresholdSeconds: 3600, partySize: 0, minRaidLevel: 0, requiredAmount: 1, currentAmount: 0 },
      { tileId: 2, label: 'Marlin', activity: 'Gwenith Glide \u2014 Marlin', thresholdSeconds: null, requiredAmount: 5, currentAmount: 3 },
      { tileId: 99, label: 'Done', activity: 'Zulrah', thresholdSeconds: 60 },
    ],
    trackedDeathless: [{ tileId: 3, label: 'ToB', activity: 'Theatre of Blood', requiredAmount: 2, currentAmount: 1, partySize: 4, partyTeamOnly: true, coopCredit: 'per-kill', minRaidLevel: 0 }],
    trackedLms: [{ tileId: 4, label: 'Win LMS', placementCap: 1, requiredAmount: 3, currentAmount: 0 }],
    trackedPvp: [
      { tileId: 5, label: 'PK', targets: ['team:other'], requiredAmount: 2, currentAmount: 0, minLootValue: 0 },
      { tileId: 6, label: 'Rich PK', targets: ['any'], requiredAmount: 1, currentAmount: 0, minLootValue: 100_000 },
    ],
    trackedDiaries: [{ tileId: 7, label: 'Elite', diaries: ['Any Elite'], requiredAmount: 1, currentAmount: 0 }],
    trackedCombatTasks: [{ tileId: 8, label: 'CA', tasks: ['Whack-a-Mole', 'Any Master'], requiredAmount: 2, currentAmount: 0 }],
    trackedClog: [
      { tileId: 9, label: '2 slots', mode: 'slots', items: null, requiredAmount: 2, currentAmount: 0, partOf: 50 },
      { tileId: 10, label: 'Pages', mode: 'complete', items: ['ahrim s hood'], groups: { Barrows: [1, 2], Empty: [] }, requiredAmount: 1, currentAmount: 0 },
    ],
    trackedGains: [{ tileId: 11, label: 'Sharks', itemIds: [383, 385], requiredAmount: 100, currentAmount: 100 }, { tileId: 12, label: 'Lobsters', itemIds: [377], requiredAmount: 10, currentAmount: 2 }],
  });
  const by = (t: number) => rules.filter((r) => r.t === t);
  assert.deepEqual(by(1), [{ t: 1, label: 'Inferno', have: 0, of: 0, on: 'timed', keys: ['Inferno'], max: 3600, party: 0, lvl: 0 }]);
  assert.deepEqual(by(2), [{ t: 2, label: 'Marlin', have: 3, of: 5, on: 'timed', keys: ['Gwenith Glide \u2014 Marlin'], lvl: 0, say: 'timedRuns' }]);
  assert.deepEqual(by(99), []);
  assert.deepEqual(by(3), [{ t: 3, label: 'ToB', have: 1, of: 2, on: 'deathless', keys: ['Theatre of Blood'], max: 0, party: 4, lvl: 0, team: true, coop: true }]);
  assert.deepEqual(by(4), [{ t: 4, label: 'Win LMS', have: 0, of: 3, on: 'lms', max: 1 }]);
  assert.deepEqual(by(5).map((r) => [r.on, r.keys]), [['pvp', ['foe']]]);
  assert.deepEqual(by(6).map((r) => [r.on, r.keys, r.min]), [['pvpLoot', ['*'], 100_000]]);
  assert.equal(by(7)[0].keys!.includes('* elite'), true);
  assert.deepEqual(by(8)[0].keys, ['whackamole', 'anymaster']);
  assert.deepEqual(by(9), [{ t: 9, label: 'Log or pet \u2014 2 slots', have: 0, of: 2, on: 'clog', keys: ['*'] }]);
  assert.deepEqual(by(10).map((r) => [r.on, r.of, r.keys, r.need, r.say]), [['clog', 0, ['ahrimshood'], undefined, 'clog0'], ['page', 0, ['Barrows'], [1, 2], undefined]]);
  assert.deepEqual(by(11), []);
  assert.deepEqual(by(12)[0].keys, ['377']);
  assert.ok(buildRuleTable({ trackedGains: [{ tileId: 12, label: 'L', itemIds: [1], requiredAmount: 2, currentAmount: 0 }] }).events.length === 1);
});

// ---------------------------------------------------------------------------------------------
// plan: credit first, proof after (lib/proofAfter)

test('planSubmissions pending: bodies that would carry the image carry the key instead, filed as with one', () => {
  const drop: Credit = { kind: 'drop', tileId: 1, label: 'Drop', amount: 1, have: 1, of: 3 };
  const bigKill: Credit = { kind: 'kill', tileId: 2, label: 'Kill', amount: 1, have: 25, of: 100, parts: [1] };
  const smallKill: Credit = { kind: 'kill', tileId: 3, label: 'Kill', amount: 1, have: 5, of: 100, parts: [1] };
  const bodies = planSubmissions([drop, bigKill, smallKill], () => board, null, { tz: 'UTC' }, null, new Map(), 'k'.repeat(24));
  assert.deepEqual(bodies.map((b) => [b.body.imageUrl, b.body.proofKey ?? null]), [[null, 'k'.repeat(24)], [null, 'k'.repeat(24)], [null, null]]);
  assert.equal((bodies[1].body.proof as { title: string }).title, 'BINGO KILL', 'the banner is settled with the credit');
  // An image in hand wins: no key.
  const withImage = planSubmissions([drop], () => board, 'u', null, null, new Map(), 'k'.repeat(24));
  assert.equal(withImage[0].body.imageUrl, 'u');
  assert.equal('proofKey' in withImage[0].body, false);
});

test('planSubmissions pending tile: a gain proof reads "detected" and carries its banner and the key', () => {
  const tracked: Tracked = { trackedGains: [{ tileId: 1, label: 'Sharks', currentAmount: 0, requiredAmount: 20, board }] };
  const out = planSubmissions(run(tracked, [{ k: 'tile', t: 1, n: 20 }]).credits, (c) => c.board ?? null, null, { tz: 'UTC' }, null, new Map(), 'key-key-key-key-key');
  assert.equal(out[0].body.note, '[Auto] Sharks gain(s) detected by RuneLite plugin');
  assert.equal(out[0].body.proofKey, 'key-key-key-key-key');
  assert.equal((out[0].body.proof as { detail: string }).detail, 'Sharks  ×20  (20/20)');
});

// ---------------------------------------------------------------------------------------------
// Fact ids (lib/pluginFacts/factIds): a re-sent fact is never credited twice

test('parseFactId: 8 to 40 of [A-Za-z0-9_-], anything else is no id', () => {
  assert.equal(parseFactId('4f3a-41c2-9b1e-0a1b2c3d4e5f'), '4f3a-41c2-9b1e-0a1b2c3d4e5f');
  assert.equal(parseFactId('Ab_-0123'), 'Ab_-0123');
  assert.equal(parseFactId('a'.repeat(40)), 'a'.repeat(40));
  for (const bad of ['short77', 'a'.repeat(41), 'has space1', 'colon:12345', 'dot.123456', '', 12345678, null, undefined, {}]) {
    assert.equal(parseFactId(bad), null, String(bad));
  }
  assert.deepEqual(parseFactIds(['abcdefgh', 'abcdefgh', 'no', 7, 'ijklmnop']), ['abcdefgh', 'ijklmnop']);
  assert.deepEqual(parseFactIds('abcdefgh'), []);
});

test('parseFacts: keeps a well-formed id on every kind; a malformed id is dropped and the fact kept', () => {
  const out = parseFacts([
    { k: 'kill', n: { Zulrah: 1 }, id: '4f3a-41c2-9b1e-0a1b2c3d4e5f' },
    { k: 'loot', src: 'Zulrah', kind: 'npc', items: [[4151, 1]], id: 'loot-id-1' },
    { k: 'value', src: 'Chest', kind: 'event', gp: 5, id: 'value_id_1' },
    { k: 'tile', t: 9, n: 1, id: 'tile-id-01' },
    { k: 'kill', n: { Zulrah: 1 }, id: 'bad id!' },
    { k: 'kill', n: { Zulrah: 1 }, id: 42 },
    { k: 'nonsense', id: 'abcdefgh' },
  ]);
  assert.deepEqual(out.map((f) => f.id), ['4f3a-41c2-9b1e-0a1b2c3d4e5f', 'loot-id-1', 'value_id_1', 'tile-id-01', undefined, undefined]);
  assert.ok(!('id' in out[4]), 'no id key at all, so the fact reads exactly as an older plugin\'s');
});

test('retryFacts: a fact sent back keeps its id unchanged', () => {
  const facts = parseFacts([
    { k: 'kill', n: { Zulrah: 1 }, id: 'kill-id-0001' },
    { k: 'kill', n: { Vorkath: 1 }, id: 'kill-id-0002' },
  ]);
  const credits: Credit[] = [
    { kind: 'kill', tileId: 1, label: 'a', amount: 1, have: 1, of: 5, fi: [0] },
    { kind: 'kill', tileId: 2, label: 'b', amount: 1, have: 1, of: 5, fi: [1] },
    { kind: 'kill', tileId: 3, label: 'c', amount: 1, have: 1, of: 5, fi: [1] },
  ];
  const out: Outcome[] = ['ok', 'ok', 'retry'];
  const retry = retryFacts(facts, credits, (c) => out[credits.indexOf(c)]);
  assert.deepEqual(retry, [{ k: 'kill', n: { Vorkath: 1 }, unv: undefined, inf: null, id: 'kill-id-0002', done: [2] }]);
  // Only what is not sent back is remembered as answered.
  assert.deepEqual(settledIds(facts, retry), ['kill-id-0001']);
  assert.deepEqual(settledIds(facts, []), ['kill-id-0001', 'kill-id-0002']);
});

test('splitDuplicates: an answered id is set aside, so is a repeat inside one batch; no id always passes', () => {
  const facts = parseFacts([
    { k: 'kill', n: { Zulrah: 1 }, id: 'seen-before' },
    { k: 'kill', n: { Zulrah: 1 }, id: 'brand-new-1' },
    { k: 'kill', n: { Zulrah: 1 }, id: 'brand-new-1' },
    { k: 'kill', n: { Zulrah: 1 } },
    { k: 'kill', n: { Zulrah: 1 } },
  ]);
  const { fresh, duplicateIds } = splitDuplicates(facts, new Set(['seen-before']));
  assert.deepEqual(fresh.map((f) => f.id), ['brand-new-1', undefined, undefined]);
  assert.deepEqual(duplicateIds, ['seen-before', 'brand-new-1']);
});

test('decideFactClaim: none seen files, all seen is already in, some seen is sent back', () => {
  assert.equal(decideFactClaim(0, 0), 'fresh');
  assert.equal(decideFactClaim(2, 0), 'fresh');
  assert.equal(decideFactClaim(1, 1), 'duplicate');
  assert.equal(decideFactClaim(3, 3), 'duplicate');
  assert.equal(decideFactClaim(3, 1), 'mixed');
});

test('fact keys: per person, per tile, and read back to their id', () => {
  assert.equal(factKey(7, 'abcdefgh'), 'fact:7:abcdefgh');
  assert.equal(factTileKey(7, 'abcdefgh', -12), 'fact:7:abcdefgh:-12');
  assert.equal(factIdOfKey(7, 'fact:7:abcdefgh:55'), 'abcdefgh');
  assert.equal(factIdOfKey(7, 'fact:7:abcdefgh'), 'abcdefgh');
  assert.equal(factIdOfKey(7, 'fact:8:abcdefgh'), null, 'another person\'s key');
  assert.equal(factIdOfKey(7, 'drop:abcdefgh'), null, 'a chat feed key');
});

test('matchFacts: one kill reported three times in a row (loot event + a drop line per item) counts once', () => {
  // Prod 2026-12-01: a KQ kill with sharks, a Dragon 2h sword and magic seeds credited the sword ×3.
  const tile = drop({ tileId: 1, itemIds: [7158], requiredAmount: 5, sourceNpcs: ['Kalphite Queen'] });
  const sword = () => loot([[7158, 1]], { src: 'Kalphite Queen' });
  const out = run({ trackedDrops: [tile] }, [sword(), sword(), sword()]);
  assert.equal(out.credits.reduce((n, c) => n + c.amount, 0), 1);
  assert.equal(tile.currentAmount, 1);
});

test('matchFacts: the same item from two kills with anything between them counts twice', () => {
  const tile = drop({ tileId: 1, itemIds: [7158], requiredAmount: 5 });
  const out = run({ trackedDrops: [tile] }, [loot([[7158, 1]]), { k: 'kill', n: { 'kalphite queen': 1 } }, loot([[7158, 1]])]);
  assert.equal(tile.currentAmount, 2);
  // A different stack, another source or an inferred one is never folded.
  const t2 = drop({ tileId: 2, itemIds: [100], requiredAmount: 9 });
  run({ trackedDrops: [t2] }, [loot([[100, 1]]), loot([[100, 2]]), loot([[100, 3]], { src: 'Vorkath' }), loot([[100, 3]], { src: 'Vorkath', inf: 'x' })]);
  assert.equal(t2.currentAmount, 9);
});

test('matchFacts: a fire cape off the Jad kill line and again from the loot event counts once', () => {
  const tile = drop({ tileId: 1, itemIds: [6570], requiredAmount: 5 });
  run({ trackedDrops: [tile] }, [{ k: 'kill', n: { 'tztok-jad': 1 } }, loot([[6570, 1]], { src: 'TzTok-Jad' }), loot([[6570, 1]], { src: 'TzHaar Fight Cave', kind: 'event' })]);
  assert.equal(tile.currentAmount, 1);
});

test('matchFacts: one drop sent under every id of its name (a cape off the kill line, a sword off the drop line) counts once', () => {
  const cape = drop({ tileId: 1, itemIds: [6570, 10566, 24223], requiredAmount: 5 });
  run({ trackedDrops: [cape] }, [loot([[6570, 1], [10566, 1]], { src: 'TzTok-Jad' })]);
  assert.equal(cape.currentAmount, 1);
  const kq = drop({ tileId: 2, itemIds: [7158, 3140, 20559], requiredAmount: 5 });
  run({ trackedDrops: [kq] }, [loot([[7158, 1], [20559, 1]], { src: 'Kalphite Queen' })]);
  assert.equal(kq.currentAmount, 1);
  // Two different items in one loot still count twice.
  const two = drop({ tileId: 3, itemIds: [7158, 3140], requiredAmount: 5 });
  run({ trackedDrops: [two] }, [loot([[7158, 1], [3140, 1]], { src: 'Kalphite Queen' })]);
  assert.equal(two.currentAmount, 2);
});

test('buildRuleTable: a combo part tells the plugin its combo, so screenshots follow the furthest part', () => {
  const kill = (tileId: number, partOf?: number) => ({ tileId, label: `K${tileId}`, requiredAmount: 100, currentAmount: 0, targetNpcs: ['Sarachnis'], ...(partOf ? { partOf } : {}) });
  const table = buildRuleTable({
    trackedKills: [kill(1, 9), kill(2, 7), kill(3)],
    trackedCombos: [{ tileId: 9, label: 'Combo' }],
  });
  const g = Object.fromEntries(table.kills.sarachnis.map((r) => [r.t, r.g]));
  assert.equal(g[1], 9); // a combo part
  assert.equal(g[2], undefined); // tagged partOf but not a combo (a race's easier option)
  assert.equal(g[3], undefined); // a plain tile
});

test('a drop stamp names what dropped, then the tile; unknown ids fall back to the tile', () => {
  const names = new Map([[20997, 'Twisted bow'], [21003, 'Elder maul']]);
  const nameOf = (id: number) => names.get(id);
  const base = { kind: 'drop' as const, tileId: 1, label: 'Raids uniques', amount: 1, have: 2, of: 3 };
  assert.equal(dropDetail({ ...base, got: [20997] }, nameOf), 'Twisted bow  ×1  (2/3)  for Raids uniques');
  assert.equal(dropDetail({ ...base, amount: 2, got: [20997, 21003] }, nameOf), 'Twisted bow, Elder maul  ×2  (2/3)  for Raids uniques');
  assert.equal(dropDetail({ ...base, label: 'Twisted bow', got: [20997] }, nameOf), 'Twisted bow  ×1  (2/3)');
  assert.equal(dropDetail({ ...base, got: [1] }, nameOf), 'Raids uniques  ×1  (2/3)');
  assert.equal(dropDetail(base, nameOf), 'Raids uniques  ×1  (2/3)');
});

test('buildRuleTable: a clog tile counted full by screenshot-less pushes but not complete stays watched, uncounted', () => {
  const entry = { tileId: 9, position: 0, label: 'any clog at cw', description: null, points: 0, category: null, mode: 'slots', pages: [], items: ['castlewarshood'], requiredAmount: 1, currentAmount: 1, trackingMode: 'team', completed: false };
  const open = buildRuleTable({ trackedClog: [entry] } as never).events.find((r) => r.t === 9);
  assert.deepEqual({ have: open?.have, of: open?.of, say: open?.say }, { have: 0, of: 0, say: 'clog0' });
  assert.equal(buildRuleTable({ trackedClog: [{ ...entry, completed: true }] } as never).events.some((r) => r.t === 9), false);
});

test('ruleVersion: progress leaves it alone; a tile added, or one counted full and left watched, changes it', () => {
  const entry = { tileId: 9, position: 0, label: 'any clog', description: null, points: 0, category: null, mode: 'slots', pages: [], items: ['castlewarshood'], requiredAmount: 3, currentAmount: 0, trackingMode: 'team', completed: false };
  const v = ruleVersion({ trackedClog: [entry] });
  assert.equal(ruleVersion({ trackedClog: [{ ...entry, currentAmount: 1 }] }), v);
  assert.notEqual(ruleVersion({ trackedClog: [{ ...entry, currentAmount: 3 }] }), v);
  assert.notEqual(ruleVersion({ trackedClog: [entry, { ...entry, tileId: 10 }] }), v);
});
