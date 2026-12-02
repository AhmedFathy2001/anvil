// A competitive tile from a sentence (lib/competeQuery), with the raid part read by lib/raidQuery. No database.
//
// Run: npx tsx --test tests/compete-query.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseCompeteQuery } from '@/lib/competeQuery';
import { parseRaidQuery } from '@/lib/raidQuery';

test('fastest toa 500 4 man no deaths under 50m each, 150m team', () => {
  const s = 'fastest toa 500 4 man no deaths under 50m each 150m team';
  const q = parseCompeteQuery(s);
  assert.equal(q.compete, 'fastest');
  assert.equal(q.gear.maxGp, 50_000_000);
  assert.equal(q.gear.maxTeamGp, 150_000_000);
  assert.deepEqual(q.gear.team, { op: 'eq', n: 4 });
  const raid = parseRaidQuery(s);
  assert.equal(raid.conditions.raids?.[0]?.raid, 'toa');
});

test('budget, no healing, solo, untradeables, extra scale', () => {
  const q = parseCompeteQuery('speed on a budget solo no brews untradeables only 2 extra scale');
  assert.equal(q.compete, 'score');
  assert.ok(q.scoring?.gear);
  assert.equal(q.gear.noHealing, true);
  assert.equal(q.gear.untradeable, true);
  assert.deepEqual(q.gear.team, { op: 'eq', n: 1 });
  assert.equal(q.gear.minExtraScale, 2);
  assert.equal(parseCompeteQuery('most phosani kills no food').gear.noFood, true);
});
