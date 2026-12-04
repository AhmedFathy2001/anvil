// The pre-trip check's tile rules (lib/tripGearRules): which open gear-ruled tiles a trip is for, what
// the worn and packed setup breaks of them, what is left to the run, and the overlay's lines. No database.
//
// Run: npx tsx --test tests/trip-gear-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { heldKind, judgeHeld, ruledTiles, tilesForTrip, tileName, tripRules, withRuleWarn, type ConfigTile, type HeldLookup, type RuledTile } from '../src/lib/tripGearRules.ts';
import { tripContent, monsterContent } from '../src/lib/tripContent.ts';

const ITEMS: Record<number, { n: string; p?: number; slot?: boolean }> = {
  20997: { n: 'Twisted bow', p: 1_500_000_000, slot: true },
  21000: { n: 'Twisted buckler', p: 20_000_000, slot: true },
  6570: { n: 'Fire cape', slot: true },
  11665: { n: 'Void melee helm', slot: true },
  1712: { n: 'Amulet of glory(4)', p: 15_000, slot: true },
  385: { n: 'Shark', p: 900 },
  3144: { n: 'Cooked karambwan', p: 500 },
  6685: { n: 'Saradomin brew(4)', p: 8_000 },
  3024: { n: 'Super restore(4)', p: 12_000 },
  2434: { n: 'Prayer potion(4)', p: 9_000 },
  560: { n: 'Death rune', p: 200 },
  8013: { n: 'Teleport to house', p: 600 },
  20899: { n: 'Overload (4)', },
  4151: { n: 'Abyssal whip', p: 1_400_000, slot: true },
};
const look: HeldLookup = {
  price: (id) => ITEMS[id]?.p,
  name: (id) => ITEMS[id]?.n,
  slotted: (id) => !!ITEMS[id]?.slot,
};
const fmt = (n: number) => (n >= 1_000_000_000 ? `${+(n / 1e9).toFixed(1)}b` : n >= 1_000_000 ? `${+(n / 1e6).toFixed(1)}m` : n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`);

const kill = (x: Partial<ConfigTile>): ConfigTile => ({ tileId: 1, label: 'Tile', requiredAmount: 1, currentAmount: 0, ...x });
const ruled = (x: Partial<RuledTile>): RuledTile => ({ tileId: 1, label: 'Tile', board: null, rules: {}, names: [], raids: [], ...x });

test('only open tiles with gear rules are taken; competitive ones are always open', () => {
  const tiles = ruledTiles({
    trackedKills: [
      kill({ tileId: 1, label: 'Vorkath budget', targetNpcs: ['Vorkath'], conditions: { gear: { maxGp: 50_000_000 } } }),
      kill({ tileId: 2, label: 'Vorkath plain', targetNpcs: ['Vorkath'], conditions: {} }),
      kill({ tileId: 3, label: 'Done', targetNpcs: ['Vorkath'], currentAmount: 5, requiredAmount: 5, conditions: { gear: { noFood: true } } }),
      kill({ tileId: 4, label: 'Most Vorkath', compete: 'most', currentAmount: 9, requiredAmount: 1, targetNpcs: ['Vorkath'], conditions: { gear: { untradeable: true } } }),
      kill({ tileId: 5, label: 'Team says done', targetNpcs: ['Zulrah'], conditions: { gear: { noFood: true } } }),
    ],
    trackedRaids: [{ tileId: 6, label: 'ToA no food', keys: ['tombs of amascut'], conditions: { raids: [{ raid: 'toa' }], gear: { noFood: true } }, completed: false }],
    trackedTimed: [{ tileId: 7, label: 'Fast Zulrah · Summer', activity: 'Zulrah', conditions: { gear: { noPotions: true } }, board: { name: 'Summer' } }],
    completedTiles: [{ tileId: 5 }],
  });
  assert.deepEqual(tiles.map((t) => t.tileId).sort(), [1, 4, 6, 7]);
  const timed = tiles.find((t) => t.tileId === 7)!;
  // Another board's " · <board>" suffix is dropped: the board is said in words instead.
  assert.equal(timed.label, 'Fast Zulrah');
  assert.equal(tileName({ label: timed.label, board: timed.board }), 'Fast Zulrah (Summer)');
});

test('a tile matches its trip by raid, by trip name, or by one of the trip’s monsters', () => {
  const toa = tripContent('toa')!;
  const barrows = tripContent('barrows')!;
  const tiles = [
    ruled({ tileId: 1, raids: ['toa'] }),
    ruled({ tileId: 2, names: ['tombs of amascut expert mode'] }),
    ruled({ tileId: 3, names: ['barrows chests'] }),
    ruled({ tileId: 4, names: ['verac the defiled'] }),
    ruled({ tileId: 5, names: ['vorkath'] }),
    ruled({ tileId: 6, raids: ['cox'] }),
  ];
  assert.deepEqual(tilesForTrip(toa, tiles).map((t) => t.tileId), [1, 2]);
  assert.deepEqual(tilesForTrip(barrows, tiles).map((t) => t.tileId), [3, 4]);
  assert.deepEqual(tilesForTrip(monsterContent('Vorkath#Post-quest'), tiles).map((t) => t.tileId), [5]);
  // "Nex" never matches "Nexus"-like names: whole words only.
  assert.deepEqual(tilesForTrip(tripContent('nex')!, [ruled({ names: ['nexling'] })]), []);
});

test('items sort as the plugin sorts a fight’s: food, drinks, stackables, gear', () => {
  assert.equal(heldKind({ id: 385 }, look), 'food');
  assert.equal(heldKind({ id: 3144 }, look), 'food');
  assert.equal(heldKind({ id: 6685 }, look), 'potion');
  assert.equal(heldKind({ id: 3024 }, look), 'potion');
  // A charged amulet's "(4)" is a charge, not a dose.
  assert.equal(heldKind({ id: 1712 }, look), 'gear');
  assert.equal(heldKind({ id: 560, q: 200 }, look), 'supply');
  assert.equal(heldKind({ id: 8013 }, look), 'supply');
  assert.equal(heldKind({ id: 20997 }, look), 'gear');
});

test('gear over the cap and tradeable gear are named, with the value from prices', () => {
  const v = judgeHeld(ruled({ label: 'Budget Vorkath', rules: { maxGp: 50_000_000, untradeable: true } }), [{ id: 20997 }, { id: 6570 }], [{ id: 385 }, { id: 560, q: 500 }], look, fmt);
  assert.equal(v.ok, false);
  assert.deepEqual(v.broken, ['Tradeable gear: Twisted bow', 'Over the 50m gear cap: 1.5b']);
  // Supplies (the shark, the runes) are not gear: neither counted in the value nor called tradeable gear.
  const cheap = judgeHeld(ruled({ rules: { maxGp: 50_000_000 } }), [{ id: 4151 }], [{ id: 385 }, { id: 385 }], look, fmt);
  assert.equal(cheap.ok, true);
  const traded = judgeHeld(ruled({ rules: { untradeable: true } }), [{ id: 20997 }, { id: 21000 }, { id: 6570 }], [], look, fmt);
  assert.deepEqual(traded.broken, ['Tradeable gear: Twisted bow and 1 more']);
});

test('food, potions and healing packed are named by what and how many', () => {
  const inv = [{ id: 385 }, { id: 385 }, { id: 385 }, { id: 385 }, { id: 6685 }, { id: 6685 }, { id: 3024 }];
  assert.deepEqual(judgeHeld(ruled({ rules: { noFood: true } }), [], inv, look, fmt).broken, ['Food in inventory: 4 Shark']);
  assert.deepEqual(judgeHeld(ruled({ rules: { noPotions: true } }), [], inv, look, fmt).broken, ['Potions in inventory: 2 Saradomin brew, 1 Super restore']);
  assert.deepEqual(judgeHeld(ruled({ rules: { noHealing: true } }), [], inv, look, fmt).broken, ['Healing in inventory: 4 Shark, 2 Saradomin brew']);
  // No food and no potions both on: healing adds nothing they didn't say.
  assert.deepEqual(judgeHeld(ruled({ rules: { noFood: true, noPotions: true, noHealing: true } }), [], inv, look, fmt).broken, ['Food in inventory: 4 Shark', 'Potions in inventory: 2 Saradomin brew, 1 Super restore']);
  // Nothing packed: fits.
  assert.equal(judgeHeld(ruled({ rules: { noFood: true, noPotions: true } }), [{ id: 4151 }], [{ id: 560, q: 100 }], look, fmt).ok, true);
});

test('what only the run can tell is left to the run, never failed here', () => {
  const v = judgeHeld(ruled({ rules: { team: { op: 'eq', n: 1 }, rooms: { need: ['cox:tekton'] }, minExtraScale: 3, maxTeamGp: 200_000_000 } }), [{ id: 4151 }], [], look, fmt);
  assert.equal(v.ok, true);
  assert.deepEqual(v.broken, []);
  assert.deepEqual(v.later.sort(), ['raid rooms', 'raid scale', 'team size', "the team's gear total"]);
  // Over the team's whole cap on one's own is a sure break.
  const over = judgeHeld(ruled({ rules: { maxTeamGp: 100_000_000 } }), [{ id: 20997 }], [], look, fmt);
  assert.deepEqual(over.broken, ["Over the team's 100m gear cap on your own: 1.5b"]);
  assert.deepEqual(over.later, []);
});

test('a banned item worn or packed is named, any form the plugin reports as one', () => {
  assert.deepEqual(judgeHeld(ruled({ rules: { banned: [3024] } }), [], [{ id: 3024 }], look, fmt).broken, ['Banned on this tile: Super restore']);
  assert.deepEqual(judgeHeld(ruled({ rules: { banned: [20997] } }), [{ id: 20997 }], [], look, fmt).broken, ['Banned on this tile: Twisted bow']);
  assert.deepEqual(judgeHeld(ruled({ rules: { banned: [20997] } }), [{ id: 4151 }], [{ id: 20997 }], look, fmt).broken, ['Banned on this tile: Twisted bow']);
  assert.equal(judgeHeld(ruled({ rules: { banned: [20997] } }), [{ id: 4151 }], [], look, fmt).ok, true);
  // A form reported under another id (an imbued copy) still hits through `base`.
  const based: HeldLookup = { ...look, base: (id) => (id === 21000 ? 20997 : id) };
  assert.equal(judgeHeld(ruled({ rules: { banned: [20997] } }), [{ id: 21000 }], [], based, fmt).ok, false);
});

test('fight-only rules are left to the run', () => {
  const v = judgeHeld(ruled({ rules: { maxFood: 3, noSpells: ['any'], noSpec: true, survive: 60 } }), [{ id: 4151 }], [{ id: 385 }], look, fmt);
  assert.equal(v.ok, true);
  assert.deepEqual(v.later.sort(), ['how long the fight lasts', 'special attacks', 'spells cast', 'what is eaten and drunk']);
});

test('raid supplies carried in are named', () => {
  assert.deepEqual(judgeHeld(ruled({ rules: { noRaidSupplies: true } }), [{ id: 20997 }], [{ id: 20899 }], look, fmt).broken, ['Raid supplies carried: Overload (4)']);
});

test('a trip with no matching tile has nothing to say; one with tiles says how exact it is', () => {
  const tiles = [ruled({ tileId: 1, label: 'Budget Vorkath', names: ['vorkath'], rules: { maxGp: 50_000_000 } }), ruled({ tileId: 2, label: 'No food Vorkath', names: ['vorkath'], rules: { noFood: true } })];
  assert.equal(tripRules(tripContent('zulrah')!, tiles, [{ id: 20997 }], [], look, fmt), null);
  const r = tripRules(monsterContent('Vorkath#Post-quest'), tiles, [{ id: 4151 }], [{ id: 385 }], look, fmt)!;
  assert.equal(r.gp, 1_400_000);
  assert.deepEqual(r.tiles.map((t) => [t.label, t.ok]), [['Budget Vorkath', true], ['No food Vorkath', false]]);
  assert.ok(r.notes.some((n) => /GE prices/.test(n)));
  assert.ok(r.notes.some((n) => /read by name/.test(n)));
  // No middle-dot joins in anything said.
  for (const s of [...r.notes, ...r.tiles.flatMap((t) => t.broken)]) assert.ok(!s.includes(' · '), s);
});

test('the overlay leads with the broken tile rules and keeps the fight areas', () => {
  const rules = tripRules(monsterContent('Vorkath#Post-quest'), [ruled({ label: 'No food Vorkath', names: ['vorkath'], rules: { noFood: true, noPotions: true } })], [], [{ id: 385 }, { id: 3024 }], look, fmt);
  const ready = withRuleWarn({ ok: true, title: '✓ Ready for Vorkath', lines: [], fight: [9023] }, rules, 'Vorkath')!;
  assert.equal(ready.ok, false);
  assert.equal(ready.title, 'Vorkath: breaks tile rules');
  assert.deepEqual(ready.lines, ['No food Vorkath: Food in inventory: 1 Shark (+1)']);
  assert.deepEqual((ready as { fight?: number[] }).fight, [9023]);
  const problems = withRuleWarn({ ok: false, title: 'Vorkath: 1 problem', lines: ['No antifire packed'] }, rules, 'Vorkath')!;
  assert.equal(problems.title, 'Vorkath: 1 problem');
  assert.deepEqual(problems.lines, ['No food Vorkath: Food in inventory: 1 Shark (+1)', 'No antifire packed']);
  // Nothing broken: the check's own answer, untouched.
  const fine = { ok: true, title: '✓ Ready for Vorkath', lines: [] };
  assert.equal(withRuleWarn(fine, tripRules(monsterContent('Vorkath'), [ruled({ names: ['vorkath'], rules: { noFood: true } })], [], [], look, fmt), 'Vorkath'), fine);
  assert.equal(withRuleWarn(null, null, 'Vorkath'), null);
});

test('the panel card says what breaks, what fits, and what the run decides', async () => {
  const { rulesCard } = await import('../src/lib/pluginUi/tripUi.ts');
  const tiles = [
    ruled({ tileId: 1, label: 'Budget Vorkath', board: 'Summer', names: ['vorkath'], rules: { maxGp: 50_000_000 } }),
    ruled({ tileId: 2, label: 'Solo Vorkath', names: ['vorkath'], rules: { team: { op: 'eq', n: 1 }, noFood: true } }),
  ];
  const r = tripRules(monsterContent('Vorkath#Post-quest'), tiles, [{ id: 20997 }], [], look, fmt)!;
  const json = JSON.stringify(rulesCard(r));
  assert.match(json, /Breaks Budget Vorkath \(Summer\)/);
  assert.match(json, /Over the 50m gear cap: 1\.5b/);
  assert.match(json, /Fits Solo Vorkath’s rules/);
  assert.match(json, /Checked during the run: team size\./);
  assert.ok(!json.includes(' · '));
});
