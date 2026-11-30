import { test } from 'node:test';
import assert from 'node:assert/strict';

import { gumroadCustomerUrl, heldBy, reminderDue, reminderTag, reminderText, waitedFor } from '../src/lib/cancelListRules.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 30, 12);

test('a reminder is due only within three days before the next charge', () => {
  assert.equal(reminderDue(NOW + 2 * DAY, NOW), true);
  assert.equal(reminderDue(NOW + 3 * DAY, NOW), true);
  assert.equal(reminderDue(NOW + 4 * DAY, NOW), false, 'too early');
  assert.equal(reminderDue(NOW - 1, NOW), false, 'already charged');
  assert.equal(reminderDue(null, NOW), false, 'unknown charge date');
});

test('one reminder per membership per charge: the tag names both', () => {
  const a = reminderTag({ subscriptionId: 'sub1', nextChargeAt: NOW + DAY });
  assert.equal(a, '[cancel:sub1:2026-12-01]');
  assert.notEqual(a, reminderTag({ subscriptionId: 'sub1', nextChargeAt: NOW + 31 * DAY }), 'next month is a new reminder');
  assert.notEqual(a, reminderTag({ subscriptionId: 'sub2', nextChargeAt: NOW + DAY }));
});

test('reminder words name the membership, the date and where to cancel', () => {
  const t = reminderText({ what: "The AFK Spot's older Silver membership", why: 'A newer membership pays for the plan now.', nextChargeAt: NOW + DAY });
  assert.match(t.body, /^The AFK Spot's older Silver membership charges again on 1 Dec 2026\./);
  assert.match(t.body, /Settings, Account/);
  assert.doesNotMatch(t.body + t.title, / · /);
});

test('only the holder sees the cancel button', () => {
  const item = { holderUserIds: [7] };
  assert.equal(heldBy(item, 7), true);
  assert.equal(heldBy(item, 8), false);
  assert.equal(heldBy(item, null), false);
});

test('staff link searches by sale id, never by email', () => {
  assert.equal(gumroadCustomerUrl('abc=='), 'https://gumroad.com/customers?query=abc%3D%3D');
  assert.equal(gumroadCustomerUrl(null), null);
  assert.equal(waitedFor(NOW - 3 * DAY, NOW), '3 days');
  assert.equal(waitedFor(NOW - DAY, NOW), '1 day');
  assert.equal(waitedFor(NOW, NOW), 'today');
  assert.equal(waitedFor(null, NOW), null);
});
