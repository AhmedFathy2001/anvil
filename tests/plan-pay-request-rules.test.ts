import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PAYER_GRANTED_EVENT,
  PAY_REQUEST_DISMISSED_EVENT,
  PAY_REQUEST_EVENT,
  REASK_MS,
  canAskToPay,
  payGrantedText,
  payRequestOwnerText,
  payRequestStates,
} from '../src/lib/planPayRequestRules';

test('an ask stays open until the owner lets them pay or dismisses it', () => {
  const s = payRequestStates([
    { eventType: PAY_REQUEST_EVENT, userId: 7, atMs: 100 },
    { eventType: PAY_REQUEST_EVENT, userId: 8, atMs: 200 },
    { eventType: PAYER_GRANTED_EVENT, userId: 7, atMs: 300 },
    { eventType: PAY_REQUEST_DISMISSED_EVENT, userId: 9, atMs: 50 }, // nothing to close
  ]);
  assert.deepEqual(s.get(7), { askedAtMs: 100, open: false });
  assert.deepEqual(s.get(8), { askedAtMs: 200, open: true });
  assert.equal(s.has(9), false);
});

test('order in the log does not matter; a later ask reopens', () => {
  const s = payRequestStates([
    { eventType: PAY_REQUEST_EVENT, userId: 7, atMs: 500 },
    { eventType: PAY_REQUEST_DISMISSED_EVENT, userId: 7, atMs: 300 },
    { eventType: PAY_REQUEST_EVENT, userId: 7, atMs: 100 },
  ]);
  assert.deepEqual(s.get(7), { askedAtMs: 500, open: true });
});

test('once a week per person', () => {
  assert.equal(canAskToPay(undefined, 0), true);
  assert.equal(canAskToPay({ askedAtMs: 0, open: true }, REASK_MS - 1), false);
  assert.equal(canAskToPay({ askedAtMs: 0, open: false }, REASK_MS - 1), false, 'a dismissal does not reset the week');
  assert.equal(canAskToPay({ askedAtMs: 0, open: true }, REASK_MS), true);
});

test('wording', () => {
  assert.equal(payRequestOwnerText({ name: 'Mo', role: 'moderator', clanName: 'AFK' }).title, "Mo (mod) asked to pay for AFK's plan");
  assert.equal(payGrantedText('AFK').title, "You can now pay for AFK's plan");
  assert.ok(!payRequestOwnerText({ name: 'Mo', role: 'admin', clanName: 'AFK' }).body.includes(' · '));
});
