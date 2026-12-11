// Run: npx tsx --test tests/replay-session-player.test.ts (pure: no database, no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BUILT_MAX, CUT_MAX_MS, PLAY_WINDOW_MS, chapterAt, chapters, clampInOut, placeName, playWindow, slotFor, slotOf, toPlaybackMs, toSessionMs, wantsNext, windowIndexAt, windowsAhead } from '../src/lib/studio/sessionPlayer.ts';

test('session player: windows cover the whole session, the last one cut short', () => {
  const dur = PLAY_WINDOW_MS * 2 + 30_000;
  assert.deepEqual(playWindow(0, dur), { k: 0, from: 0, to: PLAY_WINDOW_MS });
  assert.deepEqual(playWindow(2, dur), { k: 2, from: 2 * PLAY_WINDOW_MS, to: dur });
  assert.equal(playWindow(3, dur), null);
  assert.equal(playWindow(-1, dur), null);
  assert.equal(windowIndexAt(0, dur), 0);
  assert.equal(windowIndexAt(PLAY_WINDOW_MS, dur), 1);
  assert.equal(windowIndexAt(dur, dur), 2);
  assert.equal(windowIndexAt(dur + 9_000, dur), 2);
  assert.equal(windowIndexAt(-5, dur), 0);
  // The next one is built early, a few seconds in (a raid's stretch takes seconds to build).
  assert.equal(wantsNext(playWindow(0, dur)!, PLAY_WINDOW_MS * 0.05), false);
  assert.equal(wantsNext(playWindow(0, dur)!, PLAY_WINDOW_MS * 0.2), true);
});

test('session player: stretches built ahead, at most three, the one on screen and wanted ones kept', () => {
  const dur = PLAY_WINDOW_MS * 20;
  const W = (k: number) => playWindow(k, dur)!;
  assert.equal(BUILT_MAX, 3);
  // Playing window 5 forwards: the next; after a seek back, the one before too.
  assert.deepEqual(windowsAhead(W(5), W(5).from + 1_000, dur, false), []);
  assert.deepEqual(windowsAhead(W(5), W(5).from + 30_000, dur, false), [W(6)]);
  assert.deepEqual(windowsAhead(W(5), W(5).from + 30_000, dur, true), [W(6), W(4)]);
  assert.deepEqual(windowsAhead(W(0), W(0).from + 30_000, dur, true), [W(1)]);
  assert.deepEqual(windowsAhead(W(19), W(19).from + 30_000, dur, false), []);
  const slots = [W(5), W(6), W(9)];
  assert.equal(slotOf(slots, W(6)), 1);
  assert.equal(slotOf(slots, W(4)), -1);
  // An empty slot first, else the farthest; never the one on screen or a kept one.
  assert.equal(slotFor([W(5), null, W(6)], [0], W(4)), 1);
  assert.equal(slotFor(slots, [0], W(4)), 2);
  assert.equal(slotFor(slots, [0, 2], W(4)), 1);
  assert.equal(slotFor(slots, [0, 1, 2], W(4)), -1);
});

test('session player: playback and session clocks map tick by tick, both ways', () => {
  // A window whose first tick was played 30 s into the session; the recorded ms wobble, the cycles don't.
  const start = 1_000_000;
  const frameMs = [start + 30_000, start + 30_605, start + 31_202, start + 31_820];
  const times = [0, 600, 1200, 1800];
  assert.equal(toSessionMs(times, frameMs, start, 0), 30_000);
  assert.equal(toSessionMs(times, frameMs, start, 600), 30_605);
  assert.equal(toSessionMs(times, frameMs, start, 300), 30_302.5);
  // It keeps moving inside the last tick, then stops.
  assert.equal(toSessionMs(times, frameMs, start, 2100), 32_120);
  assert.equal(toSessionMs(times, frameMs, start, 9_999), 32_420);
  for (const pb of [0, 123, 600, 950, 1700]) assert.ok(Math.abs(toPlaybackMs(times, frameMs, start, toSessionMs(times, frameMs, start, pb)) - pb) < 1e-6);
  // Before the window's first tick: its start.
  assert.equal(toPlaybackMs(times, frameMs, start, 10_000), 0);
  assert.equal(toSessionMs([], [], start, 5), 0);
});

test('session player: in/out stay in order, in the session and within the cut limit', () => {
  assert.deepEqual(clampInOut(10_000, 40_000, 600_000, 'in'), { inMs: 10_000, outMs: 40_000 });
  assert.deepEqual(clampInOut(50_000, 40_000, 600_000, 'in'), { inMs: 50_000, outMs: 50_000 });
  assert.deepEqual(clampInOut(50_000, 40_000, 600_000, 'out'), { inMs: 40_000, outMs: 40_000 });
  assert.deepEqual(clampInOut(0, 590_000, 600_000, 'out'), { inMs: 590_000 - CUT_MAX_MS, outMs: 590_000 });
  assert.deepEqual(clampInOut(10_000, 590_000, 600_000, 'in'), { inMs: 10_000, outMs: 10_000 + CUT_MAX_MS });
  assert.deepEqual(clampInOut(-5, 700_000, 100_000, 'in'), { inMs: 0, outMs: 100_000 });
});

test('session player: chapters from where the player stood, named where known', () => {
  const areas = [
    { at: 0, region: 13454 },
    { at: 40_000, region: -1 },
    { at: 41_000, region: 14164 },
    { at: 90_000, region: 15000 },
    { at: 120_000, region: 12598 },
  ];
  assert.deepEqual(chapters(areas, 200_000, null), [
    { from: 0, to: 41_000, label: 'The ToA lobby' },
    { from: 41_000, to: 120_000, label: 'Elsewhere' },
    { from: 120_000, to: 200_000, label: 'The Grand Exchange' },
  ]);
  // Inside a raid recording, unknown places are the raid.
  assert.equal(chapters(areas, 200_000, 'Tombs of Amascut')[1].label, 'Tombs of Amascut');
  assert.equal(placeName(12850, null), 'Lumbridge');
  assert.deepEqual(chapterAt(chapters(areas, 200_000, null), 50_000)?.label, 'Elsewhere');
  assert.deepEqual(chapters([], 1000, null), []);
});
