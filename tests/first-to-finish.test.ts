// First to finish (lib/firstToFinish, tiles.first_only 0321): only the first team to finish a tile
// scores it; the completion gate refuses every later team with a note. Pure: no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FIRST_TO_FINISH_TAKEN, firstToFinishRefusal } from '../src/lib/firstToFinish';

test('the first completion claims the tile; later teams are refused with a note', () => {
  const tile = { firstOnly: 1, mission: 0 };
  assert.equal(firstToFinishRefusal(tile, [], 7), null, 'nobody has it: team 7 may take it');
  assert.equal(firstToFinishRefusal(tile, [7], 7), null, 'its own completion again (a recount) is fine');
  assert.equal(firstToFinishRefusal(tile, [7], 9), FIRST_TO_FINISH_TAKEN);
  assert.match(FIRST_TO_FINISH_TAKEN, /only the first team/);
});

test('a normal tile lets every team finish it; a mission keeps its own lockout', () => {
  assert.equal(firstToFinishRefusal({ firstOnly: 0 }, [7], 9), null);
  assert.equal(firstToFinishRefusal({}, [7], 9), null);
  assert.equal(firstToFinishRefusal({ firstOnly: true, mission: 1 }, [7], 9), null);
});
