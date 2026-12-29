// "Needs attention" on a clan's staff page (lib/clanAttention): what is listed, in what order, and what
// each line offers. Pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { clanAttention, type AttentionFacts } from '../src/lib/clanAttention.ts';

const fine: AttentionFacts = {
  status: 'active', creator: false, verified: true, inGameName: 'Regs', ageDays: 200, owner: { name: 'Marrow', awayDays: 2 }, activeAdmins: 1,
  pendingTransfer: false, quietSyncDays: null, members: 10, memberCap: 50, billing: { state: 'active', label: 'Paying' }, trial: null, openErrors: 0,
  health: { key: 'steady', label: 'Steady', reason: '1 running', flags: [] },
};
const keys = (f: Partial<AttentionFacts>) => clanAttention({ ...fine, ...f }).map((i) => i.key);

test('a clan with nothing wrong has nothing listed', () => {
  assert.deepEqual(keys({}), []);
});

test('an owner is away from 30 days, and not when nothing says when they were seen', () => {
  assert.deepEqual(keys({ owner: { name: 'Marrow', awayDays: 29 } }), []);
  assert.deepEqual(keys({ owner: { name: 'Marrow', awayDays: 30 } }), ['owner-away']);
  assert.deepEqual(keys({ owner: { name: 'Marrow', awayDays: null } }), []);
});

test('with no owner there is nobody to message, so every line offers an owner instead', () => {
  const items = clanAttention({ ...fine, owner: null, quietSyncDays: 40 });
  assert.deepEqual(items.map((i) => i.key), ['no-owner', 'sync']);
  assert.ok(items.every((i) => i.action.kind === 'owner'));
});

test('one problem is one line: a lapsed payment and a quiet roster are not repeated by the health label', () => {
  assert.deepEqual(keys({ billing: { state: 'lapsed', label: 'Lapsed' }, health: { key: 'broken', label: 'Broken', reason: 'Its payment did not go through', flags: [] } }), ['lapsed']);
  assert.deepEqual(keys({ quietSyncDays: 40, health: { key: 'quiet', label: 'Going quiet', reason: '3 on the plugin last week, none this week', flags: [] } }), ['sync']);
  // The Discord bot missing is only in the health label, so that one stays.
  assert.deepEqual(keys({ health: { key: 'broken', label: 'Broken', reason: 'The Anvil bot is not in the Discord server it saved', flags: [] } }), ['health']);
});

test('a creator space and a clan a day old are not asked to prove an in-game name', () => {
  assert.deepEqual(keys({ verified: false }), ['unverified']);
  assert.deepEqual(keys({ verified: false, creator: true }), []);
  assert.deepEqual(keys({ verified: false, ageDays: 1 }), []);
});

test('trial, cap and errors point at the tab that fixes them', () => {
  const items = clanAttention({ ...fine, trial: { name: 'Silver', daysLeft: 3 }, members: 60, openErrors: 2 });
  assert.deepEqual(items.map((i) => (i.action.kind === 'tab' ? i.action.tab : i.action.kind)), ['plan', 'plan', 'events']);
  assert.match(items[0].title, /Silver trial ends in 3 days/);
  assert.deepEqual(keys({ trial: { name: 'Silver', daysLeft: 8 } }), []);
});
