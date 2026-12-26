// What the generator reads off a clan's last four weeks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { habitsOf } from '../src/lib/boardGen/habits';

test('the middle player speaks for the clan', () => {
  assert.equal(habitsOf([3, 3, 0, 0, 3]), null, 'three players say nothing about a clan');
  assert.deepEqual(habitsOf([0.1, 0.1, 0.1, 0.2, 9]), { pace: 'casual', much: 'light', players: 5 });
  assert.deepEqual(habitsOf([0.5, 0.6, 0.6, 0.7, 6]), { pace: 'regular', much: 'steady', players: 5 });
  assert.deepEqual(habitsOf([2, 2.5, 2.5, 3, 0.1]), { pace: 'sweaty', much: 'massive', players: 5 });
});
