import { test } from 'node:test';
import assert from 'node:assert/strict';

import { filterHits, pbSeconds, wordsFor, type CompareHit } from '../src/lib/compareSearch';

const hit = (kind: CompareHit['kind'], name: string, extra = ''): CompareHit => ({
  kind, key: `${kind}:${name}`, name, sub: null, icon: null, a: '1', b: '2', barA: 0, barB: 0, leader: 'b', words: wordsFor(name, extra),
});

test('"cox" finds the raid page, its time and its kills, pages first', () => {
  const hits = [hit('boss', 'Chambers of Xeric'), hit('pb', 'Chambers of Xeric'), hit('page', 'Chambers of Xeric'), hit('page', 'Theatre of Blood')];
  assert.deepEqual(filterHits(hits, 'cox').map((h) => h.kind), ['page', 'pb', 'boss']);
  assert.deepEqual(filterHits(hits, 'tbow'), []);
  assert.deepEqual(filterHits(hits, ''), []);
});

test('every typed word must match; kind narrows', () => {
  const hits = [hit('item', 'Twisted bow', 'Chambers of Xeric'), hit('item', 'Twisted buckler', 'Chambers of Xeric')];
  assert.deepEqual(filterHits(hits, 'tbow').map((h) => h.name), ['Twisted bow']);
  assert.deepEqual(filterHits(hits, 'twisted cox', 'item').map((h) => h.name), ['Twisted bow', 'Twisted buckler']);
  assert.deepEqual(filterHits(hits, 'twisted', 'pb'), []);
});

test('times read to seconds', () => {
  assert.equal(pbSeconds('21:58'), 1318);
  assert.equal(pbSeconds('1:02:03.40'), 3723.4);
  assert.equal(pbSeconds('58.20'), 58.2);
  assert.equal(pbSeconds('—'), null);
});
