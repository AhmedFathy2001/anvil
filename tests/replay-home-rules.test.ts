// The Replays home and the Live now page, the pure rules (lib/replayHomeRules): who sees a stream
// listed, when a clan is named, the order of the lists and how a row reads. Plus the You card's
// "My replays" link (pluginUi/recUi).
//
// Run: npx tsx --test tests/replay-home-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LIVE_IDLE_MS } from '../src/lib/liveStreamRules';
import { recCard } from '../src/lib/pluginUi/recUi';
import { activityOf, clanNamedOnList, keptFor, liveListShown, orderMyStreams, replayWhen, sortLiveNow, watchingLabel } from '../src/lib/replayHomeRules';

const NOW = Date.UTC(2026, 11, 10, 18, 0, 0);

test('Live now: public for everyone, clan only to insiders, link and hidden streamers never', () => {
  const none = new Set<number>();
  const in7 = new Set([7]);
  assert.equal(liveListShown({ visibility: 'public', clanId: null, ownerHidden: false }, none), true);
  assert.equal(liveListShown({ visibility: 'public', clanId: 7, ownerHidden: false }, none), true);
  assert.equal(liveListShown({ visibility: 'clan', clanId: 7, ownerHidden: false }, none), false);
  assert.equal(liveListShown({ visibility: 'clan', clanId: 7, ownerHidden: false }, in7), true);
  assert.equal(liveListShown({ visibility: 'clan', clanId: 8, ownerHidden: false }, in7), false);
  // A clan stream started outside any clan has nobody inside it.
  assert.equal(liveListShown({ visibility: 'clan', clanId: null, ownerHidden: false }, in7), false);
  assert.equal(liveListShown({ visibility: 'link', clanId: 7, ownerHidden: false }, in7), false);
  assert.equal(liveListShown({ visibility: 'public', clanId: null, ownerHidden: true }, none), false);
  assert.equal(liveListShown({ visibility: 'clan', clanId: 7, ownerHidden: true }, in7), false);
  // Anything unknown reads as public (lib/liveStreamRules readLiveVisibility), never as hidden.
  assert.equal(liveListShown({ visibility: 'weird', clanId: null, ownerHidden: false }, none), true);
});

test('a clan is named only when it is listed or the viewer is inside it', () => {
  assert.equal(clanNamedOnList(null, new Set()), false);
  assert.equal(clanNamedOnList({ id: 3, listed: true }, new Set()), true);
  assert.equal(clanNamedOnList({ id: 3, listed: false }, new Set()), false);
  assert.equal(clanNamedOnList({ id: 3, listed: false }, new Set([3])), true);
});

test('activity names a raid, nothing else', () => {
  assert.equal(activityOf('tob'), 'Theatre of Blood');
  assert.equal(activityOf('cox'), 'Chambers of Xeric');
  assert.equal(activityOf(null), null);
  assert.equal(activityOf('nonsense'), null);
  assert.equal(activityOf('__proto__'), null);
});

test('Live now order: most watched, then newest', () => {
  const rows = [
    { k: 'a', viewers: 1, startedAtMs: 10 },
    { k: 'b', viewers: 5, startedAtMs: 5 },
    { k: 'c', viewers: 1, startedAtMs: 20 },
  ];
  assert.deepEqual(sortLiveNow(rows).map((r) => r.k), ['b', 'c', 'a']);
});

test('your streams: the running one first, then newest; quiet ones count as ended', () => {
  const rows = [
    { k: 'old', startedAtMs: NOW - 9_000_000, endedAtMs: NOW - 8_000_000, lastSeenAtMs: NOW - 8_000_000 },
    { k: 'live', startedAtMs: NOW - 10_000_000, endedAtMs: null, lastSeenAtMs: NOW - 2_000 },
    { k: 'quiet', startedAtMs: NOW - 1_000_000, endedAtMs: null, lastSeenAtMs: NOW - LIVE_IDLE_MS - 1 },
  ];
  const out = orderMyStreams(rows, NOW);
  assert.deepEqual(out.map((r) => [r.k, r.live]), [['live', true], ['quiet', false], ['old', false]]);
});

test('labels: watching, when, kept for', () => {
  assert.equal(watchingLabel(0), 'Nobody watching yet');
  assert.equal(watchingLabel(3), '3 watching');
  assert.equal(replayWhen(new Date(NOW - 3_600_000).toISOString(), NOW), 'Today, 17:00');
  assert.equal(replayWhen(new Date(NOW - 86_400_000).toISOString(), NOW), 'Yesterday, 18:00');
  assert.equal(replayWhen('2026-12-03T09:05:00Z', NOW), '3 Dec, 09:05');
  assert.equal(replayWhen('2025-12-03T09:05:00Z', NOW), '3 Dec 2025');
  assert.equal(replayWhen('not a date', NOW), '');
  assert.equal(keptFor(new Date(NOW + 12.5 * 86_400_000).toISOString(), NOW), 'Kept 12 more days');
  assert.equal(keptFor(new Date(NOW + 1.5 * 86_400_000).toISOString(), NOW), 'Deleted tomorrow');
  assert.equal(keptFor(new Date(NOW - 1000).toISOString(), NOW), 'Deleted today');
  // No middle dots anywhere in what these write.
  for (const s of [watchingLabel(2), replayWhen('2026-12-03T09:05:00Z', NOW), keptFor(new Date(NOW).toISOString(), NOW)]) assert.ok(!s.includes('·'));
});

test('You card: the settings button\'s right-click menu opens /replays', () => {
  const card = JSON.stringify(recCard({ clipsOn: true, live: null, asked: null, now: NOW }));
  assert.ok(card.includes('My replays'));
  assert.ok(card.includes('"path":"/replays"'));
  assert.ok(card.includes('"label":"Record"'));
});
