import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isInstanceId, parsePick } from '../src/lib/discordActivityCallRules.ts';

test('a call can be pointed at a stream, a clip or a replay, and nothing else', () => {
  assert.deepEqual(parsePick('live', 'abcDEF_12-3'), { kind: 'live', ref: 'abcDEF_12-3' });
  assert.deepEqual(parsePick('clip', '42'), { kind: 'clip', ref: '42' });
  assert.deepEqual(parsePick('replay', '42'), { kind: 'replay', ref: '42' });
  assert.equal(parsePick('event', '5'), null);
  assert.equal(parsePick('live', ''), null);
  // The pick is spelled into a stored key with ':' between parts: no ':' or '%' may get in.
  assert.equal(parsePick('live', 'a:b'), null);
  assert.equal(parsePick('clip', '4%'), null);
  assert.equal(parsePick('clip', 42), null);
  assert.equal(parsePick('live', 'x'.repeat(65)), null);
});

test('instance ids are short and plain', () => {
  assert.equal(isInstanceId('i-1234567890_abc'), true);
  assert.equal(isInstanceId('a:b'), false);
  assert.equal(isInstanceId('a%'), false);
  assert.equal(isInstanceId(''), false);
  assert.equal(isInstanceId(null), false);
  assert.equal(isInstanceId('x'.repeat(81)), false);
});
