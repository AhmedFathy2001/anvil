// Group view's rules (lib/liveGroupRules): who sees whom, the delay held, suggestions only from the same place
// and clan, the feed's cursors, titles.
//
// Run: npx tsx --test tests/live-group-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cleanGroupTitle, coStreamSuggestions, groupLine, groupMayWatch, groupView, readGroupCursors, writeGroupCursors, type GroupMemberIn, type SuggestIn } from '../src/lib/liveGroupRules.ts';

const member = (userId: number, stream: Partial<NonNullable<GroupMemberIn['stream']>> | null, ownerHidden = false): GroupMemberIn => ({
  userId,
  name: `P${userId}`,
  side: 0,
  ownerHidden,
  video: null,
  stream: stream ? { key: `k${userId}`.padEnd(22, 'x'), delayMs: 0, visibility: 'public', clanId: null, ownerUserId: userId, ownerHidden, ...stream } : null,
});

test('a link-only stream shows in a group only to its streamer; clan only to insiders; public to all', () => {
  const s = { visibility: 'link' as const, clanId: null, ownerUserId: 5, ownerHidden: false };
  assert.equal(groupMayWatch(s, { userId: null, insider: false }), false);
  assert.equal(groupMayWatch(s, { userId: 6, insider: true }), false);
  assert.equal(groupMayWatch(s, { userId: 5, insider: false }), true);
  assert.equal(groupMayWatch({ ...s, visibility: 'clan', clanId: 3 }, { userId: 6, insider: true }), true);
  assert.equal(groupMayWatch({ ...s, visibility: 'clan', clanId: 3 }, { userId: 6, insider: false }), false);
  assert.equal(groupMayWatch({ ...s, visibility: 'public', ownerHidden: true }, { userId: 6, insider: false }), false);
});

test('groupView: left-out members are kept apart for stripping; the delay held is the longest of all', () => {
  const v = groupView(
    [member(1, { delayMs: 30_000 }), member(2, { visibility: 'clan', clanId: 9, delayMs: 120_000 }), member(3, null), member(4, null, true), member(5, { visibility: 'link' })],
    { userId: null, insider: () => false },
  );
  assert.deepEqual(v.shown.map((m) => m.userId), [1, 3]);
  assert.deepEqual(v.hidden.map((m) => m.userId), [2, 4, 5]);
  assert.equal(v.holdMs, 120_000);
  assert.equal(v.shown[1].streamKey, null, 'not streaming: seen by the others');
  const ins = groupView([member(2, { visibility: 'clan', clanId: 9 })], { userId: null, insider: (c) => c === 9 });
  assert.equal(ins.shown.length, 1);
  assert.equal(groupLine(v.shown, v.holdMs, 'raid'), '2 in the raid, 1 streaming, held to the slowest stream, 120 s');
});

test('co-stream suggestions: same clan and region only, never link-only or banned, never already grouped', () => {
  const me: SuggestIn = { userId: 1, name: 'Me', key: 'a', clanId: 7, region: 12611, visibility: 'public', ownerHidden: false };
  const o = (userId: number, x: Partial<SuggestIn>): SuggestIn => ({ ...me, userId, name: `O${userId}`, key: `k${userId}`, ...x });
  const got = coStreamSuggestions(me, [o(2, {}), o(3, { region: 1 }), o(4, { clanId: 8 }), o(5, { visibility: 'link' }), o(6, { ownerHidden: true }), o(7, {}), o(1, {})], new Set([7]));
  assert.deepEqual(got.map((x) => x.userId), [2]);
  assert.deepEqual(coStreamSuggestions({ ...me, region: null }, [o(2, {})], new Set()), []);
  assert.deepEqual(coStreamSuggestions({ ...me, clanId: null }, [o(2, {})], new Set()), []);
});

test('feed cursors round-trip, junk dropped', () => {
  const k = 'A'.repeat(22);
  const c = new Map([[k, { seq: 4, after: 1765500000000 }]]);
  assert.deepEqual(readGroupCursors(writeGroupCursors(c)), c);
  assert.equal(readGroupCursors('bad~x.1.2~' + 'B'.repeat(22) + '.-1.5').size, 0);
  assert.equal(readGroupCursors(null).size, 0);
});

test('titles: one line, trimmed, capped', () => {
  assert.equal(cleanGroupTitle('  Iron\n Forge  '), 'Iron Forge');
  assert.equal(cleanGroupTitle('   '), null);
  assert.equal(cleanGroupTitle(5), null);
  assert.equal(cleanGroupTitle('x'.repeat(100))!.length, 60);
});
