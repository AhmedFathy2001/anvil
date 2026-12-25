// Which addresses "Hide the tiles from other staff" covers (lib/tileWorkPath).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tileWorkEventId } from '../src/lib/tileWorkPath.ts';

test('tile work is recognised with or without a clan and admin prefix', () => {
  for (const p of ['/api/events/7/tiles', '/api/events/7/tiles/12/lock', '/c/iron/api/admin/events/7/generator', '/api/admin/events/7/clone', '/api/events/7/balance/draft']) assert.equal(tileWorkEventId(p), 7, p);
});

test('escapes are read the way the router reads them', () => {
  for (const p of ['/api/events/%37/tiles', '/api/events/7/%74iles', '/api/events/007/tiles']) assert.equal(tileWorkEventId(p), 7, p);
});

test('an id that is not a plain number is never guessed at', () => {
  for (const id of ['7abc', '%207', '+7', '7%2Fx', '7.9', '0x7', '0b111', '70e-1', 'abc', '-7', '99999999999', '%E0%A4%A']) assert.equal(tileWorkEventId(`/api/events/${id}/tiles`), 'unclear', id);
});

test('everything else is not tile work', () => {
  for (const p of ['/api/events/7', '/api/events/7/teams', '/api/events/7/balance', '/api/events/7/tilesets']) assert.equal(tileWorkEventId(p), null, p);
});
