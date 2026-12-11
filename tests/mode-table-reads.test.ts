// A board that counts only a game mode (rules.mainGameOff) tracked off that mode's hiscores table with
// the plugin off (lib/modeStats foldTableRead, modeTableReadDue): reads become readings.
//
// Run: npx tsx --test tests/mode-table-reads.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MODE_TABLE_EVERY_MS,
  countedModes,
  foldTableRead,
  mergeModePush,
  milestoneWithModes,
  modeCurrentValue,
  modeTableReadDue,
  parseModeStats,
  resolveModeKey,
  statGainWithModes,
} from '../src/lib/modeStats.ts';
import { SKILLS } from '../src/lib/constants.ts';
import { XP_TABLE } from '../src/lib/xp.ts';
import type { HiscoresSnapshot } from '../src/lib/hiscores.ts';

const T0 = Date.parse('2026-12-11T12:00:00.000Z');
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
const SKILL_NAMES = SKILLS.filter((s) => s !== 'overall');
const HC = countedModes({ worldModes: ['hardcore'], mainGameOff: true });

function table(level: number, bosses: Record<string, number> = {}): HiscoresSnapshot {
  const skills: Record<string, { rank: number; level: number; xp: number }> = {};
  for (const s of SKILL_NAMES) {
    const l = s === 'hitpoints' ? Math.max(10, level) : level;
    skills[s] = { rank: 5, level: l, xp: XP_TABLE[l] };
  }
  skills.overall = { rank: 5, level: 0, xp: 0 };
  const b: Record<string, { rank: number; score: number }> = { zulrah: { rank: -1, score: -1 } };
  for (const [k, v] of Object.entries(bosses)) b[k] = { rank: 9, score: v };
  return { skills, bosses: b };
}
const totalAt = (l: number) => SKILL_NAMES.reduce((n, s) => n + (s === 'hitpoints' ? Math.max(10, l) : l), 0);

test('the first listed read is the starting line', () => {
  const json = foldTableRead(null, 'hardcore', { at: iso(T0), snapshot: table(13, { vorkath: 7 }) })!;
  const e = parseModeStats(json).hardcore;
  assert.equal(e.tf, iso(T0));
  assert.equal(e.first.vorkath, 7);
  assert.equal(e.first.zulrah, undefined, 'unranked keys are not readings');
  assert.equal(modeCurrentValue(json, HC, ['level:overall'], 'skill'), totalAt(13));
  assert.equal(statGainWithModes(null, null, {}, ['vorkath'], 'boss', json, HC), 0);
});

test('later reads move progress, with no first-kill slack and no contradiction', () => {
  let json = foldTableRead(null, 'hardcore', { at: iso(T0), snapshot: table(13, { vorkath: 7 }) })!;
  json = foldTableRead(json, 'hardcore', { at: iso(T0 + HOUR), snapshot: table(20, { vorkath: 12 }) })!;
  assert.equal(statGainWithModes(null, null, {}, ['vorkath'], 'boss', json, HC), 5);
  const r = resolveModeKey(parseModeStats(json).hardcore, 'vorkath', 'boss')!;
  assert.equal(r.state, 'corroborated');
  assert.equal(modeCurrentValue(json, HC, ['level:overall'], 'skill'), totalAt(20));
  // A total level goal crossed between the reads completes (the table shows it).
  assert.equal(milestoneWithModes({ lifetime: 33, eligible: true, reached: false }, json, HC, ['level:overall'], 'skill', totalAt(15)).reached, true);
});

test('a key the table only lists later counts from 0', () => {
  let json = foldTableRead(null, 'hardcore', { at: iso(T0), snapshot: table(13) })!;
  json = foldTableRead(json, 'hardcore', { at: iso(T0 + HOUR), snapshot: table(13, { zulrah: 6 }) })!;
  assert.equal(statGainWithModes(null, null, {}, ['zulrah'], 'boss', json, HC), 6);
});

test('a save the table does not list sets no starting line', () => {
  let json = foldTableRead(null, 'hardcore', { at: iso(T0), snapshot: null })!;
  assert.equal(parseModeStats(json).hardcore.tf, undefined);
  json = foldTableRead(json, 'hardcore', { at: iso(T0 + 3 * HOUR), snapshot: table(40, { vorkath: 50 }) })!;
  // The first LISTED read is the start: its whole history is not a gain.
  assert.equal(statGainWithModes(null, null, {}, ['vorkath'], 'boss', json, HC), 0);
});

test('an older or same read changes nothing', () => {
  const json = foldTableRead(null, 'hardcore', { at: iso(T0 + HOUR), snapshot: table(13) })!;
  assert.equal(foldTableRead(json, 'hardcore', { at: iso(T0), snapshot: table(20) }), null);
});

test('plugin readings keep their own first reading; the table only raises', () => {
  let json = mergeModePush(null, 'hardcore', { vorkath: 3 }, iso(T0))!;
  json = foldTableRead(json, 'hardcore', { at: iso(T0 + HOUR), snapshot: table(13, { vorkath: 9 }) })!;
  const e = parseModeStats(json).hardcore;
  assert.equal(e.first.vorkath, 3);
  assert.equal(e.cur.vorkath, 9);
  assert.equal(e.tk?.vorkath, undefined);
});

test('read cadence: urgent first, then hourly; unlisted saves every 3 hours', () => {
  assert.deepEqual(modeTableReadDue(undefined, T0), { due: true, urgent: true });
  const listed = parseModeStats(foldTableRead(null, 'hardcore', { at: iso(T0), snapshot: table(13) })).hardcore;
  assert.equal(modeTableReadDue(listed, T0 + HOUR / 2).due, false);
  assert.deepEqual(modeTableReadDue(listed, T0 + MODE_TABLE_EVERY_MS), { due: true, urgent: false });
  const absent = parseModeStats(foldTableRead(null, 'hardcore', { at: iso(T0), snapshot: null })).hardcore;
  assert.equal(modeTableReadDue(absent, T0 + 2 * HOUR).due, false);
  assert.equal(modeTableReadDue(absent, T0 + 3 * HOUR).due, true);
});
