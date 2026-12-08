import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkGoalBoardName,
  checkGoalDeadline,
  goalDeadlineText,
  goalPercent,
  goalProgressText,
  mayManageGoals,
} from '../src/lib/goalBoardRules.ts';

test('names are trimmed, required and capped', () => {
  assert.deepEqual(checkGoalBoardName('  HCW   goals '), { ok: true, value: 'HCW goals' });
  assert.equal(checkGoalBoardName('   ').ok, false);
  assert.equal(checkGoalBoardName('x'.repeat(61)).ok, false);
});

test('a deadline is a future day, or none', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  assert.deepEqual(checkGoalDeadline('', now), { ok: true, value: null });
  assert.deepEqual(checkGoalDeadline('2027-03-12', now), { ok: true, value: '2027-03-12T23:59:59.000Z' });
  assert.equal(checkGoalDeadline('2026-12-01', now).ok, false);
  assert.equal(checkGoalDeadline('next week', now).ok, false);
});

test('only the verified owner or platform staff manage a character’s boards', () => {
  const claimed = { accountPlayerId: 7, claimedAt: '2026-12-01' };
  assert.equal(mayManageGoals({ playerId: 7, isPlatformStaff: false }, claimed), true);
  assert.equal(mayManageGoals({ playerId: 8, isPlatformStaff: false }, claimed), false);
  assert.equal(mayManageGoals({ playerId: 7, isPlatformStaff: false }, { accountPlayerId: 7, claimedAt: null }), false, 'an unclaimed character has no owner');
  assert.equal(mayManageGoals({ playerId: null, isPlatformStaff: true }, { accountPlayerId: 7, claimedAt: null }), true);
  assert.equal(mayManageGoals(null, claimed), false);
});

test('a goals host opens a board’s tile editor and overlay only', () => {
});

test('progress words per kind', () => {
  assert.equal(goalProgressText({ tileType: 'standard', statUnit: '', current: 1382, goal: 1500, done: false }), '1,382 / 1,500');
  assert.equal(goalProgressText({ tileType: 'valuetotal', statUnit: null, current: 4_200_000, goal: 10_000_000, done: false }), '4.2m / 10m gp');
  assert.equal(goalProgressText({ tileType: 'value', statUnit: null, current: 0, goal: 1_000_000_000, done: false }), '0 / 1b gp');
  assert.equal(goalProgressText({ tileType: 'pvp', statUnit: null, current: 12, goal: 50, done: false }), '12 / 50');
  assert.equal(goalProgressText({ tileType: 'drop', statUnit: null, current: 0, goal: 1, done: false }), '', 'a one-off says nothing until done');
  assert.equal(goalProgressText({ tileType: 'drop', statUnit: null, current: 1, goal: 1, done: true }), 'Done');
});

test('percent never reads 100 before it is done', () => {
  assert.equal(goalPercent({ current: 1499, goal: 1500, done: false }), 99);
  assert.equal(goalPercent({ current: 2000, goal: 1500, done: false }), 99);
  assert.equal(goalPercent({ current: 0, goal: 1, done: true }), 100);
});

test('deadline words', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  assert.equal(goalDeadlineText(null, null, now), 'No end date');
  assert.equal(goalDeadlineText('2027-03-12T23:59:59.000Z', null, now), 'Ends 12 Mar 2027');
  assert.equal(goalDeadlineText('2026-12-01T23:59:59.000Z', null, now), 'Ended 1 Dec 2026');
});

test('the goals overlay lists unfinished goals first and caps the list', async () => {
  const { goalsPayload } = await import('../src/lib/overlay/overlayView.ts');
  const g = (label: string, done: boolean, percent = 0) => ({ label, icon: null, percent, text: done ? 'Done' : '', done });
  const out = goalsPayload([g('Cape', true, 100), g('Quiver', false, 40), g('Hair', false)], 2);
  assert.ok('goals' in out);
  assert.deepEqual(out.goals.map((r) => r.label), ['Quiver', 'Hair']);
  assert.equal(out.done, 1);
  assert.equal(out.total, 3);
  assert.deepEqual(goalsPayload([], 5), { notice: 'No goals yet' });
});

test('the goals page editor turns plain choices into tiles', async () => {
  const { checkGoalAdd, isManualGoal } = await import('../src/lib/goalEditorRules.ts');
  const total = checkGoalAdd({ kind: 'level', metric: 'overall', target: '1,500' });
  assert.ok(total.ok);
  assert.deepEqual([total.tile.label, total.tile.trackedStat, total.tile.statGoal, total.tile.statBasis], ['1,500 total level', 'level:overall', 1500, 'milestone']);
  assert.equal(checkGoalAdd({ kind: 'level', metric: 'slayer', target: 120 }).ok, false);
  const kc = checkGoalAdd({ kind: 'kc', metric: 'vorkath', target: 500 });
  assert.ok(kc.ok && kc.tile.label === '500 Vorkath kills' && kc.tile.statType === 'boss');
  const item = checkGoalAdd({ kind: 'item', itemIds: [21079, 21034], itemNames: ['Arcane prayer scroll', 'Dexterous prayer scroll'], label: 'Augury / Dex' });
  assert.ok(item.ok && item.tile.label === 'Augury / Dex' && item.tile.trackedItemIds === '[21079,21034]' && item.tile.requiredAmount === 1);
  const shards = checkGoalAdd({ kind: 'item', itemIds: [11931], itemNames: ['Malediction shard 1'], target: '30' });
  assert.ok(shards.ok && shards.tile.label === '30 Malediction shard 1' && shards.tile.requiredAmount === 30);
  const ca = checkGoalAdd({ kind: 'ca', metric: 'elite' });
  assert.ok(ca.ok && ca.tile.targetNpcs === '["Tier: Elite"]' && ca.tile.label === 'Elite combat achievements');
  assert.equal(checkGoalAdd({ kind: 'clog', metric: 'Nowhere' }, ['Barrows Chests']).ok, false);
  assert.equal(checkGoalAdd({ kind: 'custom', label: '  ' }).ok, false);
  const hair = checkGoalAdd({ kind: 'custom', label: 'Hair' });
  assert.ok(hair.ok && isManualGoal({ tileType: hair.tile.tileType, trackedStat: hair.tile.trackedStat ?? null }));
});

test('the goals editor covers raids, PvP, PK loot and bank value, in the shapes boards store', async () => {
  const { checkGoalAdd, checkGoalEdit, goalAmountOf, parseGoalGp } = await import('../src/lib/goalEditorRules.ts');
  assert.deepEqual([parseGoalGp('10m'), parseGoalGp('1.5b'), parseGoalGp('500k'), parseGoalGp('10,000')], [10_000_000, 1_500_000_000, 500_000, 10_000]);
  const pk = checkGoalAdd({ kind: 'pk', target: '10m' });
  assert.ok(pk.ok && pk.tile.label === '10m PK' && pk.tile.tileType === 'valuetotal' && pk.tile.sourceNpcs === '["PvP"]' && pk.tile.requiredAmount === 10_000_000);
  const bank = checkGoalAdd({ kind: 'bank', target: '1b' });
  assert.ok(bank.ok && bank.tile.label === '1B bank' && bank.tile.tileType === 'value' && bank.tile.sourceNpcs === '["Bank"]');
  const pvp = checkGoalAdd({ kind: 'pvp', target: '50' });
  assert.ok(pvp.ok && pvp.tile.tileType === 'pvp' && pvp.tile.targetNpcs === '["any"]' && pvp.tile.requiredAmount === 50);
  const doom = checkGoalAdd({ kind: 'raid', metric: 'doom', depth: '10' });
  assert.ok(doom.ok && doom.tile.label === 'Doom delve 10' && JSON.parse(doom.tile.conditions!).raids[0].depth === 10);
  const toa = checkGoalAdd({ kind: 'raid', metric: 'toa', depth: '500' });
  assert.ok(toa.ok && toa.tile.label === 'ToA 500' && JSON.parse(toa.tile.conditions!).raids[0].toa.min === 500);
  const tob = checkGoalAdd({ kind: 'raid', metric: 'tob', target: '25' });
  assert.ok(tob.ok && tob.tile.label === '25 ToB' && tob.tile.requiredAmount === 25);
  assert.equal(checkGoalAdd({ kind: 'raid', metric: 'inferno', depth: '70' }).ok, false);

  const level = { tileType: 'standard', statGoal: 1500, requiredAmount: null, trackedStat: 'level:overall' };
  assert.deepEqual(goalAmountOf(level), { amount: 1500, unit: 'level' });
  const up = checkGoalEdit(level, { amount: '1,750', label: '1,750 total' });
  assert.ok(up.ok && up.patch.statGoal === 1750 && up.patch.label === '1,750 total');
  assert.equal(checkGoalEdit(level, { amount: '3000' }).ok, false);
  const loot = checkGoalEdit({ tileType: 'valuetotal', statGoal: null, requiredAmount: 10_000_000, trackedStat: null }, { amount: '25m' });
  assert.ok(loot.ok && loot.patch.requiredAmount === 25_000_000);
  assert.equal(goalAmountOf({ tileType: 'ca', statGoal: null, requiredAmount: 1, trackedStat: null }), null);
  assert.equal(checkGoalEdit({ tileType: 'standard', statGoal: null, requiredAmount: null, trackedStat: null }, { amount: '5' }).ok, false);
});

test('a goal’s name follows its new number unless the owner renamed it', async () => {
  const { checkGoalEdit } = await import('../src/lib/goalEditorRules.ts');
  const kc = { tileType: 'standard', statGoal: 500, requiredAmount: null, trackedStat: 'vorkath', label: '500 Vorkath kills' };
  const a = checkGoalEdit(kc, { amount: '600', label: '500 Vorkath kills' });
  assert.ok(a.ok && a.patch.label === '600 Vorkath kills');
  const b = checkGoalEdit(kc, { amount: '600', label: 'Vork grind' });
  assert.ok(b.ok && b.patch.label === 'Vork grind');
  const total = checkGoalEdit({ tileType: 'standard', statGoal: 1500, requiredAmount: null, trackedStat: 'level:overall', label: '1,500 total level' }, { amount: '1750' });
  assert.ok(total.ok && total.patch.label === '1,750 total level');
  const pk = checkGoalEdit({ tileType: 'valuetotal', statGoal: null, requiredAmount: 10_000_000, trackedStat: null, label: '10m PK' }, { amount: '25m' });
  assert.ok(pk.ok && pk.patch.label === '25m PK');
  const bank = checkGoalEdit({ tileType: 'value', statGoal: null, requiredAmount: 1_000_000_000, trackedStat: null, label: '1B bank' }, { amount: '2b' });
  assert.ok(bank.ok && bank.patch.label === '2B bank');
  const toa = checkGoalEdit({ tileType: 'drop', statGoal: null, requiredAmount: 1, trackedStat: null, label: 'Infernal cape' }, { amount: '2' });
  assert.ok(toa.ok && toa.patch.label === undefined, 'a name without the number stays');
});

test('goalDoneOn: day and month this year, with the year before it', async () => {
  const { goalDoneOn } = await import('../src/lib/goalBoardRules');
  const now = Date.parse('2026-12-08T12:00:00Z');
  assert.equal(goalDoneOn('2026-12-03 21:14:00', now), '3 Dec');
  assert.equal(goalDoneOn('2025-07-30T10:00:00Z', now), '30 Jul 2025');
  assert.equal(goalDoneOn(null, now), null);
  assert.equal(goalDoneOn('soon', now), null);
});

test('noBoardInvite: only an explicit true turns the viewer line off', async () => {
  const { parseEventRules } = await import('../src/lib/eventRules');
  assert.equal(parseEventRules('{"noBoardInvite":true}').noBoardInvite, true);
  assert.equal(parseEventRules('{}').noBoardInvite, undefined);
  assert.equal(parseEventRules('{"noBoardInvite":"yes"}').noBoardInvite, undefined);
});

test('goalDueText: by a date, then was due once the day has passed', async () => {
  const { goalDueText } = await import('../src/lib/goalBoardRules');
  const now = Date.parse('2026-12-08T12:00:00Z');
  assert.equal(goalDueText('2026-12-20', now), 'By 20 Dec');
  assert.equal(goalDueText('2026-12-08', now), 'By 8 Dec', 'due through the whole day');
  assert.equal(goalDueText('2026-12-07', now), 'Was due 7 Dec');
  assert.equal(goalDueText('2027-01-02', now), 'By 2 Jan 2027');
  assert.equal(goalDueText(null, now), null);
});

test('goalTracksText says what counts, so a tracked goal never reads as manual', async () => {
  const { goalTracksText } = await import('../src/lib/goalBoardRules');
  assert.match(goalTracksText({ tileType: 'standard', trackedStat: null }, null), /tick this one off yourself/);
  assert.equal(goalTracksText({ tileType: 'drop', trackedStat: null }, [{ name: 'Arcane prayer scroll' }, { name: 'Dexterous prayer scroll' }]), 'Tracked from the game: counts when you get Arcane prayer scroll or Dexterous prayer scroll.');
  assert.equal(goalTracksText({ tileType: 'standard', trackedStat: 'level:overall', statType: 'skill' }, null), 'Tracked from the game: your total level.');
  assert.equal(goalTracksText({ tileType: 'ca', trackedStat: null }, null), 'Tracked from the game: your combat achievements.');
});

test('checkGoalDue takes a day or nothing', async () => {
  const { checkGoalDue } = await import('../src/lib/goalEditorRules');
  assert.deepEqual(checkGoalDue('2027-02-03'), { ok: true, value: '2027-02-03' });
  assert.deepEqual(checkGoalDue(''), { ok: true, value: null });
  assert.equal(checkGoalDue('tomorrow').ok, false);
});

test('an item goal can need every item: one requirement each', async () => {
  const { checkGoalAdd } = await import('../src/lib/goalEditorRules');
  const out = checkGoalAdd({ kind: 'item', itemIds: [1, 2], itemNames: ['A', 'B'], match: 'all', target: '2' });
  assert.ok(out.ok);
  assert.equal(out.tile.label, '2 each of A + B');
  assert.equal(out.tile.trackedItemIds, null);
  assert.deepEqual(JSON.parse(out.tile.itemRequirements!), [{ itemId: 1, name: 'A', requiredAmount: 2 }, { itemId: 2, name: 'B', requiredAmount: 2 }]);
  const one = checkGoalAdd({ kind: 'item', itemIds: [1], itemNames: ['A'], match: 'all' });
  assert.ok(one.ok && one.tile.trackedItemIds === '[1]', 'one item is just that item');
});
