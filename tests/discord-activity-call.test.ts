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

test('a call remembers what it watches, its host and who may switch it', async () => {
  const { encodeCallState, decodeCallState, maySwitch } = await import('../src/lib/discordActivityCallRules.ts');
  const s = { pick: { kind: 'replay' as const, ref: '42' }, host: '452192923199733781', anyone: false };
  assert.deepEqual(decodeCallState(encodeCallState(s)), s);
  const empty = { pick: null, host: null, anyone: false };
  assert.deepEqual(decodeCallState(encodeCallState(empty)), empty);
  // Junk in a stored key reads as nothing, not as a pick or a host.
  assert.deepEqual(decodeCallState('event:5:nobody:1'), { pick: null, host: null, anyone: true });

  // No host yet: the first to pick hosts. Then only the host, unless they let anyone switch.
  assert.equal(maySwitch(empty, '111111'), true);
  assert.equal(maySwitch(s, '452192923199733781'), true);
  assert.equal(maySwitch(s, '111111'), false);
  assert.equal(maySwitch({ ...s, anyone: true }, '111111'), true);
});
