// Level goals ("1500 total level", "80 Slayer") on a board that counts only a game mode (a Hardcore
// Worlds goals board, rules.mainGameOff). Mode readings are XP per skill, so the level is worked out
// from them (lib/modeStats resolveModeKey); the board shows the mode's number, never the main game's.
//
// Run: npx tsx --test tests/mode-level-goals.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyModeRead, countedModes, mergeModePush, milestoneWithModes, modeCurrentValue, resolveModeKey } from '../src/lib/modeStats.ts';
import { statKeyMoved } from '../src/lib/statLevels.ts';
import { SKILLS } from '../src/lib/constants.ts';
import { XP_TABLE } from '../src/lib/xp.ts';
import type { HiscoresSnapshot } from '../src/lib/hiscores.ts';

const T0 = Date.parse('2026-12-10T12:00:00.000Z');
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const SKILL_NAMES = SKILLS.filter((s) => s !== 'overall');

/** Every skill at `level` (Hitpoints at least 10), as the plugin's login burst sends them. */
function allAt(level: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of SKILL_NAMES) out[s] = XP_TABLE[s === 'hitpoints' ? Math.max(10, level) : level];
  return out;
}
const totalAt = (level: number) => SKILL_NAMES.reduce((n, s) => n + (s === 'hitpoints' ? Math.max(10, level) : level), 0);

function table(xp: Record<string, number>): HiscoresSnapshot {
  const skills: Record<string, { rank: number; level: number; xp: number }> = {};
  for (const [s, v] of Object.entries(xp)) skills[s] = { rank: 1, level: 0, xp: v };
  return { skills, bosses: {} } as unknown as HiscoresSnapshot;
}

const HC = countedModes({ worldModes: ['hardcore'], mainGameOff: true });

test('total level on a mode save is the sum of its skills, from the login burst', () => {
  const json = mergeModePush(null, 'hardcore', allAt(13), iso(T0))!;
  const entry = JSON.parse(json).hardcore;
  const r = resolveModeKey(entry, 'level:overall', 'skill')!;
  assert.equal(r.start, totalAt(13));
  assert.equal(r.credited, totalAt(13));
  assert.equal(r.hiscores, null, 'no table read yet');
  assert.equal(modeCurrentValue(json, HC, ['level:overall'], 'skill'), totalAt(13));
});

test('a single skill level reads that skill only', () => {
  const json = mergeModePush(null, 'hardcore', { slayer: XP_TABLE[55], attack: XP_TABLE[70] }, iso(T0))!;
  assert.equal(modeCurrentValue(json, HC, ['level:slayer'], 'skill'), 55);
});

test('skills with no reading sit at their floor', () => {
  const json = mergeModePush(null, 'hardcore', { attack: XP_TABLE[50] }, iso(T0))!;
  // 50 attack + 10 hp + 1 for each of the other 21.
  assert.equal(modeCurrentValue(json, HC, ['level:overall'], 'skill'), 50 + 10 + (SKILL_NAMES.length - 2));
});

test('no readings at all: nothing to show', () => {
  assert.equal(modeCurrentValue(null, HC, ['level:overall'], 'skill'), null);
});

test('crossing a total level goal completes once the table shows it', () => {
  let json = mergeModePush(null, 'hardcore', allAt(60), iso(T0))!;
  json = mergeModePush(json, 'hardcore', allAt(70), iso(T0 + 48 * HOUR))!;
  const goal = totalAt(65);
  const main = { lifetime: 33, eligible: true, reached: false };
  // Pushed past the goal, but no table read: not yet.
  assert.equal(milestoneWithModes(main, json, HC, ['level:overall'], 'skill', goal).reached, false);
  json = applyModeRead(json, 'hardcore', { at: iso(T0 + 49 * HOUR), snapshot: table(allAt(70)) })!;
  const ms = milestoneWithModes(main, json, HC, ['level:overall'], 'skill', goal);
  assert.equal(ms.reached, true);
  assert.equal(ms.lifetime, totalAt(70));
});

test('a save that started past the goal is not eligible', () => {
  let json = mergeModePush(null, 'hardcore', allAt(80), iso(T0))!;
  json = applyModeRead(json, 'hardcore', { at: iso(T0 + HOUR), snapshot: table(allAt(80)) })!;
  assert.equal(milestoneWithModes({ lifetime: 0, eligible: true, reached: false }, json, HC, ['level:overall'], 'skill', totalAt(70)).reached, false);
});

test('a skill push moves level and overall tiles', () => {
  const moved = new Set(['slayer']);
  assert.equal(statKeyMoved('level:overall', moved), true);
  assert.equal(statKeyMoved('level:slayer', moved), true);
  assert.equal(statKeyMoved('level:attack', moved), false);
  assert.equal(statKeyMoved('overall', moved), true);
  assert.equal(statKeyMoved('zulrah', moved), false);
  assert.equal(statKeyMoved('zulrah', new Set(['zulrah'])), true);
});
