// Which addresses "Hide the tiles from other staff" covers (lib/tileWorkPath).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tileWorkEventId } from '../src/lib/tileWorkPath.ts';

test('tile work is recognised with or without a clan and admin prefix', () => {
  for (const p of ['/api/events/7/tiles', '/api/events/7/tiles/12/lock', '/c/iron/api/admin/events/7/generator', '/api/admin/events/7/clone', '/api/events/7/balance/draft']) assert.equal(tileWorkEventId(p), 7, p);
});

test('an id spelled oddly is still the event the route would open', () => {
  for (const p of ['/api/events/7abc/tiles', '/api/events/%207/tiles', '/api/events/+7/tiles', '/api/events/7%2Fx/tiles', '/api/events/007/tiles', '/api/events/%37/tiles', '/api/events/7.9/tiles', '/api/events/7/%74iles']) assert.equal(tileWorkEventId(p), 7, p);
});

test('everything else is not tile work', () => {
  for (const p of ['/api/events/7', '/api/events/7/teams', '/api/events/7/balance', '/api/events/abc/tiles', '/api/events/7/tilesets', '/api/events/%E0%A4%A/tiles']) assert.equal(tileWorkEventId(p), null, p);
});
