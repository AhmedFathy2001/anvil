// A clan admin marking a team's progress by hand from a tile's window, the pure rules
// (lib/boardMarkRules). The route and the database are tests/board-marks-db.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { boardMarkLine, itemMarkAmount, itemMarkNote, MARK_REASON_MAX, markableItems, parseBoardMark } from '../src/lib/boardMarkRules.ts';

test('a mark names its team, and an item mark its item; anything else is refused', () => {
  assert.deepEqual(parseBoardMark({ action: 'item', teamId: 3, itemId: 4812, reason: '  from a  coffin ' }), {
    ok: true,
    value: { action: 'item', teamId: 3, itemId: 4812, reason: 'from a coffin' },
  });
  assert.deepEqual(parseBoardMark({ action: 'done', teamId: 3 }), { ok: true, value: { action: 'done', teamId: 3, reason: null } });
  assert.deepEqual(parseBoardMark({ action: 'not-done', teamId: 3, reason: '' }), { ok: true, value: { action: 'not-done', teamId: 3, reason: null } });
  assert.equal(parseBoardMark({ action: 'item', teamId: 3 }).ok, false, 'item mark without an item');
  assert.equal(parseBoardMark({ action: 'done' }).ok, false, 'no team');
  assert.equal(parseBoardMark({ action: 'done', teamId: -1 }).ok, false);
  assert.equal(parseBoardMark({ action: 'done', teamId: 1.5 }).ok, false);
  assert.equal(parseBoardMark({ action: 'wipe', teamId: 3 }).ok, false);
  assert.equal(parseBoardMark(null).ok, false);
  const long = parseBoardMark({ action: 'done', teamId: 1, reason: 'x'.repeat(1000) });
  assert.ok(long.ok && long.value.reason!.length === MARK_REASON_MAX);
});

test('the item list reads as the per-item count reads it; a bad list is empty', () => {
  const list = JSON.stringify([
    { itemId: 4812, name: 'Fayrg bones', requiredAmount: 1 },
    { itemId: 4830, name: 'Ourg bones' },
    { itemId: 0, name: 'nothing' },
    { name: 'no id' },
    { itemId: 99, requiredAmount: 3 },
  ]);
  assert.deepEqual(markableItems(list), [
    { itemId: 4812, name: 'Fayrg bones', requiredAmount: 1 },
    { itemId: 4830, name: 'Ourg bones', requiredAmount: 1 },
    { itemId: 99, name: 'Item 99', requiredAmount: 3 },
  ]);
  assert.deepEqual(markableItems(null), []);
  assert.deepEqual(markableItems('not json'), []);
  assert.deepEqual(markableItems('{"itemId":1}'), []);
});

test('"Mark got" files what the piece still needs, and nothing once it is in', () => {
  assert.equal(itemMarkAmount({ requiredAmount: 1 }, 0), 1);
  assert.equal(itemMarkAmount({ requiredAmount: 3 }, 1), 2);
  assert.equal(itemMarkAmount({ requiredAmount: 3 }, 3), 0);
  assert.equal(itemMarkAmount({ requiredAmount: 1 }, 5), 0);
  assert.equal(itemMarkAmount({ requiredAmount: 0 }, 0), 1, 'a piece always needs at least one');
});

test('the note and the audit line say what, who and why, with no middle dots', () => {
  assert.equal(itemMarkNote('Fayrg bones', 'Ahmed', null), '[Staff] Marked got: Fayrg bones, by Ahmed');
  assert.equal(itemMarkNote('Fayrg bones', 'Ahmed', 'Jiggig coffin'), '[Staff] Marked got: Fayrg bones, by Ahmed. Reason: Jiggig coffin');
  const names = { team: 'Reds', tile: 'Rag and Bone Man IV' };
  assert.equal(boardMarkLine({ kind: 'item', itemName: 'Fayrg bones', amount: 1 }, names, 'Jiggig coffin'), 'marked Fayrg bones got for Reds on Rag and Bone Man IV. Reason: Jiggig coffin');
  assert.equal(boardMarkLine({ kind: 'item', itemName: 'Bones', amount: 2 }, names, null), 'marked Bones got (2) for Reds on Rag and Bone Man IV');
  assert.equal(boardMarkLine({ kind: 'done' }, names, null), 'marked Rag and Bone Man IV done for Reds');
  assert.equal(boardMarkLine({ kind: 'not-done' }, names, 'oops'), 'marked Rag and Bone Man IV not done for Reds. Reason: oops');
  for (const s of [itemMarkNote('a', 'b', 'c'), boardMarkLine({ kind: 'done' }, names, 'r')]) assert.ok(!s.includes(' · '));
});
