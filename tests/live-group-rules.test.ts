// Group view's rules (lib/liveGroupRules): who sees whom, the delay held, suggestions only from the same place
// and clan, the feed's cursors, titles.
//
// Run: npx tsx --test tests/live-group-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { batchSignals, cleanGroupTitle, mayRegisterSignal, signalMatchAllowed, MAX_SIGNALS_PER_HOUR, MAX_SIGNALS_PER_STREAM, coStreamSuggestions, groupLine, groupMayWatch, groupView, readGroupCursors, signalMatch, writeGroupCursors, SIGNAL_SLACK_MS, type GroupMemberIn, type StreamSignal, type SuggestIn } from '../src/lib/liveGroupRules.ts';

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

test('signals: a shared party or instance hash at overlapping times matches; party beats instance; nothing else does', () => {
  const P = 'aaaaaaaaaaaaaaaa';
  const I = 'bbbbbbbbbbbbbbbb';
  const sig = (kind: StreamSignal['kind'], hash: string, firstMs: number, lastMs: number): StreamSignal => ({ kind, hash, firstMs, lastMs });
  assert.equal(signalMatch([sig('party', P, 0, 1000)], [sig('party', P, 500, 2000)]), 'party');
  assert.equal(signalMatch([sig('inst', I, 0, 1000)], [sig('inst', I, 900, 2000)]), 'instance');
  assert.equal(signalMatch([sig('inst', I, 0, 1000), sig('party', P, 0, 1000)], [sig('inst', I, 0, 1000), sig('party', P, 0, 1000)]), 'party');
  // Apart in time (one left the instance well before the other came): no match. Within the slack: a match.
  assert.equal(signalMatch([sig('inst', I, 0, 1000)], [sig('inst', I, 1000 + SIGNAL_SLACK_MS + 1, 9e6)]), null);
  assert.equal(signalMatch([sig('inst', I, 0, 1000)], [sig('inst', I, 1000 + SIGNAL_SLACK_MS, 9e6)]), 'instance');
  // Different hashes, or a party hash against an instance hash, or junk: nothing.
  assert.equal(signalMatch([sig('party', P, 0, 1000)], [sig('inst', P, 0, 1000)]), null);
  assert.equal(signalMatch([sig('party', P, 0, 1000)], [sig('party', 'cccccccccccccccc', 0, 1000)]), null);
  assert.equal(signalMatch([sig('party', 'not-a-hash', 0, 1000)], [sig('party', 'not-a-hash', 0, 1000)]), null);
});

test('a batch’s signals: the last grp its ticks carried, only well-formed hashes', () => {
  const P = '0123456789abcdef';
  assert.deepEqual(batchSignals([[1, 0, [], [], [], { grp: ['', P] }], [2, 0, [], [], [], null], [3, 0, [], [], [], { grp: [P, ''] }]]), { party: P, inst: null });
  assert.equal(batchSignals([[1, 0, [], [], [], { eq: [] }]]), null, 'a batch with no grp (older tapes) says nothing');
  assert.deepEqual(batchSignals([[1, 0, [], [], [], { grp: ['x', 5, 'extra'] }]]), { party: null, inst: null });
  assert.equal(batchSignals('junk'), null);
});

test('co-stream suggestions: a party match from any clan comes first, marked; an instance match only in-clan; only public streams; never banned or grouped', () => {
  const me: SuggestIn = { userId: 1, name: 'Me', key: 'a', clanId: 7, region: 12611, visibility: 'public', ownerHidden: false };
  const o = (userId: number, x: Partial<SuggestIn>): SuggestIn => ({ ...me, userId, name: `O${userId}`, key: `k${userId}`, ...x });
  const matches = new Map([
    [3, 'party' as const],
    [4, 'instance' as const],
    [5, 'party' as const],
    [6, 'party' as const],
    [8, 'party' as const],
  ]);
  matches.set(9, 'instance');
  matches.set(10, 'party');
  const got = coStreamSuggestions(
    me,
    [o(2, {}), o(3, { clanId: 99, region: 1 }), o(4, { clanId: null }), o(5, { visibility: 'link' }), o(6, { ownerHidden: true }), o(8, {}), o(9, {}), o(10, { visibility: 'clan', clanId: 7, region: 1 })],
    new Set([8]),
    5,
    matches,
  );
  // 4: an instance hash from outside the clan (guessable) surfaces nothing; 10: a clan-only stream never by a match.
  assert.deepEqual(
    got.map((x) => [x.userId, x.match]),
    [
      [3, 'party'],
      [9, 'instance'],
      [2, null],
    ],
  );
  // No clan or region of my own: matches still come.
  assert.deepEqual(
    coStreamSuggestions({ ...me, clanId: null, region: null }, [o(3, {})], new Set(), 5, matches).map((x) => x.userId),
    [3],
  );
});

test('a signal match is a client claim: public streams only, instance in-clan only, party may cross clans; hashes capped', () => {
  const me = { clanId: 7 };
  const pub = { clanId: 8, visibility: 'public' as const, ownerHidden: false };
  assert.equal(signalMatchAllowed(me, pub, 'party'), true);
  assert.equal(signalMatchAllowed(me, pub, 'instance'), false);
  assert.equal(signalMatchAllowed(me, { ...pub, clanId: 7 }, 'instance'), true);
  assert.equal(signalMatchAllowed({ clanId: null }, { ...pub, clanId: null }, 'instance'), false, 'no clan: no instance match');
  for (const visibility of ['clan', 'link'] as const) {
    assert.equal(signalMatchAllowed(me, { ...pub, clanId: 7, visibility }, 'party'), false);
    assert.equal(signalMatchAllowed(me, { ...pub, clanId: 7, visibility }, 'instance'), false);
  }
  assert.equal(signalMatchAllowed(me, { ...pub, ownerHidden: true }, 'party'), false);
  assert.equal(mayRegisterSignal(0, 0), true);
  assert.equal(mayRegisterSignal(MAX_SIGNALS_PER_STREAM, 0), false);
  assert.equal(mayRegisterSignal(1, MAX_SIGNALS_PER_HOUR), false);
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
