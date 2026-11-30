import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isYearlySwitchSale, offerYearlySwitch, withSwitch, yearlySavingUsd } from '../src/lib/yearlySwitch';

const DAY = 86_400_000;
const now = Date.UTC(2026, 10, 30);
const base = { recurrence: 'monthly', paidCharges: 3, renewsAtMs: now + 3 * DAY, cancelAtPeriodEnd: false };

test('offered to a monthly payer with 2+ charges in the last week before renewal', () => {
  assert.equal(offerYearlySwitch(base, now), true);
  assert.equal(offerYearlySwitch({ ...base, renewsAtMs: now + 7 * DAY }, now), true);
  assert.equal(offerYearlySwitch({ ...base, renewsAtMs: now + 8 * DAY }, now), false, 'too early');
  assert.equal(offerYearlySwitch({ ...base, renewsAtMs: now - DAY }, now), false, 'past renewal');
  assert.equal(offerYearlySwitch({ ...base, paidCharges: 1 }, now), false, 'first month');
  assert.equal(offerYearlySwitch({ ...base, recurrence: 'yearly' }, now), false);
  assert.equal(offerYearlySwitch({ ...base, cancelAtPeriodEnd: true }, now), false);
  assert.equal(offerYearlySwitch({ ...base, renewsAtMs: NaN }, now), false);
});

test('only a flagged same-tier yearly sale is a switch', () => {
  const ev = { recurrence: 'yearly', urlParams: { switch: 'yearly' } };
  assert.equal(isYearlySwitchSale(ev, true), true);
  assert.equal(isYearlySwitchSale(ev, false), false, 'another tier follows the tier rules');
  assert.equal(isYearlySwitchSale({ ...ev, urlParams: {} }, true), false, 'unflagged stays a duplicate');
  assert.equal(isYearlySwitchSale({ ...ev, recurrence: 'monthly' }, true), false);
});

test('switch url and saving', () => {
  assert.equal(withSwitch('https://x.gumroad.com/l/a?ref=1'), 'https://x.gumroad.com/l/a?ref=1&switch=yearly');
  assert.equal(withSwitch('https://x.gumroad.com/l/a'), 'https://x.gumroad.com/l/a?switch=yearly');
  assert.equal(withSwitch(null), null);
  assert.equal(yearlySavingUsd(5, 50), 10);
  assert.equal(yearlySavingUsd(2.99, 29.9), 5.98);
});
