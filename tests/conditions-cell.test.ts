// The spreadsheet's `conditions` cell (lib/conditionsCell): raids in the raid box's words, runs
// (Doom delves, Colosseum / Inferno / Fight Caves waves) beside them, JSON for the rest, and a
// download that reads back to the same tile.
// Run: npx tsx --test tests/conditions-cell.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conditionsCell, readConditionsCell } from '../src/lib/conditionsCell.ts';
import { parseTileCsv, tileToCsvCells, TILE_CSV_COLUMNS } from '../src/lib/csvTiles.ts';
import type { TileConditions } from '../src/lib/tileConditions.ts';
import type { Tile } from '../src/lib/types.ts';

const read = (cell: string) => {
  const r = readConditionsCell(cell);
  assert.ok(r.ok, r.ok ? '' : r.error);
  return r;
};
const raids = (cell: string) => read(cell).conditions?.raids;

test('blank is no conditions', () => {
  assert.deepEqual(read('  '), { ok: true, conditions: null, clears: null });
});

test('a raid with two party bars: either counts', () => {
  assert.deepEqual(raids('tob trio under 15:30 or tob 5 man under 13:45'), [
    { raid: 'tob', modes: ['normal', 'hard'], under: 930, party: { op: 'eq', n: 3 } },
    { raid: 'tob', modes: ['normal', 'hard'], under: 825, party: { op: 'eq', n: 5 } },
  ]);
  assert.deepEqual(raids('cox cm trio under 20:30, cox cm 5 man under 19:00')?.map((p) => [p.modes, p.under, p.party?.n]), [
    [['cm'], 1230, 3],
    [['cm'], 1140, 5],
  ]);
});

test('runs: a depth, a time, both, in any order', () => {
  assert.deepEqual(raids('doom delve 8 under 7:00'), [{ raid: 'doom', modes: ['normal'], depth: 8, under: 420 }]);
  assert.deepEqual(raids('doom of mokhaiotl delve level 30'), [{ raid: 'doom', modes: ['normal'], depth: 30 }]);
  assert.deepEqual(raids('fortis colosseum under 18:00 wave 12'), [{ raid: 'colo', modes: ['normal'], depth: 12, under: 1080 }]);
  assert.deepEqual(raids('inferno sub 58:00'), [{ raid: 'inferno', modes: ['normal'], under: 3480 }]);
  assert.deepEqual(raids('fight caves wave 63')?.[0].raid, 'caves');
});

test('runs and raids in one cell; "or more" stays with its raid', () => {
  const r = raids('tob 4 or more, doom delve 8');
  assert.deepEqual(r?.map((p) => p.raid), ['tob', 'doom']);
  assert.deepEqual(r?.[0].party, { op: 'gte', n: 4 });
});

test('the clears ride along: "5 cox cm"', () => {
  assert.equal(read('5 cox cm').clears, 5);
});

test('mistakes are said, not guessed', () => {
  for (const bad of ['doom wave 3', 'doom delve 399', 'colosseum delve 4', 'inferno under soon', 'doom delve', 'tob 9 man', 'zulrah under 1:00', '{"v":2}']) {
    const r = readConditionsCell(bad);
    assert.equal(r.ok, false, bad);
  }
});

test('JSON reads as the stored shape', () => {
  const c: TileConditions = { v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 16, under: 1200 }], noDeaths: true };
  assert.deepEqual(read(JSON.stringify(c)).conditions, read('doom delve 16 under 20:00, deathless').conditions);
});

test('written as words when they read back the same, JSON otherwise; always reads back', () => {
  const cases: [TileConditions, RegExp | null][] = [
    [{ v: 1, raids: [{ raid: 'tob', modes: ['normal', 'hard'], under: 930, party: { op: 'eq', n: 3 } }] }, /^tob trio under 15:30$/],
    [{ v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 8, under: 420 }] }, /^doom delve 8 under 7:00$/],
    [{ v: 1, raids: [{ raid: 'cox', modes: ['cm'] }, { raid: 'colo', modes: ['normal'], depth: 12 }], noDeaths: true }, null],
    // A run before a raid can't be said in that order: JSON keeps it.
    [{ v: 1, raids: [{ raid: 'inferno', modes: ['normal'] }, { raid: 'toa', toa: { min: 300, entry: false } }] }, /^\{/],
    [{ v: 1, startCount: { op: 'lt', n: 50 } }, null],
    [{ v: 1, toaLevel: { min: 300, entry: false } }, /^\{/],
  ];
  for (const [c, shape] of cases) {
    const cell = conditionsCell(c);
    if (shape) assert.match(cell, shape);
    const back = read(cell).conditions;
    assert.equal(conditionsCell(back), cell, cell);
  }
  assert.equal(conditionsCell(null), '');
});

const header = TILE_CSV_COLUMNS.join(',');
const csvRow = (cells: Partial<Record<(typeof TILE_CSV_COLUMNS)[number], string>>) =>
  TILE_CSV_COLUMNS.map((c) => {
    const v = cells[c] ?? '';
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(',');

test('a sheet row with raids and no type is a raid tile needing one clear', () => {
  const { rows, error } = parseTileCsv([header, csvRow({ label: 'Fast ToB', conditions: 'tob trio under 15:30 or tob 5 man under 13:45' })].join('\n'));
  assert.equal(error, undefined);
  assert.equal(rows[0].tileType, 'raid');
  assert.equal(rows[0].requiredAmount, 1);
  assert.equal(rows[0].conditions?.raids?.length, 2);
});

test('a bad cell fails the upload with its row', () => {
  const { rows, error } = parseTileCsv([header, csvRow({ label: 'ok' }), csvRow({ label: 'x', conditions: 'doom wave 3' })].join('\n'));
  assert.equal(rows.length, 0);
  assert.match(error ?? '', /^Row 2 conditions: /);
});

test('a sheet without the column leaves conditions alone; with it, blank clears', () => {
  const old = parseTileCsv('label,type\nA,standard').rows[0];
  assert.equal('conditions' in old, false);
  assert.equal(parseTileCsv([header, csvRow({ label: 'A' })].join('\n')).rows[0].conditions, null);
});

test('a download uploads back to the same raid tile', () => {
  const conditions: TileConditions = { v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 8, under: 420 }] };
  const tile = { id: 1, eventId: 1, position: 0, label: '<7 Delve 1-8', points: 1, tileType: 'raid', requiredAmount: 1, conditions: JSON.stringify(conditions) } as unknown as Tile;
  const cells = tileToCsvCells(tile);
  assert.equal(cells[TILE_CSV_COLUMNS.indexOf('conditions')], 'doom delve 8 under 7:00');
  const row = parseTileCsv([header, cells.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')].join('\n')).rows[0];
  assert.equal(row.tileType, 'raid');
  assert.equal(row.requiredAmount, 1);
  assert.deepEqual(row.conditions, conditions);
});
