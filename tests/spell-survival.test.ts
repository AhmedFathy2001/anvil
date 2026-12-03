// Pure tests for spell / special attack rules (lib/spellRules, lib/gearRules) and survival tiles:
// the plugin's `fight` death fact, 'longest' competitive kill tiles and "survive at least" rules.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTOCAST_SPELLS, judgeSpells, spellName, spellRulesWords } from '@/lib/spellRules';
import { gearRulesSentence, judgeGear, normalizeGearRules, parseEncounter, type GearLookup } from '@/lib/gearRules';
import { matchFacts, type FactBoard, type GearCheck, type KillTile, type Tracked } from '@/lib/pluginFacts/match';
import { parseFacts } from '@/lib/pluginFacts/parse';
import { planSubmissions } from '@/lib/pluginFacts/plan';
import { competeError, rankCompete, resultWords, runValue } from '@/lib/competeRules';
import { parseCompeteQuery } from '@/lib/competeQuery';

const look: GearLookup = { price: () => undefined, name: () => undefined };
const gear: GearCheck = { ...look, fmt: (n) => `${n}` };
const fmt = (n: number) => `${n}`;
const board: FactBoard = { eventId: 1, teamId: 2, playerId: 3 };

test('autocast values follow the wiki table', () => {
  assert.equal(AUTOCAST_SPELLS[44], 'Shadow Barrage');
  assert.equal(AUTOCAST_SPELLS[46], 'Ice Barrage');
  assert.equal(AUTOCAST_SPELLS[51], 'Fire Surge');
  assert.equal(spellName('autocast 32'), 'Shadow Rush');
  assert.equal(spellName('autocast 99'), null);
  assert.equal(spellName('Blood Blitz'), 'Blood Blitz');
});

test('spell families refuse what was cast, with the spell named', () => {
  assert.deepEqual(judgeSpells(['shadow'], ['Ice Barrage', 'Shadow Barrage']).why, ["you cast Shadow Barrage, and Shadow spells aren't allowed"]);
  assert.deepEqual(judgeSpells(['shadow'], ['autocast 44']).why, ["you autocast Shadow Barrage, and Shadow spells aren't allowed"]);
  assert.deepEqual(judgeSpells(['shadow'], ['Ice Barrage']).why, []);
  assert.deepEqual(judgeSpells(['ancient'], ['Smoke Burst']).why, ["you cast Smoke Burst, and Ancient Magicks aren't allowed"]);
  assert.deepEqual(judgeSpells(['standard'], ['Fire Surge']).why.length, 1);
  assert.deepEqual(judgeSpells(['standard'], ['Ice Barrage']).why, []);
  assert.deepEqual(judgeSpells(['arceuus'], ['Undead Grasp']).why.length, 1);
  assert.deepEqual(judgeSpells(['any'], ['Vengeance']).why, ["you cast Vengeance, and no spells are allowed"]);
});

test('an unknown autocast counts for "any spell" and leaves a family unchecked', () => {
  assert.equal(judgeSpells(['any'], ['autocast 77']).why.length, 1);
  const v = judgeSpells(['shadow'], ['autocast 77']);
  assert.deepEqual(v.why, []);
  assert.deepEqual(v.unsure, ['Shadow spells']);
  // A Shadow spell seen beside the unknown one still refuses outright.
  assert.equal(judgeSpells(['shadow'], ['autocast 77', 'Shadow Rush']).why.length, 1);
});

test('judgeGear: spell, spec and survival rules', () => {
  const r = normalizeGearRules({ noSpells: ['shadow', 'bogus'], noSpec: true, survive: 300 })!;
  assert.deepEqual(r, { noSpells: ['shadow'], noSpec: true, survive: 300 });
  const enc = parseEncounter({ g: [], c: ['Shadow Barrage'], sa: 2, t: 120 })!;
  assert.deepEqual(judgeGear(r, enc, look, fmt).why, ["you cast Shadow Barrage, and Shadow spells aren't allowed", 'you used a special attack', 'the fight lasted 2:00, needs 5:00 or more']);
  assert.equal(judgeGear(r, parseEncounter({ g: [], t: 301 })!, look, fmt).ok, true);
  // An older plugin (none of the new fields) can't be checked.
  assert.deepEqual(judgeGear({ noSpec: true }, parseEncounter({ g: [] })!, look, fmt).why, ["your spells and special attacks weren't seen; update the Anvil plugin"]);
  // An unknown autocast: refused unless the tile allows it.
  const unk = parseEncounter({ g: [], c: ['autocast 90'], t: 10 })!;
  assert.match(judgeGear({ noSpells: ['ice'] }, unk, look, fmt).why[0], /couldn't be checked/);
  assert.equal(judgeGear({ noSpells: ['ice'], spellsUnsure: true }, unk, look, fmt).ok, true);
  assert.equal(gearRulesSentence({ noSpells: ['shadow', 'ice'], noSpec: true, survive: 272 }, fmt), 'no Shadow spells or Ice spells (best effort), no special attacks, lasting 4:32 or more');
  assert.equal(spellRulesWords(['any', 'ice']), 'no spells');
});

test('parseFacts keeps a fight death with its encounter, drops one without', () => {
  const f = parseFacts([
    { k: 'fight', n: 'The Leviathan', out: 'death', enc: { g: [1], c: ['Ice Barrage'], sa: 0, t: 272 } },
    { k: 'fight', n: 'The Leviathan', out: 'death' },
    { k: 'fight', n: 'The Leviathan', out: 'escape', enc: { g: [] } },
  ]);
  assert.equal(f.length, 1);
  assert.equal(f[0].k, 'fight');
  assert.deepEqual(parseEncounter(f[0].enc), { g: [1], s: [], e: [], d: [], c: ['Ice Barrage'], sa: 0, t: 272 });
});

function kill(extra: Partial<KillTile>): Tracked {
  return { trackedKills: [{ tileId: 10, label: 'Leviathan', requiredAmount: 1, currentAmount: 0, targetNpcs: ['The Leviathan'], board, ...extra }] };
}

test('longest tile: a death and a kill both rank by the fight length', () => {
  const t = kill({ compete: 'longest', conditions: { v: 1, gear: { noSpells: ['shadow'] } } });
  const res = matchFacts(
    parseFacts([
      { k: 'fight', n: 'The Leviathan', out: 'death', enc: { g: [], c: ['Ice Barrage'], t: 272 } },
      { k: 'kill', n: { 'The Leviathan': 1 }, enc: { g: [], c: ['Shadow Barrage'], t: 400 } },
      { k: 'kill', n: { 'The Leviathan': 1 }, enc: { g: [], t: 180 } },
    ]),
    t,
    gear,
  );
  assert.deepEqual(res.credits.map((c) => [c.sec, c.died ?? false]), [[272, true], [180, false]]);
  assert.deepEqual(res.notes, ["Not counted: Leviathan: you cast Shadow Barrage, and Shadow spells aren't allowed."]);
  const plans = planSubmissions(res.credits, (c) => c.board ?? null, null, null, null);
  assert.equal(plans[0].body.durationSeconds, 272);
  assert.match(String(plans[0].body.note), /died after 4:32/);
  const standings = rankCompete('longest', [
    { teamId: 1, playerId: 1, value: runValue('longest', { amount: 1, durationSeconds: 272, gearValue: null }), at: 1 },
    { teamId: 1, playerId: 1, value: 180, at: 2 },
    { teamId: 2, playerId: 2, value: 300, at: 3 },
  ]);
  assert.deepEqual(standings.map((s) => [s.teamId, s.value]), [[2, 300], [1, 272]]);
  assert.equal(resultWords('longest', 272, fmt), '4:32');
  assert.equal(competeError('kill', 'longest'), null);
  assert.ok(competeError('raid', 'longest'));
});

test('survive tile: a long enough death completes it, a short one does not; other kill tiles ignore deaths', () => {
  const t = kill({ conditions: { v: 1, gear: { survive: 300 } } });
  const short = matchFacts(parseFacts([{ k: 'fight', n: 'The Leviathan', out: 'death', enc: { g: [], t: 200 } }]), t, gear);
  assert.equal(short.credits.length, 0);
  assert.deepEqual(short.notes, ['Not counted: Leviathan: the fight lasted 3:20, needs 5:00 or more.']);
  const long = matchFacts(parseFacts([{ k: 'fight', n: 'The Leviathan', out: 'death', enc: { g: [], t: 320 } }]), t, gear);
  assert.equal(long.credits.length, 1);
  assert.equal(long.credits[0].have, 1);
  const plain = matchFacts(parseFacts([{ k: 'fight', n: 'The Leviathan', out: 'death', enc: { g: [], t: 999 } }]), kill({}), gear);
  assert.equal(plain.credits.length, 0);
});

test('describe it: longest, no shadow spells, no spec', () => {
  const q = parseCompeteQuery('longest at leviathan with no shadow spells no spec under 50m');
  assert.equal(q.compete, 'longest');
  assert.deepEqual(q.gear.noSpells, ['shadow']);
  assert.equal(q.gear.noSpec, true);
  assert.equal(q.gear.maxGp, 50_000_000);
  assert.deepEqual(parseCompeteQuery('fastest no ice or blood spells').gear.noSpells, ['ice', 'blood']);
  assert.deepEqual(parseCompeteQuery('no magic').gear.noSpells, ['any']);
});

test('timed fights on one tile are never merged into one run', async () => {
  const { coalesce } = await import('@/lib/pluginFacts/match');
  const t = kill({ compete: 'longest' });
  const res = matchFacts(parseFacts([
    { k: 'kill', n: { 'The Leviathan': 1 }, enc: { g: [], t: 200 } },
    { k: 'kill', n: { 'The Leviathan': 1 }, enc: { g: [], t: 250 } },
  ]), t, gear);
  assert.deepEqual(coalesce(res.credits).map((c) => c.sec), [200, 250]);
});
