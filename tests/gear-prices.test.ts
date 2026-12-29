// A clan's own gear prices (lib/gearPrices), what each covers (lib/gearPricesResolve), and Cheapest
// team gear (lib/competeRules, lib/competeRuns, lib/pluginFacts/match). No database.
//
// Run: npx tsx --test tests/gear-prices.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { pluginItemId } from '@/lib/bannedGear';
import { competePartyError, competeError, fitGearContest, gearContestFor, rankCompete } from '@/lib/competeRules';
import { buildRuns, type RunRow } from '@/lib/competeRuns';
import { parseCompeteQuery } from '@/lib/competeQuery';
import { gearPriceInput, gearPriceMap, mergedGearPrices, parseGearPriceInput, usesGearValue, versionAt, withGearPrices, SUGGESTED_GEAR_PRICES, type GearPrice } from '@/lib/gearPrices';
import { resolveGearPrice, suggestedGearPrices } from '@/lib/gearPricesResolve';
import { gearValue } from '@/lib/gearRules';
import { worthNotes, type ItemWorth } from '@/lib/gearWorth';
import { parseGpInput } from '@/lib/adminEventsFormat';
import { matchFacts, type Tracked } from '@/lib/pluginFacts/match';
import { parseConditions, type TileConditions } from '@/lib/tileConditions';
import { TIMED_ACTIVITY_SUGGESTIONS } from '@/lib/timedActivities';

const INFERNAL = 21295;
const INFERNAL_MAX = 21285;
const FIRE = 6570;
const price = (id: number, gp: number) => resolveGearPrice({ id, gp })!;
const market = (id: number): ItemWorth => (id === 4151 ? { gp: 1_400_000, how: 'market' } : { gp: 0, how: 'none' });

test('an Infernal cape at 10m counts 10m, as the cape or the max cape; a fire cape still counts nothing', () => {
  const worth = withGearPrices(market, gearPriceMap([price(INFERNAL, 10_000_000)]), pluginItemId);
  const look = { price: () => undefined, name: () => undefined, worth };
  assert.equal(gearValue({ g: [pluginItemId(INFERNAL), 4151] }, look), 11_400_000);
  assert.equal(gearValue({ g: [pluginItemId(INFERNAL_MAX)] }, look), 10_000_000);
  assert.equal(gearValue({ g: [FIRE] }, look), 0);
  assert.deepEqual(worthNotes(worth(INFERNAL), String), ['clan price']);
});

test('a max cape version can be priced apart, whichever was added first', () => {
  for (const list of [[price(INFERNAL, 10e6), price(INFERNAL_MAX, 12e6)], [price(INFERNAL_MAX, 12e6), price(INFERNAL, 10e6)]]) {
    const map = gearPriceMap(list);
    assert.equal(map.get(pluginItemId(INFERNAL)), 10e6);
    assert.equal(map.get(pluginItemId(INFERNAL_MAX)), 12e6);
  }
});

test('the clan price wins over the market, 0 is free, and an event’s own price wins over the clan’s', () => {
  const whip = price(4151, 0);
  assert.equal(withGearPrices(market, gearPriceMap([whip]), pluginItemId)(4151).gp, 0);
  const map = gearPriceMap([price(INFERNAL, 10e6), price(FIRE, 1e6)], [price(INFERNAL, 25e6)]);
  assert.equal(map.get(pluginItemId(INFERNAL)), 25e6);
  assert.equal(map.get(FIRE), 1e6);
  assert.deepEqual(mergedGearPrices([price(INFERNAL, 10e6), price(FIRE, 1e6)], [price(INFERNAL, 25e6)]).map((p) => [p.name, p.gp]), [['Infernal cape', 25e6], ['Fire cape', 1e6]]);
});

test('a tile keeps the prices from before it opened', () => {
  const v = (at: number, gp: number, eventId: number | null = null) => ({ eventId, at, prices: [price(INFERNAL, gp)] });
  const versions = [v(100, 10e6), v(300, 50e6), v(200, 5e6, 7)];
  const gp = (l: GearPrice[]) => l[0]?.gp ?? null;
  assert.equal(gp(versionAt(versions, null, 50)), null, 'opened before any price was set');
  assert.equal(gp(versionAt(versions, null, 250)), 10e6);
  assert.equal(gp(versionAt(versions, null, 400)), 50e6);
  assert.equal(gp(versionAt(versions, null, null)), 50e6, 'no opening time: the newest');
  assert.equal(gp(versionAt(versions, 7, 250)), 5e6);
  assert.equal(gp(versionAt(versions, 8, 250)), null);
});

test('what the editor sends is checked, and a price reads back as typed', () => {
  assert.equal(parseGearPriceInput([{ id: 1, gp: -1 }]).ok, false);
  assert.equal(parseGearPriceInput([{ id: 'x', gp: 1 }]).ok, false);
  assert.equal(parseGearPriceInput('no').ok, false);
  assert.deepEqual(parseGearPriceInput([{ id: 1, gp: 5.5 }, { id: 1, gp: 7 }]), { ok: true, prices: [{ id: 1, gp: 7 }] });
  for (const gp of [0, 999, 1_250_000, 10_000_000, 1_234_567, 2_500_000_000, 1_500]) assert.equal(parseGpInput(gearPriceInput(gp)), gp, String(gp));
  assert.equal(resolveGearPrice({ id: 385, gp: 1 }), null, 'a shark is no gear');
});

test('every suggested item is real gear, each its own item', () => {
  const list = suggestedGearPrices();
  assert.equal(list.length, SUGGESTED_GEAR_PRICES.length);
  assert.equal(new Set(list.map((p) => p.ids[0])).size, list.length);
});

test('which tiles add up gear', () => {
  assert.ok(usesGearValue({ compete: 'cheapest' }));
  assert.ok(usesGearValue({ compete: 'teamgear' }));
  assert.ok(usesGearValue({ compete: 'score', scoring: { gear: 1 } }));
  assert.ok(usesGearValue({ gear: { maxGp: 1 } }));
  assert.ok(!usesGearValue({ compete: 'fastest' }));
  assert.ok(!usesGearValue({ compete: 'score', scoring: {} }));
});

// ── Cheapest team gear ──────────────────────────────────────────────────────────────────────────

const row = (id: number, playerId: number, gp: number | null, more: Partial<RunRow> = {}, party = 3): RunRow => ({ id, teamId: 1, playerId, amount: 1, durationSeconds: 1500, gearValue: gp, facts: { party }, at: id * 1000, ...more });
const gp = (n: number) => `${n / 1e6}m`;
const best = (rows: RunRow[]) => {
  const r = buildRuns('teamgear', null, null, rows, gp);
  return { value: rankCompete('teamgear', r.runs)[0]?.value ?? null, out: r.out.map((o) => o.why), runs: r.runs };
};

test('a trio counts everyone’s gear added up, and nothing until all three are in', () => {
  const two = [row(1, 11, 5e6), row(2, 12, 8e6)];
  assert.equal(best(two).value, null);
  assert.match(best(two).out[0], /1 of the team didn't report/);
  const all = best([...two, row(3, 13, 300e6)]);
  assert.equal(all.value, 313e6);
  assert.deepEqual((all.runs[0].ref as { rows: number[] }).rows, [1, 2, 3], 'every member’s kit can be shown');
});

test('two raids that ended on the same time are not added together', () => {
  const twoTrios = [11, 12, 13, 14, 15, 16].map((p, i) => row(i + 1, p, (i < 3 ? 1 : 2) * 1e6));
  assert.equal(best(twoTrios).value, 3e6);
  // The team cap reads the same totals: two solo clears are two runs.
  const solos = buildRuns('fastest', null, 10e6, [row(1, 11, 8e6, {}, 1), row(2, 12, 8e6, {}, 1)], gp);
  assert.equal(solos.runs.length, 2);
  assert.equal(solos.out.length, 0);
});

test('a team gear cap is never passed by a report that left the others out', () => {
  const cap = (rows: RunRow[], raid = true) => buildRuns('fastest', null, 50e6, rows, gp, raid);
  // The party wasn't seen on one report: it joins the raid it belongs to.
  const mixed = cap([row(1, 11, 40e6), row(2, 12, 40e6, { facts: { party: null } }), row(3, 13, 40e6)]);
  assert.equal(mixed.runs.length, 0);
  assert.match(mixed.out[0].why, /120m, over the 50m/);
  // Reports that disagree are held to the largest party.
  const odd = cap([row(1, 11, 20e6, {}, 2), row(2, 12, 20e6, {}, 3)]);
  assert.equal(odd.runs.length, 0);
  assert.match(odd.out[0].why, /1 of the team didn't report/);
  // Nobody's plugin saw it: unknown in a raid. A boss outside an instance has no party to see.
  const unseen = [row(1, 11, 20e6, { facts: {} })];
  assert.match(cap(unseen).out[0].why, /party size wasn't seen/);
  assert.equal(cap(unseen, false).runs.length, 1);
});

const solo: TileConditions = { v: 1, raids: [{ raid: 'cox', modes: ['cm'], party: { op: 'eq', n: 1 } }] };
const trio: TileConditions = { v: 1, raids: [{ raid: 'cox', modes: ['cm'], party: { op: 'eq', n: 3 } }] };
const any: TileConditions = { v: 1, raids: [{ raid: 'cox', modes: ['cm'] }] };
const inferno: TileConditions = { v: 1, raids: [{ raid: 'inferno', modes: ['normal'], depth: 69 }] };

test('cheapest gear is for solo raids, team gear for groups; runs are solo already', () => {
  assert.equal(competePartyError('cheapest', solo), null);
  assert.ok(competePartyError('cheapest', trio));
  assert.ok(competePartyError('cheapest', any));
  assert.equal(competePartyError('cheapest', inferno), null);
  assert.ok(competePartyError('cheapest', null, { raid: true, party: null }));
  assert.equal(competePartyError('cheapest', null, { raid: true, party: 1 }), null);
  assert.equal(competePartyError('teamgear', trio), null);
  assert.equal(competePartyError('teamgear', any), null);
  assert.ok(competePartyError('teamgear', solo));
  assert.ok(competePartyError('teamgear', inferno));
  assert.ok(competePartyError('teamgear', { ...trio, shared: 'together' }));
  assert.equal(competePartyError('fastest', any), null);
  assert.ok(competeError('timed', 'teamgear'));
});

test('picking the contest fits the raid to it', () => {
  for (const c of [solo, trio, any, { ...trio, shared: 'together' as const }]) {
    assert.equal(competePartyError('cheapest', fitGearContest('cheapest', c)), null);
    assert.equal(competePartyError('teamgear', fitGearContest('teamgear', c)), null);
  }
  assert.deepEqual(fitGearContest('teamgear', trio).raids, trio.raids, 'a size already chosen stays');
  assert.equal(fitGearContest('fastest', any), any);
  assert.equal(gearContestFor('cheapest', trio), 'teamgear');
  assert.equal(gearContestFor('cheapest', any), 'cheapest');
  assert.equal(parseCompeteQuery('cheapest team gear toa 300').compete, 'teamgear');
  assert.equal(parseCompeteQuery('cheapest toa 300').compete, 'cheapest');
});

test('everyone in the raid has to be on the team as it ends', () => {
  const run = (fact: Record<string, unknown>) => {
    const t = { trackedRaids: [{ tileId: 9, label: 'Trio CM', requiredAmount: 1, currentAmount: 0, keys: ['chambers of xeric challenge mode'], compete: 'teamgear', conditions: parseConditions(JSON.stringify(trio)) }] } as unknown as Tracked;
    const look = { price: () => 1_000_000, name: () => 'Thing', fmt: gp };
    return matchFacts([{ k: 'raid', key: 'chambers of xeric challenge mode', sec: 1500, party: 3, deaths: 0, mates: 3, all: true, enc: { g: [4151] }, ...fact }] as never, t, look as never);
  };
  assert.equal(run({}).credits.length, 1);
  for (const fact of [{ mates: 2, all: null }, { mates: null, all: null }]) {
    const r = run(fact);
    assert.equal(r.credits.length, 0);
    assert.match(r.notes.join(), /everyone in the raid has to be on your team/);
  }
  assert.equal(run({ enc: undefined }).credits.length, 0, 'gear not seen');
});

test('awakened bosses can be speed runs', () => {
  for (const b of ['Duke Sucellus', 'Vardorvis', 'Leviathan', 'Whisperer']) assert.ok(TIMED_ACTIVITY_SUGGESTIONS.includes(`${b} (awakened)`), b);
});
