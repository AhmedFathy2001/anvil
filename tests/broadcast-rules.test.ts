// Event broadcast mode, the rules (lib/broadcastRules): each team's results held to that team's stream
// delay so the board never shows a result before that team's picture does; a held leaderboard's
// samples; which streams may show on a broadcast page; a moment's stretch never past the picture.
//
// Pure: no database. Run: npx tsx --test tests/broadcast-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  HOLD_SLACK_MS,
  MOMENT_AFTER_MS,
  MOMENT_BEFORE_MS,
  SAMPLE_KEEP_MS,
  countLine,
  heldSample,
  holdNote,
  intoStream,
  momentStretch,
  newlyDone,
  releaseAt,
  releasedNow,
  sampleNeeded,
  samplesToDrop,
  streamShown,
  teamHolds,
  viewerHolds,
  HIDDEN_HOLD_MS,
} from '../src/lib/broadcastRules.ts';
import { liveGate } from '../src/lib/liveStreamRules.ts';

test('a team is held to the longest delay of its streams still playing; finished streams and unplaced players hold nothing', () => {
  const holds = teamHolds([
    { teamId: 1, delayMs: 30_000, over: false },
    { teamId: 1, delayMs: 120_000, over: false },
    { teamId: 1, delayMs: 300_000, over: true },
    { teamId: 2, delayMs: 0, over: false },
    { teamId: null, delayMs: 60_000, over: false },
  ]);
  assert.equal(holds.get(1), 120_000);
  assert.equal(holds.get(2), 0);
  assert.equal(holds.has(3), false);
  assert.equal(holds.size, 2);
});

test('a held team’s result shows only once its delay (and the slack) has passed; an unheld team’s at once', () => {
  const now = 1_000_000_000;
  const holds = new Map([[1, 60_000]]);
  const rows = [
    { id: 1, teamId: 1, atMs: now - 10_000 },
    { id: 2, teamId: 1, atMs: now - 60_000 - HOLD_SLACK_MS },
    { id: 3, teamId: 2, atMs: now - 1 },
    { id: 4, teamId: 1, atMs: null },
    { id: 5, teamId: 2, atMs: null },
  ];
  assert.deepEqual(
    releasedNow(rows, holds, now).map((r) => r.id),
    [2, 3, 5],
  );
  assert.equal(releaseAt(100, 0), 100);
  assert.equal(releaseAt(100, 30_000), 100 + 30_000 + HOLD_SLACK_MS);
});

test('THE DELAY RULE: over a whole match, no result ever shows before its team’s picture has shown the moment', () => {
  // Three teams: one streaming at 60 s, one at 30 s plus a second streamer at 120 s, one not streaming.
  const streams = [
    { teamId: 1, delayMs: 60_000, over: false },
    { teamId: 2, delayMs: 30_000, over: false },
    { teamId: 2, delayMs: 120_000, over: false },
  ];
  const holds = teamHolds(streams);
  const start = 1_700_000_000_000;
  // Results happen in the game at `game` ms, and are credited a little later (a push in flight, a
  // hiscores read later still), stamped to the whole second as the table stores them.
  const results: { id: number; teamId: number; game: number; atMs: number }[] = [];
  let id = 0;
  for (let t = 0; t < 30 * 60_000; t += 7_919) {
    for (const teamId of [1, 2, 3]) {
      const game = start + t + teamId * 131;
      const credit = game + ((t / 7_919 + teamId) % 5) * 400;
      results.push({ id: ++id, teamId, game, atMs: Math.floor(credit / 1000) * 1000 });
    }
  }
  for (let now = start; now < start + 35 * 60_000; now += 1_000) {
    for (const r of releasedNow(results, holds, now)) {
      // Every picture of the team must already show the moment: the slowest one's gate is past it.
      const pictures = streams.filter((s) => s.teamId === r.teamId);
      for (const p of pictures) assert.ok(r.game <= liveGate(now, p.delayMs), `result ${r.id} of team ${r.teamId} shown ${liveGate(now, p.delayMs) - r.game} ms early`);
    }
  }
  // And nothing waits needlessly long: each held result shows within its hold plus the slack and a second.
  for (const r of results.filter((x) => x.teamId !== 3)) {
    const shownAt = releaseAt(r.atMs, holds.get(r.teamId)!);
    assert.ok(shownAt - r.game <= holds.get(r.teamId)! + HOLD_SLACK_MS + 2_000);
  }
  // The team with no stream is shown at its own pace: at once.
  assert.ok(releasedNow(results.filter((r) => r.teamId === 3), holds, start).length > 0);
});

test('a held leaderboard shows the newest value seen at least its hold ago, nothing when none is that old', () => {
  const now = 10_000_000;
  const samples = [
    { value: 3, seenAtMs: now - 200_000 },
    { value: 7, seenAtMs: now - 70_000 },
    { value: 9, seenAtMs: now - 5_000 },
  ];
  assert.equal(heldSample(samples, 60_000, now), 7);
  assert.equal(heldSample(samples, 120_000, now), 3);
  assert.equal(heldSample(samples, 0, now), 9, 'no hold: the newest');
  assert.equal(heldSample([{ value: 9, seenAtMs: now }], 60_000, now), null, 'just seen: nothing yet');
  assert.equal(heldSample([], 0, now), null);
  // The slack counts: a sample exactly one hold old is not old enough.
  assert.equal(heldSample([{ value: 1, seenAtMs: now - 60_000 }], 60_000, now), null);
  assert.equal(heldSample([{ value: 1, seenAtMs: now - 60_000 - HOLD_SLACK_MS }], 60_000, now), 1);
});

test('samples: written only on a change, dropped past the keep window except the newest old one', () => {
  assert.equal(sampleNeeded(null, 4), true);
  assert.equal(sampleNeeded({ value: 4, seenAtMs: 1 }, 4), false);
  assert.equal(sampleNeeded({ value: 4, seenAtMs: 1 }, 5), true);
  const now = 50_000_000;
  const old1 = { value: 1, seenAtMs: now - SAMPLE_KEEP_MS - 30_000 };
  const old2 = { value: 2, seenAtMs: now - SAMPLE_KEEP_MS - 10_000 };
  const fresh = { value: 3, seenAtMs: now - 1_000 };
  assert.deepEqual(samplesToDrop([fresh, old1, old2], now), [old1]);
  assert.deepEqual(samplesToDrop([fresh], now), []);
});

test('which streams show: never a link one, a hidden streamer’s or one staff took off the lists; clan-only never on a public event, else only to insiders', () => {
  const base = { visibility: 'public' as const, clanId: 7, ownerHidden: false, hiddenByStaff: false };
  const pub = { eventPublic: true, insiderOf: new Set<number>() };
  const inside = { eventPublic: false, insiderOf: new Set([7]) };
  const outside = { eventPublic: false, insiderOf: new Set<number>() };
  assert.equal(streamShown(base, pub), true);
  assert.equal(streamShown({ ...base, visibility: 'link' }, inside), false);
  assert.equal(streamShown({ ...base, ownerHidden: true }, pub), false);
  assert.equal(streamShown({ ...base, hiddenByStaff: true }, pub), false);
  assert.equal(streamShown({ ...base, visibility: 'clan' }, { eventPublic: true, insiderOf: new Set([7]) }), false, 'clan-only stays off a public event');
  assert.equal(streamShown({ ...base, visibility: 'clan' }, inside), true);
  assert.equal(streamShown({ ...base, visibility: 'clan' }, outside), false);
  assert.equal(streamShown({ ...base, visibility: 'clan', clanId: null }, inside), false);
});

test('a moment’s stretch runs from before the result to a little after, never past what the picture shows', () => {
  const at = 5_000_000;
  assert.deepEqual(momentStretch(at, at + 60_000), { from: at - MOMENT_BEFORE_MS, to: at + MOMENT_AFTER_MS });
  assert.deepEqual(momentStretch(at, at + 1_000), { from: at - MOMENT_BEFORE_MS, to: at + 1_000 });
  assert.equal(momentStretch(at, at - MOMENT_BEFORE_MS), null);
});

test('words: the hold note, the count line, how far into the stream, what is new', () => {
  assert.equal(holdNote(new Map()), null);
  assert.equal(holdNote(new Map([[1, 0]])), null);
  assert.equal(holdNote(new Map([[1, 60_000], [2, 60_000]])), 'Board follows the 60 s delay');
  assert.equal(holdNote(new Map([[1, 60_000], [2, 30_000]])), 'Board follows each team’s stream delay');
  assert.equal(countLine(4, 6), '4 teams, 6 streams');
  assert.equal(countLine(1, 1), '1 team, 1 stream');
  assert.equal(intoStream(0, (41 * 60 + 12) * 1000), '41:12 into the stream');
  assert.equal(intoStream(0, (3600 + 5 * 60 + 7) * 1000), '1:05:07 into the stream');
  assert.deepEqual(newlyDone(null, [{ id: 1 }]), [], 'the first answer is not news');
  assert.deepEqual(newlyDone([{ id: 1 }], [{ id: 1 }, { id: 2 }]), [{ id: 2 }]);
  for (const s of [holdNote(new Map([[1, 60_000]])), countLine(2, 3), intoStream(0, 5000)]) assert.ok(!String(s).includes(' · '));
});

test('a stream the viewer may not see holds its team at the longest delay, and the page says nothing of it', () => {
  const { release, display } = viewerHolds([
    { teamId: 1, delayMs: 30_000, over: false, visible: false },
    { teamId: 2, delayMs: 60_000, over: false, visible: true },
    { teamId: 2, delayMs: 0, over: false, visible: false },
    { teamId: 3, delayMs: 120_000, over: true, visible: false },
  ]);
  assert.equal(release.get(1), HIDDEN_HOLD_MS, 'never the hidden stream’s own 30 s');
  assert.equal(release.get(2), HIDDEN_HOLD_MS);
  assert.equal(release.has(3), false, 'a finished hidden stream holds nothing');
  assert.equal(display.has(1), false);
  assert.equal(display.get(2), 60_000);
  assert.equal(holdNote(display), 'Board follows the 60 s delay');
});
