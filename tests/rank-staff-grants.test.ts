import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { RankRule } from '../src/lib/rankRules';
import { autoRuleMatches, decideStaffGrants, grantNote, nextGrants, parseStaffGrants, type DecideInput, type StaffGrants } from '../src/lib/rankStaffGrants';

const order = ['owner', 'deputy owner', 'general', 'captain', 'recruit'];
const numbers = { owner: 126, 'deputy owner': 125, general: 80, captain: 70, recruit: 10 };
const rule = (p: Partial<RankRule>): RankRule => ({ id: 'r', rank: 'general', mode: 'up', roleId: null, keep: false, staff: 'moderator', staffAuto: true, rankNum: 80, ...p });

const base = (p: Partial<DecideInput>): DecideInput => ({ verified: true, rules: [rule({})], order, numbers, grants: {}, people: [], ...p });

test('a rank that meets an automatic rule gives the role and remembers what they had', () => {
  const a = decideStaffGrants(base({ people: [{ userId: 1, rank: 'general', row: null }] }));
  assert.equal(a.length, 1);
  assert.equal(a[0].kind, 'give');
  if (a[0].kind !== 'give') return;
  assert.deepEqual(a[0].set, { role: 'moderator', canEditTiles: false });
  assert.deepEqual(a[0].record, { level: 'moderator', rank: 'general', prevRole: 'member', prevEditTiles: false });
  assert.equal(grantNote(a[0]), 'Moderator given: rank General');
});

test('a rank above the rule counts; below does not', () => {
  assert.equal(decideStaffGrants(base({ people: [{ userId: 1, rank: 'deputy owner', row: null }] })).length, 1);
  assert.equal(decideStaffGrants(base({ people: [{ userId: 1, rank: 'captain', row: null }] })).length, 0);
});

test('an ask-me rule gives nothing on its own', () => {
  assert.equal(decideStaffGrants(base({ rules: [rule({ staffAuto: false })], people: [{ userId: 1, rank: 'general', row: null }] })).length, 0);
});

test('a demotion takes it back to what they had before', () => {
  const grants: StaffGrants = { '1': { level: 'moderator', rank: 'general', prevRole: 'member', prevEditTiles: true } };
  const a = decideStaffGrants(base({ grants, people: [{ userId: 1, rank: 'captain', row: { role: 'moderator', canEditTiles: true } }] }));
  assert.equal(a.length, 1);
  assert.equal(a[0].kind, 'take');
  if (a[0].kind !== 'take') return;
  assert.deepEqual(a[0].set, { role: 'member', canEditTiles: true });
  assert.equal(grantNote(a[0]), 'Moderator taken back: rank now Captain');
  assert.deepEqual(nextGrants(grants, a), {});
});

test('leaving the clan takes it back', () => {
  const grants: StaffGrants = { '1': { level: 'moderator', rank: 'general', prevRole: 'member', prevEditTiles: false } };
  const a = decideStaffGrants(base({ grants, people: [{ userId: 1, rank: null, row: { role: 'moderator', canEditTiles: false } }] }));
  assert.equal(a[0].kind, 'take');
  if (a[0].kind === 'take') assert.equal(grantNote(a[0]), 'Moderator taken back: left the clan');
});

test('a role given by hand is never changed', () => {
  // Hand-given admin, rank only earns moderator: left alone.
  assert.equal(decideStaffGrants(base({ people: [{ userId: 1, rank: 'general', row: { role: 'admin', canEditTiles: false } }] })).length, 0);
  // Hand-given moderator, rank drops: no record, so nothing taken.
  assert.equal(decideStaffGrants(base({ people: [{ userId: 1, rank: 'recruit', row: { role: 'moderator', canEditTiles: false } }] })).length, 0);
});

test('a role changed by hand after a rule gave it is forgotten, not undone', () => {
  const grants: StaffGrants = { '1': { level: 'moderator', rank: 'general', prevRole: 'member', prevEditTiles: false } };
  const a = decideStaffGrants(base({ grants, people: [{ userId: 1, rank: 'recruit', row: { role: 'treasurer', canEditTiles: false } }] }));
  assert.deepEqual(a, [{ kind: 'forget', userId: 1 }]);
});

test('the owner is never given or changed', () => {
  assert.equal(decideStaffGrants(base({ rules: [rule({ staff: 'admin' })], people: [{ userId: 1, rank: 'owner', row: { role: 'owner', canEditTiles: false } }] })).length, 0);
});

test('an unverified clan changes nothing', () => {
  const grants: StaffGrants = { '1': { level: 'moderator', rank: 'general', prevRole: 'member', prevEditTiles: false } };
  assert.equal(decideStaffGrants(base({ verified: false, people: [{ userId: 2, rank: 'general', row: null }] })).length, 0);
  assert.equal(decideStaffGrants(base({ verified: false, grants, people: [{ userId: 1, rank: null, row: { role: 'moderator', canEditTiles: false } }] })).length, 0);
});

test('climbing to a higher rule raises the role and keeps what they had first', () => {
  const rules = [rule({}), rule({ id: 's', rank: 'deputy owner', staff: 'admin', rankNum: 125 })];
  const grants: StaffGrants = { '1': { level: 'moderator', rank: 'general', prevRole: 'member', prevEditTiles: false } };
  const a = decideStaffGrants(base({ rules, grants, people: [{ userId: 1, rank: 'deputy owner', row: { role: 'moderator', canEditTiles: false } }] }));
  assert.equal(a[0].kind, 'give');
  if (a[0].kind === 'give') assert.deepEqual(a[0].record, { level: 'admin', rank: 'deputy owner', prevRole: 'member', prevEditTiles: false });
});

test('a renamed title cannot grant: numbers decide, using the rule’s own number', () => {
  // "recruit" renamed to "general" in game: the clan's numbers now say general is 10.
  const renamed = { owner: 126, general: 10, boss: 80 };
  assert.equal(autoRuleMatches(rule({}), 'general', order, renamed), false);
  assert.equal(autoRuleMatches(rule({}), 'boss', order, renamed), true);
});

test('with no numbers sent yet, the ladder decides', () => {
  assert.equal(autoRuleMatches(rule({ rankNum: null }), 'deputy owner', order, {}), true);
  assert.equal(autoRuleMatches(rule({ rankNum: null }), 'captain', order, {}), false);
});

test('removing every automatic rule takes back what rules gave', () => {
  const grants: StaffGrants = { '1': { level: 'moderator', rank: 'general', prevRole: 'member', prevEditTiles: false } };
  const a = decideStaffGrants(base({ rules: [], grants, people: [{ userId: 1, rank: 'general', row: { role: 'moderator', canEditTiles: false } }] }));
  assert.equal(a[0].kind, 'take');
});

test('a tile editor rule only adds the editor switch', () => {
  const a = decideStaffGrants(base({ rules: [rule({ staff: 'editor' })], people: [{ userId: 1, rank: 'general', row: null }] }));
  assert.equal(a[0].kind, 'give');
  if (a[0].kind === 'give') assert.deepEqual(a[0].set, { role: 'member', canEditTiles: true });
});

test('the stored record parses defensively', () => {
  assert.deepEqual(parseStaffGrants('nope'), {});
  assert.deepEqual(parseStaffGrants(JSON.stringify({ x: {}, '3': { level: 'owner' }, '4': { level: 'admin', prevRole: 'moderator' } })), {
    '4': { level: 'admin', rank: null, prevRole: 'moderator', prevEditTiles: false },
  });
});
