import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findStaffPages, inboxCount, platformRows, staffPages } from '../src/lib/platformNav.ts';
import { childOn } from '../src/components/shell/RailGroups.tsx';
import { CLAN_ROWS, EVENTS_ALSO } from '../src/lib/railTypes.ts';

test('the platform box is seven rows, Inbox counting every queue', () => {
  const badges = { '/staff': 1, '/staff/feedback': 2, '/staff/reports': 3, '/staff/live': 1, '/staff/ownership': 0, '/staff/errors': 4, '/staff/guides': 2, '/staff/prepared': 1 };
  const rows = platformRows(true, badges);
  assert.deepEqual(rows.map((r) => r.label), ['Today', 'Inbox', 'Clans', 'Boards', 'People', 'Money', 'Tools']);
  assert.equal(inboxCount(badges), 10);
  assert.equal(rows[1].badge, 10);
  assert.equal(rows[6].badge, 3);
  // Without root there is no Money, only the subscriptions list, and no Analytics tool.
  const support = platformRows(false, {});
  assert.equal(support[5].label, 'Subscriptions');
  assert.ok(!support[6].children!.some((c) => c.href === '/staff/analytics'));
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

test('on an event, Events stays open with that event lit, else Manage events', () => {
  // As lib/staffNav builds them, with event 12 running.
  const running = ['/admin/events/12'];
  const manage = { href: '/admin/events', label: 'Manage events', exact: true, alsoMatch: ['/admin/schedule', '/admin/events'], exclude: running };
  const live = { href: '/admin/events/12', label: 'Bingo' };
  assert.ok(childOn('/admin/events/12/proofs', live));
  assert.ok(!childOn('/admin/events/12/proofs', manage));
  assert.ok(!childOn('/admin/events/120', live));
  assert.ok(childOn('/admin/events/120', manage));
  assert.ok(childOn('/admin/events/weekly/3', manage));
  assert.ok(childOn('/admin/events', manage));
});

test('the clan rows keep one order', () => {
  assert.deepEqual([...CLAN_ROWS], ['home', 'todo', 'events', 'people', 'guides', 'team', 'money', 'settings']);
});

test('a competition’s standings and a clan event keep the Events menu', () => {
  const events = { href: '/events', label: 'Events', alsoMatch: EVENTS_ALSO };
  for (const path of ['/events', '/events/12/stats', '/weekly', '/weekly/14', '/clan-events/3']) assert.ok(childOn(path, events), path);
  assert.ok(!childOn('/admin/clan-events', events));
  assert.ok(!childOn('/members', events));
});
