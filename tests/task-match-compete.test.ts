// The tile creator's search reading competitive words and hard limits (lib/taskMatch competeMatch,
// lib/competeQuery competeRest / asksCompete). Pure: no database.
//
// Run: npx tsx --test tests/task-match-compete.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { matchTasks, type MatchContext, type TaskCandidate } from '../src/lib/taskMatch.ts';
import { asksCompete, competeRest } from '../src/lib/competeQuery.ts';
import { competeError } from '../src/lib/competeRules.ts';
import { competeReadsAs } from '../src/lib/competeEditor.ts';
import { draftPayload, draftToTileConfig } from '../src/lib/tileCreatorConfig.ts';
import type { TileConfig } from '../src/lib/types.ts';

const ctx: MatchContext = {
  items: [
    { id: 28947, name: "Dizana's quiver (uncharged)" },
    { id: 28951, name: "Dizana's quiver" },
    { id: 6570, name: 'Fire cape' },
    { id: 9999, name: 'Gear' },
    { id: 440, name: 'Iron ore' },
  ],
  clogPages: [
    { name: 'Fortis Colosseum', items: [{ id: 28947, name: "Dizana's quiver (uncharged)" }, { id: 28960, name: 'Smol heredit' }] },
    { name: 'The Fight Caves', items: [{ id: 6570, name: 'Fire cape' }, { id: 13225, name: 'Tzrek-jad' }] },
  ],
  itemIsMonsterDrop: () => false,
  monsters: ['Cow'],
};

const top = (q: string, c: MatchContext = ctx) => matchTasks(q, c)[0];
const gearOf = (c: TaskCandidate) => c.config.conditions?.gear ?? null;

test('fastest phosani no food: a timed Phosani tile, fastest wins, no food, judged per kill', () => {
  const c = top('fastest phosani no food');
  assert.equal(c.badge, 'Competitive');
  assert.equal(c.title, "Fastest Phosani's Nightmare kill, no food");
  assert.equal(c.config.tileType, 'timed');
  assert.equal(c.config.timedActivity, "Phosani's Nightmare");
  assert.equal(c.config.compete, 'fastest');
  assert.equal(c.config.scoring, null);
  assert.deepEqual(gearOf(c), { noFood: true });
  // Judged run by run: no "25 kills" to set, and the measure fits the kind.
  assert.equal(c.amountField, null);
  assert.equal(c.config.requiredAmount ?? null, null);
  assert.equal(competeError('timed', 'fastest'), null);
  assert.deepEqual(c.compete?.chips, ['Fastest', 'No food']);
  assert.match(c.hint, /^Fastest wins\. Limits: no food\./);
  assert.ok(c.confident);
});

test('saving and "More options" carry the measure, the score and the limits', () => {
  const c = top('fastest phosani no food');
  const draft = { label: c.title, config: c.config, points: 1, trackingMode: 'team' as const };
  const body = draftPayload(draft, 7, null);
  assert.equal(body.compete, 'fastest');
  assert.equal(body.scoring, null);
  assert.deepEqual((body.conditions as { gear: unknown }).gear, { noFood: true });
  const full = draftToTileConfig({ id: 7, label: 'Tile 7', points: 1, trackingMode: 'team', compete: null, scoring: null, conditions: null } as unknown as TileConfig, draft);
  assert.equal(full.compete, 'fastest');
  assert.deepEqual(full.conditions?.gear, { noFood: true });
  assert.equal(full.timedActivity, "Phosani's Nightmare");
  // A plain draft still clears them.
  const plain = draftPayload({ label: 'x', config: top('25 phosani').config, points: 1, trackingMode: 'team' }, 7, null);
  assert.equal(plain.compete, null);
  assert.equal(plain.scoring, null);
});

test('a plain query reads as it always has', () => {
  for (const q of ['25 phosani', 'zulrah', '100 iron ore', '5m fishing xp', 'solo zulrah', 'fire cape', 'first inferno', 'toa 500']) {
    const on = matchTasks(q, ctx);
    const off = matchTasks(q, { ...ctx, compete: false });
    assert.deepEqual(on, off, q);
    assert.ok(on.every((c) => !c.compete && !c.config.compete), q);
  }
  const c = top('25 phosani');
  assert.equal(c.title, "25 Phosani's Nightmare kills");
  assert.equal(c.config.statType, 'boss');
  assert.equal(asksCompete('5m fishing xp'), false);
  assert.equal(asksCompete('100 iron ore'), false);
  assert.equal(asksCompete('solo zulrah'), false);
});

test('most, cheapest and longest stay kill tiles on the plugin, one kill a result', () => {
  const most = top('most phosani kills no food');
  assert.equal(most.title, "Most Phosani's Nightmare kills, no food");
  assert.equal(most.config.tileType, 'kill');
  assert.equal(most.config.compete, 'most');
  assert.equal(most.config.requiredAmount, 1);
  assert.equal(most.config.statType ?? null, null);
  const cheap = top('cheapest gear vorkath');
  assert.equal(cheap.config.compete, 'cheapest');
  assert.equal(cheap.title, 'Vorkath kill in the cheapest gear');
  assert.equal(top('longest zulrah').config.compete, 'longest');
});

test('raids keep their own party; the gp cap, team cap and score carry over', () => {
  const c = top('fastest toa 500 4 man no deaths under 50m each');
  assert.equal(c.config.tileType, 'raid');
  assert.equal(c.config.compete, 'fastest');
  assert.equal(c.config.requiredAmount, 1);
  const pick = c.config.conditions!.raids![0];
  assert.equal(pick.raid, 'toa');
  assert.deepEqual(pick.party, { op: 'eq', n: 4 });
  // "under 50m each" is gear, never a 50-minute clear.
  assert.equal(pick.under, undefined);
  assert.equal(c.config.conditions!.noDeaths, true);
  assert.deepEqual(gearOf(c), { maxGp: 50_000_000 });
  assert.ok(!c.compete!.chips.includes('Exactly 4'));

  const budget = top('speed on a budget toa 500 4 man');
  assert.equal(budget.config.compete, 'score');
  assert.deepEqual(budget.config.scoring, { gear: 0.6, ties: ['gear', 'first'] });
  assert.match(budget.hint, /^Lowest score wins: /);
});

test('a run to a depth: fastest doom delve 8, no spec', () => {
  const c = top('fastest doom delve 8 no spec');
  assert.equal(c.config.tileType, 'raid');
  assert.equal(c.config.compete, 'fastest');
  assert.deepEqual(c.config.conditions!.raids, [{ raid: 'doom', modes: ['normal'], depth: 8 }]);
  assert.deepEqual(gearOf(c), { noSpec: true });
});

test('words a reading cannot take are left out, and the hint says so', () => {
  const cow = top('fastest cow');
  assert.equal(cow.config.compete ?? null, null);
  assert.equal(cow.title, '50 Cow kills');
  assert.match(cow.hint, /Left out: fastest \(fastest needs a clear time, and Cow has no in-game kill timer\)\./);
  // A board that can't take them (the pasted list): the plain reading, with a note.
  const off = matchTasks('fastest phosani no food', { ...ctx, compete: false });
  assert.ok(off.every((c) => !c.config.compete && !c.config.conditions?.gear));
  assert.equal(off[0].title, "25 Phosani's Nightmare kills");
  assert.match(off[0].hint, /Left out: fastest, no food \(set competitive rules and limits in the tile editor\)\./);
});

test('limits alone are a pass/fail tile with hard limits', () => {
  const c = top('zulrah no food');
  assert.equal(c.config.compete, null);
  assert.equal(c.title, '25 Zulrah kills, no food');
  assert.equal(c.amountField, 'requiredAmount');
  assert.equal(c.config.requiredAmount, 25);
  assert.equal(c.config.tileType, 'kill');
  assert.deepEqual(gearOf(c), { noFood: true });
});

test("dizana's quiver with <2m gear: the Colosseum to wave 12 with the gear cap; the item stays an also-match", () => {
  for (const q of ["dizana's quiver with <2m gear", "dizana's quiver under 2m gear", "dizana's quiver < 2m", "dizanas quiver 2m or less gear", "dizana's quiver gear under 2m", "dizana's quiver max 2m gear"]) {
    const list = matchTasks(q, ctx);
    const c = list[0];
    assert.equal(c.config.tileType, 'raid', q);
    assert.equal(c.config.compete, null, q);
    assert.deepEqual(c.config.conditions!.raids, [{ raid: 'colo', modes: ['normal'], depth: 12 }], q);
    assert.deepEqual(gearOf(c), { maxGp: 2_000_000 }, q);
    assert.equal(c.config.requiredAmount, 1, q);
    assert.match(c.title, /^Reach wave 12 at Fortis Colosseum, gear under 2/, q);
    assert.match(c.hint, /^Dizana's quiver is the reward for finishing it\./, q);
    // "gear" and "2m" are the limit's words, never an item.
    assert.ok(!list.some((x) => /^gear\b/i.test(x.title) || x.config.trackedItemIds?.includes(9999)), q);
    const items = list.filter((x) => x.source === 'gain' || x.source === 'drop');
    assert.ok(items.length > 0, q);
    assert.ok(items.every((x) => !x.confident && /gear limits judge a fight, and an item tile has none/.test(x.hint) && !x.config.conditions), q);
  }
  assert.equal(competeRest("dizana's quiver with <2m gear"), "dizana's quiver");
  // Only the charged quiver in the catalogue: the log slot's uncharged one is the same reward.
  const charged = matchTasks("dizana's quiver with <2m gear", { ...ctx, items: [{ id: 28951, name: "Dizana's quiver" }] })[0];
  assert.deepEqual(charged.config.conditions!.raids, [{ raid: 'colo', modes: ['normal'], depth: 12 }]);
});

test('fire cape under 10m gear: the Fight Caves to wave 63', () => {
  const c = top('fire cape under 10m gear');
  assert.deepEqual(c.config.conditions!.raids, [{ raid: 'caves', modes: ['normal'], depth: 63 }]);
  assert.deepEqual(gearOf(c), { maxGp: 10_000_000 });
  assert.match(c.title, /^Reach wave 63 at Fight Caves/);
  // A competitive measure on it rides the same run.
  const fast = top('fastest fire cape no food');
  assert.equal(fast.config.compete, 'fastest');
  assert.deepEqual(fast.config.conditions!.raids, [{ raid: 'caves', modes: ['normal'], depth: 63 }]);
});

test('the reading is the editor box’s own sentence', () => {
  assert.equal(competeReadsAs('fastest', null, { noFood: true }, { raid: null, group: true }), 'Fastest wins. Limits: no food.');
  assert.equal(competeReadsAs(null, null, {}, {}), 'First to finish.');
});
