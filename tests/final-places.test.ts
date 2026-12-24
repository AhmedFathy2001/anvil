// Run: npx tsx --test tests/final-places.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finalPlaces } from '../src/lib/finalPlaces.ts';

const places = (scores: number[], modeDecides = false) => finalPlaces(scores.map((score) => ({ score })), { modeDecides }).map((p) => p.place);

test('distinct scores place in order', () => assert.deepEqual(places([9, 5, 2]), [1, 2, 3]));
test('equal scores share a place', () => assert.deepEqual(places([9, 9, 2, 2, 1]), [1, 1, 3, 3, 5]));
test('nobody scored, so nobody won', () => assert.deepEqual(places([0, 0, 0]), []));
test('a mode that decides places keeps its order at 0 points', () => assert.deepEqual(places([0, 0, 0], true), [1, 2, 3]));
test('nobody at all', () => assert.deepEqual(places([]), []));
