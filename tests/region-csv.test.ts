import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TILE_CSV_COLUMNS, parseTileGrid } from '../src/lib/csvTiles';

const grid = (region: string) => [[...TILE_CSV_COLUMNS], TILE_CSV_COLUMNS.map((c) => (c === 'label' ? 'Kill Vardorvis' : c === 'region' ? region : ''))];

test('region column reads names and keys, blank means auto', () => {
  assert.equal(parseTileGrid(grid('Kourend')).rows[0].region, 'kourend');
  assert.equal(parseTileGrid(grid('kourend')).rows[0].region, 'kourend');
  assert.equal(parseTileGrid(grid('Anywhere')).rows[0].region, 'anywhere');
  assert.equal(parseTileGrid(grid('')).rows[0].region, null);
  assert.equal(parseTileGrid(grid('Narnia')).rows[0].region, null);
});

test('a sheet without the region column leaves it alone', () => {
  const rows = parseTileGrid([['label'], ['Kill Vardorvis']]).rows;
  assert.equal(rows[0].region, undefined);
});
