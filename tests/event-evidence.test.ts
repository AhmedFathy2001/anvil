import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_EVENT_SCORE, eventScore, foldEvidence, scorerAverages } from '../src/lib/eventEvidence';

test('the same night is worth the same on a tile board and on an inflated points board', () => {
  const avg = scorerAverages([
    { eventId: 1, points: 1 }, { eventId: 1, points: 2 }, { eventId: 1, points: 3 },
    { eventId: 2, points: 1000 }, { eventId: 2, points: 2000 }, { eventId: 2, points: 3000 },
  ]);
  assert.equal(eventScore(3, avg.get(1)), 1.5);
  assert.equal(eventScore(3000, avg.get(2)), 1.5);
});

test('a big-points event does not drown out a small one', () => {
  const avg = new Map([[1, 2], [2, 2000]]);
  // Great on the tile board and poor on the points board, against the reverse: equals.
  const a = foldEvidence([{ eventId: 1, points: 4, weight: 1 }, { eventId: 2, points: 1000, weight: 1 }], avg);
  const b = foldEvidence([{ eventId: 1, points: 1, weight: 1 }, { eventId: 2, points: 4000, weight: 1 }], avg);
  assert.equal(a.evidence, b.evidence);
});

test('people who never scored do not lower the average, and still score zero themselves', () => {
  const avg = scorerAverages([{ eventId: 1, points: 10 }, { eventId: 1, points: 0 }, { eventId: 1, points: 0 }]);
  assert.equal(avg.get(1), 10);
  assert.deepEqual(foldEvidence([{ eventId: 1, points: 0, weight: 1 }], avg), { evidence: 0, events: 1 });
});

test('an event where nobody scored says nothing about anyone', () => {
  const avg = scorerAverages([{ eventId: 1, points: 0 }, { eventId: 2, points: 5 }]);
  assert.equal(avg.has(1), false);
  const rows = [{ eventId: 1, points: 0, weight: 1 }, { eventId: 2, points: 5, weight: 1 }];
  assert.deepEqual(foldEvidence(rows, avg), { evidence: 1, events: 1 });
});

test('one huge night is capped, and older events weigh less', () => {
  assert.equal(eventScore(1000, 1), MAX_EVENT_SCORE);
  const avg = new Map([[1, 10], [2, 10]]);
  assert.equal(foldEvidence([{ eventId: 1, points: 30, weight: 1 }, { eventId: 2, points: 0, weight: 0.5 }], avg).evidence, 2);
});
