// Run: npx tsx --test tests/blank-mission.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBlankMission } from '../src/lib/blankMission.ts';

const fresh = { label: 'Mission 4', mission: 1, description: null, tileType: 'standard', trackedStat: null };

test('a mission just added is blank', () => assert.equal(isBlankMission(fresh), true));
test('a name, a task or a stat makes it a real one', () => {
  assert.equal(isBlankMission({ ...fresh, label: 'Kill Zulrah' }), false);
  assert.equal(isBlankMission({ ...fresh, description: 'Get any pet' }), false);
  assert.equal(isBlankMission({ ...fresh, tileType: 'kill' }), false);
  assert.equal(isBlankMission({ ...fresh, trackedStat: 'zulrah' }), false);
});
test('a board tile is never a blank mission', () => assert.equal(isBlankMission({ ...fresh, mission: 0 }), false));
