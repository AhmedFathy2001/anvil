import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrowStep, ownsArrowKeys, pickTileOrder, positionOrder, tileNeighbours } from '../src/lib/tileNav';

test('tileNeighbours: the tiles either side, stopping at the ends', () => {
  assert.deepEqual(tileNeighbours([5, 3, 9], 3), { prev: 5, next: 9 });
  assert.deepEqual(tileNeighbours([5, 3, 9], 5), { prev: null, next: 3 });
  assert.deepEqual(tileNeighbours([5, 3, 9], 9), { prev: 3, next: null });
  assert.deepEqual(tileNeighbours([5], 5), { prev: null, next: null });
});

test('tileNeighbours: nothing when no tile is open or the tile is not on the board', () => {
  assert.deepEqual(tileNeighbours([1, 2], null), { prev: null, next: null });
  assert.deepEqual(tileNeighbours([1, 2], 7), { prev: null, next: null });
  assert.deepEqual(tileNeighbours([], 1), { prev: null, next: null });
});

test('tileNeighbours: a repeat of the open tile is skipped', () => {
  assert.deepEqual(tileNeighbours([1, 2, 2, 3], 2), { prev: 1, next: 3 });
});

test('pickTileOrder: the board the tile came from, then any board holding it, then the fallback', () => {
  const boards = new Map<string, number[]>([
    ['grid', [1, 2, 3]],
    ['missions', [10, 11]],
    ['mode', [3, 2]],
  ]);
  assert.deepEqual(pickTileOrder(boards, 'mode', 2), [3, 2]);
  // The last-clicked board does not hold this tile: the first board that does.
  assert.deepEqual(pickTileOrder(boards, 'missions', 2), [1, 2, 3]);
  assert.deepEqual(pickTileOrder(boards, null, 11), [10, 11]);
  assert.deepEqual(pickTileOrder(boards, null, 42, [41, 42, 43]), [41, 42, 43]);
  assert.deepEqual(pickTileOrder(boards, null, 42, [1]), []);
  assert.deepEqual(pickTileOrder(boards, 'grid', null, [1]), []);
});

test('positionOrder: position order without a race\'s hidden tiles', () => {
  const tiles = [
    { id: 7, position: 2 },
    { id: 4, position: 0 },
    { id: 9, position: 1, raceHidden: true },
    { id: 5, position: 3 },
  ];
  assert.deepEqual(positionOrder(tiles), [4, 7, 5]);
});

const key = (k: string, mods: Partial<{ altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; defaultPrevented: boolean }> = {}) => ({
  key: k,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...mods,
});

test('arrowStep: Left is back, Right is on, anything else or a modifier is nothing', () => {
  assert.equal(arrowStep(key('ArrowLeft')), -1);
  assert.equal(arrowStep(key('ArrowRight')), 1);
  assert.equal(arrowStep(key('ArrowUp')), 0);
  assert.equal(arrowStep(key('Enter')), 0);
  assert.equal(arrowStep(key('ArrowRight', { altKey: true })), 0);
  assert.equal(arrowStep(key('ArrowRight', { ctrlKey: true })), 0);
  assert.equal(arrowStep(key('ArrowLeft', { metaKey: true })), 0);
  assert.equal(arrowStep(key('ArrowLeft', { shiftKey: true })), 0);
  assert.equal(arrowStep(key('ArrowLeft', { defaultPrevented: true })), 0);
});

test('ownsArrowKeys: fields, editable text and arrow-driven widgets keep their keys', () => {
  const el = (tagName: string, extra: { isContentEditable?: boolean; inside?: string[] } = {}) => ({
    tagName,
    isContentEditable: extra.isContentEditable ?? false,
    // A stand-in for Element.closest: matches when any selector in the list is one this element sits in.
    closest: (selector: string) => (extra.inside ?? []).some((s) => selector.split(',').includes(s)) ? {} : null,
  });
  assert.equal(ownsArrowKeys(el('INPUT')), true);
  assert.equal(ownsArrowKeys(el('textarea')), true);
  assert.equal(ownsArrowKeys(el('SELECT')), true);
  assert.equal(ownsArrowKeys(el('DIV', { isContentEditable: true })), true);
  assert.equal(ownsArrowKeys(el('BUTTON', { inside: ['[role="combobox"]'] })), true);
  assert.equal(ownsArrowKeys(el('LI', { inside: ['[role="option"]'] })), true);
  assert.equal(ownsArrowKeys(el('BUTTON', { inside: ['[role="tab"]'] })), true);
  assert.equal(ownsArrowKeys(el('BUTTON', { inside: ['[aria-haspopup][aria-expanded="true"]'] })), true);
  assert.equal(ownsArrowKeys(el('BUTTON')), false);
  assert.equal(ownsArrowKeys(el('DIV')), false);
  assert.equal(ownsArrowKeys(null), false);
  assert.equal(ownsArrowKeys(undefined), false);
});
