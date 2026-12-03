// Pure tests for supply amount limits (lib/gearRules), the fewest-supplies competitive measure
// (lib/competeRules, lib/competeRuns) and deathless streaks (lib/deathlessStreak). No database.
//
// Run: npx tsx --test tests/supply-limits-streaks.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { competeError, rankCompete, resultWords, supplyValue } from '@/lib/competeRules';
import { buildRuns } from '@/lib/competeRuns';
import { parseCompeteQuery } from '@/lib/competeQuery';
import { type GearLookup, gearRulesSentence, judgeGear, normalizeGearRules, supplyCounts } from '@/lib/gearRules';
import { formatGp } from '@/lib/itemPrices';
import { type GearCheck, matchFacts, type Tracked } from '@/lib/pluginFacts/match';
import { parseFacts } from '@/lib/pluginFacts/parse';
import { isStreakBroken, normalizeStreak, rowsToBreak, streakGoal, streakLines } from '@/lib/deathlessStreak';
import { deathBreaks } from '@/lib/deathlessStreakDeaths';
import { conditionsKindError, validateConditions } from '@/lib/tileConditionsCheck';
import { parseRunFacts } from '@/lib/competeScore';
import { capIndex } from '@/lib/tileCaps';

const SHARK = 385;
const BREW = 6685;
const RANGING = 2444;
const VOID_TOP = 8839;
const NAMES: Record<number, string> = { [SHARK]: 'Shark', [BREW]: 'Saradomin brew(4)', [RANGING]: 'Ranging potion(4)', [VOID_TOP]: 'Void knight top' };
const look: GearLookup = { price: () => undefined, name: (id) => NAMES[id] };
const gear: GearCheck = { ...look, fmt: formatGp };

// ── 1. Supply amount limits ──────────────────────────────────────────────────────────────────

test('limits: bites, doses and heals are counted with repeats, said plainly', () => {
  const enc = { g: [VOID_TOP], e: [SHARK, SHARK, SHARK, SHARK, SHARK, SHARK, SHARK], d: [BREW, RANGING, RANGING] };
  const v = judgeGear({ maxFood: 5, maxPotionDoses: 2, maxHealing: 6 }, enc, look, formatGp);
  assert.equal(v.ok, false);
  assert.deepEqual(v.why, ['you ate 7 times, the limit is 5', 'you drank 3 doses, the limit is 2', 'you healed 8 times (bites and healing sips), the limit is 6']);
  // At the limit is fine.
  assert.equal(judgeGear({ maxFood: 7, maxPotionDoses: 3, maxHealing: 8 }, enc, look, formatGp).ok, true);
  // No encounter: a limit can't be checked.
  assert.equal(judgeGear({ maxFood: 7 }, null, look, formatGp).ok, false);
});

test('limits: normalized whole numbers 1 to 1000, and read in the rules sentence', () => {
  assert.deepEqual(normalizeGearRules({ maxFood: 5, maxPotionDoses: '2', maxHealing: 0 }), { maxFood: 5, maxPotionDoses: 2 });
  assert.equal(normalizeGearRules({ maxFood: -1, maxPotionDoses: 2.5, maxHealing: 5000 }), null);
  assert.equal(gearRulesSentence({ maxFood: 1, maxPotionDoses: 4 }, formatGp), 'at most 1 bite of food, at most 4 potion doses');
});

// ── 2. Fewest supplies ───────────────────────────────────────────────────────────────────────

test('fewest supplies: counts, words, kinds', () => {
  assert.deepEqual(supplyCounts({ g: [], e: [SHARK, SHARK], d: [BREW, RANGING] }, look), { heal: 3, pots: 1, food: 2 });
  assert.equal(supplyValue('supplies', { heal: 3, pots: 1, food: 2 }), 4);
  assert.equal(supplyValue('food', { heal: 3, pots: 1, food: 2 }), 2);
  assert.equal(supplyValue('food', { heal: 3, pots: 1 }), null, 'an older run with no bite count');
  assert.equal(supplyValue('supplies', null), null);
  assert.equal(resultWords('supplies', 4, formatGp), '4 supplies');
  assert.equal(resultWords('supplies', 1, formatGp), '1 supply');
  assert.equal(resultWords('food', 4, formatGp), '4 food');
  assert.equal(competeError('kill', 'supplies'), null);
  assert.equal(competeError('raid', 'food'), null);
  assert.notEqual(competeError('drop', 'supplies'), null);
  assert.equal(parseRunFacts({ heal: 3, pots: 1, food: 2 })?.food, 2);
});

test('fewest supplies: lower wins, a tie goes to the earlier run, a run with no fight seen is left out with why', () => {
  const row = (id: number, teamId: number, at: number, facts: object | null) => ({ id, teamId, playerId: id, amount: 1, durationSeconds: 600, gearValue: 1_000_000 * id, facts, at });
  const { runs, out } = buildRuns(
    'supplies',
    null,
    null,
    [row(1, 1, 1000, { heal: 3, pots: 1 }), row(2, 2, 500, { heal: 2, pots: 2 }), row(3, 3, 100, { heal: 9, pots: 9 }), row(4, 4, 50, null)],
    formatGp,
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].teamId, 4);
  assert.match(out[0].why, /can't rank on fewest supplies: what you ate and drank in the fight wasn't seen/);
  const ranked = rankCompete('supplies', runs);
  assert.deepEqual(ranked.map((s) => [s.teamId, s.value]), [[2, 4], [1, 4], [3, 18]], 'team 2 got to 4 first; gear never breaks the tie');
  // Food only.
  const food = buildRuns('food', null, null, [row(1, 1, 1, { heal: 3, pots: 1, food: 2 }), row(2, 2, 2, { heal: 1, pots: 9, food: 1 })], formatGp);
  assert.deepEqual(rankCompete('food', food.runs).map((s) => s.teamId), [2, 1]);
});

const killTile = (extra: Partial<NonNullable<Tracked['trackedKills']>[number]> = {}): Tracked => ({
  trackedKills: [{ tileId: 7, label: 'Zulrah', requiredAmount: 1, currentAmount: 0, targetNpcs: ['Zulrah'], ...extra }],
});

test('matcher: a fewest-supplies kill tile carries the counts, and refuses a kill with no fight seen', () => {
  const ok = matchFacts(parseFacts([{ k: 'kill', n: { zulrah: 1 }, enc: { g: [VOID_TOP], e: [SHARK, SHARK], d: [RANGING] } }]), killTile({ compete: 'supplies' }), gear);
  assert.equal(ok.credits.length, 1);
  assert.deepEqual(ok.credits[0].runFacts, { gp: 0, heal: 2, pots: 1, food: 2 });
  assert.equal(ok.credits[0].judged, true);
  const none = matchFacts(parseFacts([{ k: 'kill', n: { zulrah: 1 } }]), killTile({ compete: 'supplies' }), gear);
  assert.equal(none.credits.length, 0);
  assert.match(none.notes[0], /what you ate and drank wasn't seen, so it can't rank on fewest supplies/);
});

test('describe it: fewest supplies, least food, and limits', () => {
  assert.equal(parseCompeteQuery('fewest supplies zulrah').compete, 'supplies');
  assert.equal(parseCompeteQuery('least food vorkath').compete, 'food');
  const q = parseCompeteQuery('fastest max 5 food 2 doses');
  assert.equal(q.compete, 'fastest');
  assert.equal(q.gear.maxFood, 5);
  assert.equal(q.gear.maxPotionDoses, 2);
});

// ── 3. Deathless streaks ─────────────────────────────────────────────────────────────────────

test('streak: a death at the boss breaks it, elsewhere only with anyDeath', () => {
  assert.equal(deathBreaks({}, ['Zulrah'], { source: 'Zulrah' }), true);
  assert.equal(deathBreaks({}, ['Zulrah'], { source: null, near: ['Snakeling', 'Zulrah'] }), true, 'venom with Zulrah close by');
  assert.equal(deathBreaks({}, ['Zulrah'], { source: 'Vorkath' }), false);
  assert.equal(deathBreaks({}, ['Zulrah'], { source: null }), false, 'nothing named: not known to be at the boss');
  assert.equal(deathBreaks({ anyDeath: true }, ['Zulrah'], { source: 'Vorkath' }), true);
});

test('streak: a death sets aside the kills before it; current and best per player', () => {
  const rows = [
    { id: 1, playerId: 10, amount: 1, goal: null, at: 100 },
    { id: 2, playerId: 10, amount: 1, goal: null, at: 200 },
    { id: 3, playerId: 11, amount: 1, goal: null, at: 250 },
    { id: 4, playerId: 10, amount: 1, goal: null, at: 400 },
  ];
  assert.deepEqual(rowsToBreak(rows, 10, 300), [1, 2], 'only their own, only before the death');
  const after = rows.map((r) => (r.id === 1 || r.id === 2 ? { ...r, goal: streakGoal(300) } : r));
  assert.deepEqual(streakLines(after), [
    { playerId: 10, current: 1, best: 2 },
    { playerId: 11, current: 1, best: 1 },
  ]);
  // A cap counter's row is no part of a streak, and a streak goal is no cap.
  assert.equal(capIndex(streakGoal(300)), null);
  assert.equal(isStreakBroken('cap:1'), false);
  assert.deepEqual(streakLines([{ playerId: 1, amount: 5, goal: 'cap:0' }]), []);
});

test('streak: conditions validate on kill tiles only', () => {
  const v = validateConditions({ v: 1, streak: { anyDeath: true } });
  assert.equal(v.ok, true);
  assert.deepEqual(v.ok && v.value, { v: 1, streak: { anyDeath: true } });
  const plain = validateConditions({ v: 1, streak: {} });
  assert.deepEqual(plain.ok && plain.value, { v: 1, streak: {} });
  assert.equal(conditionsKindError('kill', { v: 1, streak: {} }, false), null);
  assert.match(conditionsKindError('drop', { v: 1, streak: {} }, false) ?? '', /Only kill tiles/);
  assert.match(conditionsKindError('kill', { v: 1, streak: {} }, true) ?? '', /need the plugin/);
  assert.deepEqual(normalizeStreak(true), {});
  assert.equal(normalizeStreak(null), null);
});

test('leaving the boss breaks only that boss\'s streaks, even on an "any death" tile', async () => {
  assert.equal(deathBreaks({}, ['Lizardman shaman'], { source: 'Lizardman shaman', left: true }), true);
  assert.equal(deathBreaks({ anyDeath: true }, ['Zulrah'], { source: 'Lizardman shaman', left: true }), false, 'leaving shamans never breaks a Zulrah streak');
  assert.equal(deathBreaks({ anyDeath: true }, ['Zulrah'], { source: 'Lizardman shaman' }), true, 'a death still breaks every any-death streak');
  const { parseLefts } = await import('@/lib/pluginFacts/parse');
  assert.deepEqual(parseLefts([{ k: 'left', src: 'Lizardman shaman' }, { k: 'left', src: 'Lizardman shaman' }, { k: 'kill' }, { k: 'left', src: '' }]), ['Lizardman shaman']);
  const { buildRuleTable } = await import('@/lib/pluginFacts/rules');
  const t = buildRuleTable({ trackedKills: [{ tileId: 1, label: 'Shamans in a row', requiredAmount: 5, currentAmount: 0, targetNpcs: ['Lizardman shaman'], conditions: { v: 1, streak: {} } }] });
  assert.equal(t.kills['lizardman shaman'][0].st, true);
});
