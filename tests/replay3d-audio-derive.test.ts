// Run: npx tsx --test tests/replay3d-audio-derive.test.ts (pure: game sound rebuilt from the
// animations when the player had the game muted, and the live voice sending and self-share rules).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildTimeline, type SeqTiming } from '../src/lib/replay3d/actors.ts';
import { actionPlays, deriveSoundCues, gameSoundOff, recordedAnySound, type SeqSounds } from '../src/lib/replay3d/audio/derive.ts';
import { readReplaySound } from '../src/lib/replay3d/audio/cues.ts';
import type { ReplayActor } from '../src/lib/replay3d/planner.ts';
import { liveFlushDue } from '../src/lib/voice/voiceRules.ts';
import { VoiceHub } from '../src/lib/push/voice.ts';
import { encodeVoiceFrame } from '../src/lib/push/voiceWire.ts';
import { liveCaptureHandle, liveTabKey } from '../src/lib/voice/capture.ts';

const A = (key: string, x: number, y: number, anim = -1, npc = -1): ReplayActor => [key, npc, x * 128 + 64, y * 128 + 64, 0, anim, 808, -1, -1, 0];
const seq = (lengths: number[]): SeqTiming => ({
  lengths,
  frameStep: -1,
  maxLoops: 99,
  looping: false,
});
type F = [number, number, ReplayActor[], unknown[], unknown[], unknown?];

// seq 422 (an attack): 3 frames of 10 cycles, a sound on frame 0 (range 0) and frame 2 (range 8).
const sounds: Record<number, SeqSounds> = {
  422: {
    timing: seq([10, 10, 10]),
    sounds: new Map([
      [0, [{ id: 2500, loops: 1, location: 0 }]],
      [2, [{ id: 2501, loops: 0, location: 8 }]],
    ]),
  },
};
const lookup = (id: number) => sounds[id] ?? null;
const durationMs = (id: number) => (sounds[id] ? (sounds[id].timing.lengths.reduce((a, b) => a + b, 0) + 1) * 20 : undefined);

test("derive: the player's own attack sounds as effects, frame by frame from its start", () => {
  const frames: F[] = [
    [1000, 0, [A('me', 10, 10, 422)], [], []],
    [1600, 0, [A('me', 10, 10)], [], []],
    [2200, 0, [A('me', 10, 10, 422)], [], []],
  ];
  const tl = buildTimeline(frames, durationMs);
  const plays = actionPlays(tl);
  assert.deepEqual(
    plays.map((p) => [p.key, p.seq, p.start]),
    [
      ['me', 422, 0],
      ['me', 422, 1200],
    ],
  );
  const cues = deriveSoundCues(tl, lookup);
  // Frame 0 at the start; frame 2 at 1 + 10 + 10 cycles (21 x 20 ms) but the first play was cut at 600.
  assert.deepEqual(
    cues.map((c) => [c.id, c.at, c.area]),
    [
      [2500, 0, null],
      [2501, 420, null],
      [2500, 1200, null],
      [2501, 1620, null],
    ],
  );
  assert.ok(cues.every((c) => c.loops >= 1));
});

test("derive: someone else's animation is an area sound at their place, only with a range", () => {
  const frames: F[] = [[1000, 0, [A('me', 10, 10), A('n1', 12, 10, 422, 3)], [], []]];
  const cues = deriveSoundCues(buildTimeline(frames, durationMs), lookup);
  assert.equal(cues.length, 1);
  assert.equal(cues[0].id, 2501);
  assert.deepEqual(cues[0].area, {
    x: 12 * 128 + 64,
    y: 10 * 128 + 64,
    range: 8,
  });
});

test('derive: a sound past where the play was cut off by another animation is left out', () => {
  const frames: F[] = [
    [1000, 0, [A('me', 10, 10, 422)], [], []],
    [1600, 0, [A('me', 10, 10, 999)], [], []],
  ];
  const cues = deriveSoundCues(buildTimeline(frames, durationMs), lookup);
  // 2501 would be at 420 ms, before the cut at 600: kept. Then nothing from seq 999 (no sounds).
  assert.deepEqual(
    cues.map((c) => c.id),
    [2500, 2501],
  );
  const short: F[] = [
    [1000, 0, [A('me', 10, 10, 422)], [], []],
    [1300, 0, [A('me', 10, 10, 999)], [], []],
  ];
  // Ticks at 600 ms each regardless; the cut is at the next tick (600): same result.
  assert.deepEqual(
    deriveSoundCues(buildTimeline(short, durationMs), lookup).map((c) => c.id),
    [2500, 2501],
  );
});

test('derive: only when the tape has no sound events and the game sound was off', () => {
  const muted: F[] = [[1000, 0, [A('me', 1, 1)], [], [], { mus: [-1, 0, 28, 0, 0] }]];
  const heard: F[] = [[1000, 0, [A('me', 1, 1)], [], [], { mus: [-1, 200, 100, 100, 80] }]];
  const withSnd: F[] = [[1000, 0, [A('me', 1, 1)], [], [], { snd: [[2266, 0, 0, -1, -1, 0]] }]];
  assert.equal(recordedAnySound(muted), false);
  assert.equal(recordedAnySound(withSnd), true);
  assert.equal(gameSoundOff(readReplaySound(muted).music), true);
  assert.equal(gameSoundOff(readReplaySound(heard).music), false);
  assert.equal(gameSoundOff([]), false);
  // Effects, area and music all at 0 with the master up: off too.
  assert.equal(gameSoundOff([{ sound: 0, areaSound: 0, music: 0, master: 1 }]), true);
});

test("live voice: a frame goes out once a frame's worth of packets is in, not on a timer", () => {
  const pk = (n: number, step = 20) => Array.from({ length: n }, (_, i) => ({ at: 1_000 + i * step }));
  assert.equal(liveFlushDue([]), false);
  assert.equal(liveFlushDue(pk(1)), false);
  assert.equal(liveFlushDue(pk(9)), false);
  assert.equal(liveFlushDue(pk(10)), true);
  // A quiet mic (DTX): two packets 400 ms apart are a frame's worth of time.
  assert.equal(liveFlushDue([{ at: 0 }, { at: 400 }]), true);
});

test('self-share: a watch page tab is told apart by its capture handle', () => {
  assert.equal(liveTabKey(liveCaptureHandle('OdT43mZqLvFBtp3TtnZ2EQ')), 'OdT43mZqLvFBtp3TtnZ2EQ');
  assert.equal(liveTabKey('anvil-live:'), null);
  assert.equal(liveTabKey('something-else'), null);
  assert.equal(liveTabKey(undefined), null);
});

test('push room: says why it refused a frame (a burst arriving behind the edge is "late")', () => {
  let now = 100_000;
  const hub = new VoiceHub({ now: () => now });
  hub.addSender(1, 0, { close() {} });
  hub.receive(1, JSON.stringify({ t: 'tracks', tracks: [{ i: 0, kind: 'mic', label: 'Mic', ch: 1 }] }));
  const frame = (at: number) => encodeVoiceFrame({ track: 0, stereo: false, at, packets: [{ at, data: new Uint8Array([1, 2, 3]) }] })!;
  assert.equal(hub.receive(1, frame(now - 100)), true);
  // A background tab's timer let a minute of frames out at once: the old ones are past the edge.
  now += 60_000;
  assert.equal(hub.receive(1, frame(now - 50_000)), false);
  assert.equal(hub.lastRefused, 'late');
});
