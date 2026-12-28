import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DECISION_KEY, applyDismissed, buildDecisions, disputeDecisions, isNote, parseDismissed, queueDecisions, sortDecisions, pruneDismissed, type DecisionClanInput } from '../src/lib/staffDecisions.ts';
import { ownerMessageDraft } from '../src/lib/staffMessageText.ts';

const clan = (over: Partial<DecisionClanInput>): DecisionClanInput => ({
  id: 1, name: 'Clan', hasOwner: true, verified: true, creator: false, healthKey: 'steady', healthReason: '1 running', flags: [], billing: 'free', billingLabel: 'Free', botMissing: false, engaged: true, ageDays: 200, ...over,
});
const build = (clans: DecisionClanInput[], errors = 0, versions: { version: string; accounts: number }[] = []) => buildDecisions({ clans, errors, versions });

test('a quiet platform has nothing to decide', () => {
  assert.deepEqual(build([clan({})]), []);
});

test('worst first: broken, then money, then quiet, stuck and notes', () => {
  const d = build(
    [
      clan({ id: 1, name: 'Stuck Co', healthKey: 'stuck', healthReason: 'Joined 11 days ago and has never created an event' }),
      clan({ id: 2, name: 'Quiet Co', healthKey: 'quiet', healthReason: '6 on the plugin last week, none this week' }),
      clan({ id: 3, name: 'Embervale', botMissing: true }),
      clan({ id: 4, name: 'Cloudvale', flags: ['trial-ending'], billing: 'trialing', billingLabel: 'Trial · 5 days left' }),
    ],
    3,
  );
  assert.deepEqual(d.map((x) => x.key), ['bot-missing', 'trial', 'quiet', 'stuck', 'errors']);
  assert.equal(d[0].title, "Embervale's Discord features are not working");
  assert.equal(d[1].detail, '1 of them has run an event with players on the plugin: the likely ones to stay.');
  assert.equal(d[1].clans[0].why, 'Trial · 5 days left: has run an event and has players on the plugin');
});

test('a trial with no sign of use says what is missing', () => {
  const [d] = build([clan({ flags: ['trial-ending'], billing: 'trialing', billingLabel: 'Trial · 2 days left', engaged: false, healthKey: 'stuck', healthReason: 'Joined 12 days ago and has never created an event' })]);
  assert.equal(d.key, 'trial');
  assert.equal(d.detail, 'None has run an event with players on the plugin yet.');
  assert.equal(d.clans[0].why, 'Trial · 2 days left: joined 12 days ago and has never created an event');
});

test('the plugin line shows only while most players are on an older build', () => {
  assert.equal(build([], 0, [{ version: '1.17.1', accounts: 15 }, { version: '1.17.0', accounts: 156 }])[0].title, '156 of 171 players are not on plugin 1.17.1 yet');
  assert.deepEqual(build([], 0, [{ version: '1.17.1', accounts: 150 }, { version: '1.17.0', accounts: 20 }]), []);
});

test('a creator space is never called unverified, and an ownerless clan is not asked to verify', () => {
  assert.deepEqual(build([clan({ verified: false, creator: true })]), []);
  assert.deepEqual(build([clan({ verified: false, hasOwner: false })]).map((x) => x.key), ['ownerless']);
});

test('new clans get a hello, newest first, and only with an owner to write to', () => {
  const d = build([clan({ id: 5, name: 'Old', ageDays: 40 }), clan({ id: 6, name: 'Week', ageDays: 6 }), clan({ id: 7, name: 'Today', ageDays: 0 }), clan({ id: 8, name: 'Nobody', ageDays: 1, hasOwner: false })]);
  const line = d.find((x) => x.key === 'new-clans')!;
  assert.deepEqual(line.clans.map((c) => [c.name, c.welcome]), [['Today', true], ['Week', true]]);
  assert.match(line.clans[0].why, /^Created today/);
  assert.equal(line.title, '2 clans were created in the last 14 days');
  const mixed = build([clan({ id: 7, ageDays: 0 }), clan({ id: 9, name: 'Stream', ageDays: 2, creator: true })]).find((x) => x.key === 'new-clans')!;
  assert.equal(mixed.title, '1 clan and 1 creator space were created in the last 14 days');
  assert.match(mixed.clans[1].why, /^Creator space, created 2 days ago/);
  assert.match(ownerMessageDraft('Today', null, true), /welcome to Anvil/);
  assert.doesNotMatch(ownerMessageDraft('Today', 'x', true), /writing about/);
});

test('a dismissed line stays away until it grows, and a new clan is growth', () => {
  const two = build([clan({ id: 1, healthKey: 'stuck', healthReason: 'r' }), clan({ id: 2, healthKey: 'stuck', healthReason: 'r' })]);
  const stuck = two.find((x) => x.key === 'stuck')!;
  assert.equal(stuck.size, 2);
  assert.equal(applyDismissed(two, { stuck: 2 }).open.some((x) => x.key === 'stuck'), false);
  assert.equal(applyDismissed(two, { stuck: 2 }).hidden, 1);
  assert.equal(applyDismissed(two, { stuck: 1 }).open.some((x) => x.key === 'stuck'), true, 'one more clan stuck brings it back');
  // New clans are sized by the newest one, so one ageing out as another arrives still shows.
  const a = build([clan({ id: 6, ageDays: 3 })]).find((x) => x.key === 'new-clans')!;
  const b = build([clan({ id: 9, ageDays: 0 })]).find((x) => x.key === 'new-clans')!;
  assert.equal(applyDismissed([b], { 'new-clans': a.size }).open.length, 1);
  assert.deepEqual(parseDismissed('{"stuck":2,"BAD KEY":1,"x":"y"}'), { stuck: 2 });
  assert.deepEqual(parseDismissed('not json'), {});
  assert.deepEqual(pruneDismissed(two, { stuck: 2, gone: 4 }), { stuck: 2 });
});

test('queues: only those with something in them, and never a Dismiss', () => {
  const d = queueDecisions({ feedback: 1, reports: 2, ownership: 0, library: 0, spaceClaims: 0 });
  assert.deepEqual(d.map((x) => [x.title, x.href, x.queue]), [['2 reports to look at', '/staff/reports', true], ['1 message to answer', '/staff/feedback', true]]);
});

test('a disputed name is one line whose key can be dismissed, and comes back on another try', () => {
  const at = (refused: number) => disputeDecisions([{ inGameName: 'Iron Vale', clans: [{ id: 12, name: 'B', verified: false, refusedAttempts: refused }, { id: 3, name: 'A', verified: true, refusedAttempts: 0 }] }]);
  const [d] = at(4);
  assert.equal(d.key, 'name-3-12');
  assert.match(d.key, DECISION_KEY);
  assert.deepEqual(parseDismissed(JSON.stringify({ [d.key]: d.size })), { [d.key]: d.size });
  assert.equal(applyDismissed([d], { [d.key]: d.size }).open.length, 0);
  assert.equal(applyDismissed(at(5), { [d.key]: d.size }).open.length, 1);
});

test('one list, worst first, with notes last', () => {
  const list = sortDecisions([...build([clan({ id: 3, name: 'E', botMissing: true })], 2), ...queueDecisions({ feedback: 1, reports: 0, ownership: 0, library: 0, spaceClaims: 0 })]);
  assert.deepEqual(list.map((x) => x.key), ['bot-missing', 'queue-feedback', 'errors']);
  assert.deepEqual(list.map(isNote), [false, false, true]);
});
