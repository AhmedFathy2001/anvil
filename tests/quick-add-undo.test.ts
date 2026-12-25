// Undoing a Quick add: which tiles are the new ones (lib/quickAddUndo).
// Run: node --experimental-strip-types --test tests/quick-add-undo.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { quickAddUndoLine, squaresFilledSince, tilesAddedSince, undoableAdd } from '../src/lib/quickAddUndo.ts';

test('only tiles that were not on the board before are new, in board order', () => {
  const after = [
    { id: 1, position: 0 },
    { id: 2, position: 1 },
    { id: 9, position: 3 },
    { id: 8, position: 2 },
  ];
  assert.deepEqual(tilesAddedSince([1, 2], after), [8, 9]);
  assert.deepEqual(tilesAddedSince([1, 2, 8, 9], after), []);
});

test('combo parts are not board tiles and are never swept up', () => {
  const after = [
    { id: 1, position: 0 },
    { id: 5, position: 1 },
    { id: 6, position: 1, parentTileId: 5 },
  ];
  assert.deepEqual(tilesAddedSince([1], after), [5]);
});

const isBlank = (t: { label: string }) => /^Tile [0-9]+$/.test(t.label);

test('a filled square is one that was blank and is not any more, with the points it had', () => {
  const after = [
    { id: 3, position: 2, label: '50 Zulrah kills' },
    { id: 1, position: 0, label: 'Tile 1' },
    { id: 2, position: 1, label: 'Dark bow' },
    { id: 4, position: 3, label: 'Was here all along' },
  ];
  assert.deepEqual(squaresFilledSince([{ id: 1 }, { id: 2, points: 5 }, { id: 3 }], after, isBlank), [
    { id: 2, label: 'Dark bow', points: 5 },
    { id: 3, label: '50 Zulrah kills', points: 1 },
  ]);
});

test('the undo is offered only when the board changed exactly as the import says', () => {
  const filled = [{ id: 1, label: 'Dark bow', points: 1 }];
  assert.equal(undoableAdd({ created: 3, applied: 0 }, [4, 5, 6], []), true);
  assert.equal(undoableAdd({ created: 0, applied: 1 }, [], filled), true);
  assert.equal(undoableAdd({ created: 2, applied: 1 }, [4, 5], filled), true);
  // Someone else added or filled a tile at the same moment: do not guess which are ours.
  assert.equal(undoableAdd({ created: 3, applied: 0 }, [4, 5, 6, 7], []), false);
  assert.equal(undoableAdd({ created: 0, applied: 2 }, [], filled), false);
  assert.equal(undoableAdd({ created: 0, applied: 0 }, [], []), false);
});

test('the undo line counts new and filled tiles together', () => {
  assert.equal(quickAddUndoLine(1, 4), 'You just added 5 tiles.');
  assert.equal(quickAddUndoLine(0, 1), 'You just added 1 tile.');
});
