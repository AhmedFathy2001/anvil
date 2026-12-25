// One odd trade must not price an item (lib/itemPrices). The case: a burnt bone (382 gp) bought once for
// 980,000, so the client said 490,191 each and a 735k loot key posted as a 4.1m drop.
//
// Run: npx tsx --test tests/steady-prices.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { dayAverage, steadyPrice, steadyValue } from '../src/lib/itemPrices.ts';

test('the burnt bones: the day average replaces the odd price, for one and for a stack', () => {
  const day = dayAverage({ avgHighPrice: 11_300, highPriceVolume: 90, avgLowPrice: 640, lowPriceVolume: 3700 });
  assert.equal(day, 893);
  assert.equal(steadyPrice(490_191, day), 893);
  assert.equal(steadyValue(3_431_337, 7, day), 893 * 7);
});

test('an ordinary price, and one no more than three times the day, are left exactly as sent', () => {
  assert.equal(steadyValue(1_234_567, 3, 400_000), 1_234_567);
  assert.equal(steadyPrice(2_900, 1_000), 2_900);
  assert.equal(steadyPrice(50, 1_000), 50, 'never raised');
});

test('an item that hardly trades has no average to judge by, so its price stands', () => {
  assert.equal(dayAverage({ avgHighPrice: 900_000_000, highPriceVolume: 2, avgLowPrice: null, lowPriceVolume: 0 }), null);
  assert.equal(steadyPrice(900_000_000, null), 900_000_000);
  assert.equal(steadyPrice(900_000_000, undefined), 900_000_000);
});

test('one side of the trade missing: the other side alone', () => {
  assert.equal(dayAverage({ avgHighPrice: null, highPriceVolume: 0, avgLowPrice: 382, lowPriceVolume: 200 }), 382);
});
