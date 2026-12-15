import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findStaffPages, inboxCount, platformRows, staffPages } from '../src/lib/platformNav.ts';
import { eventHereRows, railHereRows } from '../src/lib/railHere.ts';
import { CLAN_ROWS } from '../src/lib/railTypes.ts';

test('the platform box is six rows, Inbox counting every queue', () => {
  const badges = { '/staff': 1, '/staff/feedback': 2, '/staff/reports': 3, '/staff/live': 1, '/staff/ownership': 0, '/staff/errors': 4, '/staff/guides': 2, '/staff/prepared': 1 };
  const rows = platformRows(true, badges);
  assert.deepEqual(rows.map((r) => r.label), ['Today', 'Inbox', 'Clans', 'People', 'Money', 'Tools']);
  assert.equal(inboxCount(badges), 10);
  assert.equal(rows[1].badge, 10);
  assert.equal(rows[5].badge, 3);
  // Without root there is no Money, only the subscriptions list, and no Analytics tool.
  const support = platformRows(false, {});
  assert.equal(support[4].label, 'Subscriptions');
  assert.ok(!support[5].children!.some((c) => c.href === '/staff/analytics'));
});

test('find a staff page reaches pages no row lists', () => {
  const pages = staffPages(false);
  assert.equal(findStaffPages(pages, 'scenarios')[0].href, '/staff/lab/scenarios');
  assert.equal(findStaffPages(pages, 'find person')[0].href, '/staff/people/find');
  assert.equal(findStaffPages(pages, 'categories')[0].href, '/staff/guides/categories');
  assert.deepEqual(findStaffPages(pages, '   '), []);
  // Root-only pages are not offered to support.
  assert.ok(!findStaffPages(pages, 'analytics').length);
});

test('the event box keeps its room only on event pages, at a fixed height', () => {
  assert.equal(railHereRows('/admin/events/12'), 2);
  assert.equal(railHereRows('/admin/events/12/players'), 2);
  assert.equal(railHereRows('/admin/events/weekly/3'), 1);
  assert.equal(railHereRows('/admin/events'), null);
  assert.equal(railHereRows('/admin/events/new'), null);
  for (const stage of ['build', 'run', 'wrap'] as const) {
    assert.equal(eventHereRows({ eventId: 4, stage, pendingSignups: 0, flaggedProofs: 0, unpaidPayouts: 0 }).length, 2);
  }
  const run = eventHereRows({ eventId: 4, stage: 'run', pendingSignups: 5, flaggedProofs: 3, unpaidPayouts: 0 });
  assert.deepEqual(run[1], { href: '/admin/events/4/proofs', label: 'Proofs to check', count: 3, attn: true });
});

test('the clan rows keep one order', () => {
  assert.deepEqual([...CLAN_ROWS], ['home', 'todo', 'events', 'people', 'guides', 'team', 'money', 'settings']);
});

test('the event box only offers what the person may open, and stays two rows', () => {
  const o = { eventId: 4, stage: 'run' as const, pendingSignups: 5, flaggedProofs: 3, unpaidPayouts: 2 };
  // A board editor: the board, never the proof count.
  const editor = eventHereRows({ ...o, may: (h) => h === '/admin/events/4/tiles' || h === '/admin/events' });
  assert.deepEqual(editor.map((r) => r.label), ['Board', 'All events']);
  // A board treasurer at the end: prizes, no Overview.
  const treasurer = eventHereRows({ ...o, stage: 'wrap', may: (h) => h.endsWith('/payouts') || h === '/admin/events' });
  assert.deepEqual(treasurer.map((r) => r.label), ['Prizes to pay', 'All events']);
  // An admin: Overview and the queue, Board left to the tab bar.
  assert.deepEqual(eventHereRows({ ...o, may: () => true }).map((r) => r.label), ['Overview', 'Proofs to check']);
});
