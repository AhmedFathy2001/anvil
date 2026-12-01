// Pure tests for competitive tiles (lib/competeRules) and gear rules judged per encounter
// (lib/gearRules), through the plugin-facts matcher and rule table. No database.
//
// Run: npx tsx --test tests/competitive-tiles.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { competeError, rankCompete, resultWords, runValue } from '@/lib/competeRules';
import { type GearLookup, gearValue, isRaidSupply, judgeGear, normalizeGearRules, parseEncounter, roomsError } from '@/lib/gearRules';
import { formatGp } from '@/lib/itemPrices';
import { type GearCheck, matchFacts, killWantsProof, type Tracked } from '@/lib/pluginFacts/match';
import { buildRuleTable, COMPETE_OPEN } from '@/lib/pluginFacts/rules';
import { parseFacts } from '@/lib/pluginFacts/parse';
import { validateConditions } from '@/lib/tileConditionsCheck';

const TBOW = 20997;
const SHARK = 385;
const BREW = 6685;
const VOID_TOP = 8839;
const HONEY = 27315;
const NAMES: Record<number, string> = { [TBOW]: 'Twisted bow', [SHARK]: 'Shark', [BREW]: 'Saradomin brew(4)', [VOID_TOP]: 'Void knight top', [HONEY]: 'Honey locust' };
const PRICES: Record<number, number> = { [TBOW]: 1_400_000_000, [SHARK]: 900, [BREW]: 8_000 };
const look: GearLookup = { price: (id) => PRICES[id], name: (id) => NAMES[id] };
const gear: GearCheck = { ...look, fmt: formatGp };

test('gear rules: untradeable only, food, potions, raid supplies, value cap', () => {
  const enc = { g: [TBOW, VOID_TOP], s: [SHARK], e: [SHARK], d: [BREW] };
  assert.equal(gearValue(enc, look), 1_400_000_000);
  const v = judgeGear({ untradeable: true, noFood: true, noPotions: true, maxGp: 5_000_000 }, enc, look, formatGp);
  assert.equal(v.ok, false);
  assert.match(v.why.join('|'), /a Twisted bow \(only untradeable gear/);
  assert.match(v.why.join('|'), /ate a Shark/);
  assert.match(v.why.join('|'), /drank a Saradomin brew/);
  assert.match(v.why.join('|'), /over the 5\.0m cap/);
  // Supplies (held food) are exempt from "untradeable only".
  assert.equal(judgeGear({ untradeable: true }, { g: [VOID_TOP], s: [SHARK] }, look, formatGp).ok, true);
  assert.equal(judgeGear({ noRaidSupplies: true }, { g: [VOID_TOP], e: [HONEY] }, look, formatGp).ok, false);
  assert.equal(isRaidSupply('Twisted bow'), false);
  assert.equal(isRaidSupply('Overload (+)(4)'), true);
  // No encounter from an older plugin: a ruled tile refuses and says why.
  assert.match(judgeGear({ noFood: true }, null, look, formatGp).why[0], /update the Anvil plugin/);
});

test('gear rules: only known fields are stored, and only on fight tiles', () => {
  assert.deepEqual(normalizeGearRules({ noFood: true, junk: 1, maxGp: '5000000' }), { noFood: true, maxGp: 5_000_000 });
  assert.equal(normalizeGearRules({ noFood: false }), null);
  const c = validateConditions({ v: 1, gear: { untradeable: true } });
  assert.ok(c.ok && c.value?.gear?.untradeable);
  assert.equal(parseEncounter({ g: [1, 'x', -2, 3] })?.g.join(), '1,3');
});

test('ranking: most adds up, fastest and cheapest take the best run, ties go to the earliest', () => {
  const runs = [
    { teamId: 1, playerId: 10, value: 3, at: 1 },
    { teamId: 2, playerId: 20, value: 5, at: 2 },
    { teamId: 1, playerId: 11, value: 2, at: 3 },
  ];
  const most = rankCompete('most', runs);
  // Both reach 5; team 2 got there first (at 2, team 1 at 3).
  assert.deepEqual(most.map((s) => [s.teamId, s.value]), [[2, 5], [1, 5]]);
  const fast = rankCompete('fastest', [
    { teamId: 1, playerId: 1, value: 1500, at: 1 },
    { teamId: 2, playerId: 2, value: 1400, at: 2 },
    { teamId: 1, playerId: 3, value: 1390, at: 3 },
  ]);
  assert.deepEqual(fast.map((s) => [s.teamId, s.value, s.playerId]), [[1, 1390, 3], [2, 1400, 2]]);
  assert.equal(rankCompete('cheapest', [{ teamId: 1, playerId: 1, value: null, at: 1 }]).length, 0);
  assert.equal(runValue('fastest', { amount: 1, durationSeconds: 0, gearValue: null }), null);
  assert.equal(resultWords('fastest', 1361, formatGp), '22:41');
  assert.equal(competeError('kill', 'fastest') != null, true);
  assert.equal(competeError('raid', 'cheapest'), null);
});

const killTile = (extra: Partial<NonNullable<Tracked['trackedKills']>[number]> = {}): Tracked => ({
  trackedKills: [{ tileId: 7, label: 'Phosani', requiredAmount: 1, currentAmount: 0, targetNpcs: ["Phosani's Nightmare"], ...extra }],
});

test('matcher: a competitive kill tile takes every kill, as a ping, with the gear value', () => {
  const t = killTile({ compete: 'most', currentAmount: 1 });
  const facts = parseFacts([{ k: 'kill', n: { "phosani's nightmare": 1 }, enc: { g: [VOID_TOP], e: [] } }]);
  const out = matchFacts(facts, t, gear);
  assert.equal(out.credits.length, 1, 'a full tile still counts: it never completes mid-event');
  assert.equal(out.credits[0].compete, true);
  assert.equal(killWantsProof(out.credits[0]), false);
});

test('matcher: a gear-ruled kill that ate is not counted, with the reason', () => {
  const t = killTile({ conditions: { v: 1, gear: { noFood: true } } });
  const facts = parseFacts([{ k: 'kill', n: { "phosani's nightmare": 1 }, enc: { g: [VOID_TOP], e: [SHARK] } }]);
  const out = matchFacts(facts, t, gear);
  assert.equal(out.credits.length, 0);
  assert.match(out.notes[0], /^Not counted: Phosani: you ate a Shark \(no food is allowed\)\.$/);
  // Kept to it: counted, judged on the site, value carried.
  const ok = matchFacts(parseFacts([{ k: 'kill', n: { "phosani's nightmare": 1 }, enc: { g: [VOID_TOP] } }]), killTile({ conditions: { v: 1, gear: { noFood: true } } }), gear);
  assert.equal(ok.credits.length, 1);
  assert.equal(ok.credits[0].judged, true);
  assert.equal(ok.credits[0].gp, 0);
});

test('matcher: a cheapest raid tile needs the encounter', () => {
  const t: Tracked = { trackedRaids: [{ tileId: 9, label: 'ToA 300', requiredAmount: 1, currentAmount: 1, keys: ['tombs of amascut: expert mode'], compete: 'cheapest', conditions: { v: 1, raids: [{ raid: 'toa', toa: { min: 300, entry: false } }] } }] };
  const none = matchFacts(parseFacts([{ k: 'raid', key: 'Tombs of Amascut: Expert Mode', lvl: 310, sec: 1700 }]), t, gear);
  assert.equal(none.credits.length, 0);
  assert.match(none.notes[0], /update the Anvil plugin/);
  const run = matchFacts(parseFacts([{ k: 'raid', key: 'Tombs of Amascut: Expert Mode', lvl: 310, sec: 1700, enc: { g: [TBOW, VOID_TOP] } }]), t, gear);
  assert.equal(run.credits.length, 1, 'a held tile still takes runs');
  assert.equal(run.credits[0].gp, 1_400_000_000);
});

test('rule table: the plugin sends encounters when a tile judges the fight, and competitive kills never fill', () => {
  const t = killTile({ compete: 'most', currentAmount: 5 });
  const table = buildRuleTable(t);
  assert.equal(table.enc, true);
  const rule = Object.values(table.kills).flat().find((r) => r.t === 7)!;
  assert.equal(rule.of, COMPETE_OPEN);
  assert.equal(rule.quiet, true);
  assert.equal(buildRuleTable(killTile()).enc, undefined);
});

test('fight rules: team size at a boss, and raid rooms from the scout or the bosses hit', () => {
  const j = (rules: Parameters<typeof judgeGear>[0], enc: Parameters<typeof judgeGear>[1]) => judgeGear(rules, enc, look, formatGp);
  assert.equal(j({ team: { op: 'eq', n: 3 } }, { g: [], p: 3 }).ok, true);
  assert.match(j({ team: { op: 'eq', n: 3 } }, { g: [], p: 4 }).why[0], /^4 players fought it, needs exactly 3$/);
  // CoX: a full scout decides both ways.
  const full = { g: [], r: ['Tekton', 'Vasa', 'Crabs', 'Shamans', 'Thieving', 'Guardians'] };
  assert.equal(j({ rooms: { need: ['cox:tekton'], avoid: ['cox:vespula'] } }, full).ok, true);
  assert.match(j({ rooms: { avoid: ['cox:vasa'] } }, full).why[0], /the raid had Vasa/);
  // An incomplete scout: a boss hit still proves a room; an absence can't be known.
  const part = { g: [], r: ['Tekton', 'Unknown (combat)'], n: ['Vespula'] };
  assert.equal(j({ rooms: { need: ['cox:vespula'] } }, part).ok, true);
  assert.match(j({ rooms: { avoid: ['cox:vasa'] } }, part).why[0], /wasn't fully scouted, so Vasa couldn't be checked/);
  assert.equal(j({ rooms: { avoid: ['cox:vasa'] }, unsure: true }, part).ok, true);
  // TFA: the choice bosses from the NPCs hit; one per level.
  assert.equal(j({ rooms: { need: ['tfa:bork'], avoid: ['tfa:xarth'] } }, { g: [], n: ['Archive Guardian', 'Bork', "Dagon'hai Elder"] }).ok, true);
  assert.match(roomsError({ need: ['tfa:bork', 'tfa:ezekiel'] }) ?? '', /same level's choice/);
});
