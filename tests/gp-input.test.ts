// Prize amounts as people type them, and never a silent zero for something that is not an amount.
//
// Run: npm run test:gpinput

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseGpInput } from '../src/lib/adminEventsFormat.ts';

test('gp reads the way it is typed', () => {
  assert.equal(parseGpInput('20m'), 20_000_000);
  assert.equal(parseGpInput('1.5B'), 1_500_000_000);
  assert.equal(parseGpInput('20,000,000'), 20_000_000);
  assert.equal(parseGpInput('2 500 000'), 2_500_000);
});

test('nonsense is null, not 0', () => {
  for (const bad of ['', 'a lot', '20mm', '-5', '20m each']) assert.equal(parseGpInput(bad), null, bad);
});
