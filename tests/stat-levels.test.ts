import { test } from 'node:test';
import assert from 'node:assert/strict';
import { milestoneState, computeGain } from '../src/lib/statTracking.ts';
import { isLevelStat, levelKeySkill, levelValue } from '../src/lib/statLevels.ts';
import { statLabel, statUnit } from '../src/lib/tileKinds.ts';
import { XP_TABLE } from '../src/lib/xp.ts';
import { SKILLS } from '../src/lib/constants.ts';

// Level goals: "reach 1500 total level", "reach 80 Slayer". The tile names the skill as
// "level:<skill>" and reads the level, so the milestone gate works on it unchanged.

type Sk = Record<string, { rank: number; level: number; xp: number }>;
const snap = (skills: Sk) => ({ skills, bosses: {} }) as never;
const NO_LIVE: Record<string, number> = {};

test('level keys name a real skill, nothing else', () => {
  assert.equal(levelKeySkill('level:overall'), 'overall');
  assert.equal(levelKeySkill('level:slayer'), 'slayer');
  assert.equal(levelKeySkill('level:notaskill'), null);
  assert.equal(levelKeySkill('slayer'), null);
  assert.equal(isLevelStat('level:overall'), true);
  assert.equal(isLevelStat('level:attack,strength'), false, 'a mix of level and XP keys is not a level goal');
});

test('total level is the hiscores overall level when ranked', () => {
  assert.equal(levelValue(snap({ overall: { rank: 5, level: 1499, xp: 40_000_000 } }), 'overall'), 1499);
});

test('an unranked overall still sums its skills, floors included', () => {
  // overall −1: two trained skills, the rest at their floor (10 Hitpoints, 1 elsewhere).
  const v = levelValue(snap({ overall: { rank: -1, level: -1, xp: -1 }, attack: { rank: 9, level: 60, xp: XP_TABLE[60] }, slayer: { rank: -1, level: -1, xp: XP_TABLE[50] } }), 'overall');
  // attack 60 + slayer 50 (from its xp) + hitpoints 10 + every other skill at 1.
  const others = SKILLS.filter((k) => !['overall', 'attack', 'slayer', 'hitpoints'].includes(k)).length;
  assert.equal(v, 60 + 50 + 10 + others);
});

test('reaching 1500 total completes; someone already there is locked out', () => {
  const at = (level: number) => snap({ overall: { rank: 1, level, xp: 1 } });
  assert.deepEqual(milestoneState(at(1490), at(1500), NO_LIVE, ['level:overall'], 'skill', 1500), { lifetime: 1500, eligible: true, reached: true });
  assert.equal(milestoneState(at(1500), at(1510), NO_LIVE, ['level:overall'], 'skill', 1500).reached, false);
});

test('a single skill level goal reads that skill', () => {
  const s = (xp: number) => snap({ slayer: { rank: 1, level: 0, xp } });
  assert.equal(milestoneState(s(XP_TABLE[79]), s(XP_TABLE[80]), NO_LIVE, ['level:slayer'], 'skill', 80).reached, true);
});

test('levels gained also work, and overall XP is untouched', () => {
  const a = snap({ overall: { rank: 1, level: 1400, xp: 10_000_000 } });
  const b = snap({ overall: { rank: 1, level: 1425, xp: 12_000_000 } });
  assert.equal(computeGain(a, b, NO_LIVE, ['level:overall'], 'skill'), 25);
});

test('labels and units read as levels', () => {
  assert.equal(statLabel('level:overall', 'skill'), 'Total level');
  assert.equal(statLabel('level:slayer', 'skill'), 'Slayer level');
  assert.equal(statUnit('level:overall', 'skill'), '');
  assert.equal(statUnit('slayer', 'skill'), 'XP');
  assert.equal(statUnit('zulrah', 'boss'), 'KC');
});

test('a level tile wears its skill icon, total level the Stats icon', async () => {
  const { deriveTileIcon } = await import('../src/lib/tileIcons.ts');
  assert.match(deriveTileIcon({ tileType: 'standard', trackedStat: 'level:overall', statType: 'skill' }) ?? '', /Stats_icon/);
  assert.match(deriveTileIcon({ tileType: 'standard', trackedStat: 'level:slayer', statType: 'skill' }) ?? '', /Slayer_icon/);
});

test('PK loot wears the skull, a Doom delve the boss', async () => {
  const { deriveTileIcon } = await import('../src/lib/tileIcons.ts');
  assert.match(deriveTileIcon({ tileType: 'valuetotal', sourceNpcs: '["PvP"]' }) ?? '', /Skull/);
  assert.doesNotMatch(deriveTileIcon({ tileType: 'valuetotal', sourceNpcs: '["Vorkath"]' }) ?? '', /Skull/);
  assert.ok(deriveTileIcon({ tileType: 'raid', conditions: '{"v":1,"raids":[{"raid":"doom","modes":["normal"],"depth":10}]}' }));
});
