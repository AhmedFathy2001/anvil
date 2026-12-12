// Voice for replays and live streams (lib/voice, lib/push/voice*): the wire, the delayed rooms, the
// tickets and the rules. Pure: no database, no browser.
//
// Run: npx tsx --test tests/replay-voice.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { VoiceHub, VOICE_JOIN_BACK_MS, VOICE_FRAMES_PER_SEC, VOICE_TEXT_MAX_BYTES } from '../src/lib/push/voice.ts';
import { signVoiceTicket, verifyVoiceTicket, voiceTicketKey } from '../src/lib/push/voiceTicket.ts';
import { decodeVoiceFrame, encodeVoiceFrame, peekVoiceFrame, readVoiceText, readVoiceTracks, VOICE_FRAME_MAX_BYTES } from '../src/lib/push/voiceWire.ts';
import { parseVoiceLevels, voiceLevel } from '../src/lib/voice/voicePrefs.ts';
import {
  addRange,
  epochAt,
  epochOfScene,
  levelOf,
  mergeRanges,
  placePiece,
  planVoice,
  preloadPlan,
  rangeEnvelope,
  rangeGainAt,
  readClock,
  readRanges,
  readTrackSettings,
  readVoiceReport,
  removeRange,
  segmentProblem,
  segmentsIn,
  sessionTakes,
  VOICE_UPLOAD_GRACE_MS,
  voiceAudible,
  voiceObjectKey,
  withoutRanges,
} from '../src/lib/voice/voiceRules.ts';

const T0 = 1_797_000_000_000;
const pkt = (at: number, n = 40) => ({ at, data: new Uint8Array(n).fill(7) });

// ── The wire ────────────────────────────────────────────────────────────────────────────────────

test('a voice frame survives the wire, packets and offsets intact', () => {
  const f = encodeVoiceFrame({ track: 1, stereo: true, at: T0, packets: [pkt(T0), pkt(T0 + 20, 3), pkt(T0 + 80, 100)] });
  assert.ok(f);
  const peek = peekVoiceFrame(f!);
  assert.deepEqual(peek, { track: 1, at: T0 });
  const d = decodeVoiceFrame(f!);
  assert.ok(d);
  assert.equal(d!.stereo, true);
  assert.deepEqual(
    d!.packets.map((p) => [p.at, p.data.length]),
    [
      [T0, 40],
      [T0 + 20, 3],
      [T0 + 80, 100],
    ],
  );
});

test('the wire refuses what is not a frame', () => {
  assert.equal(encodeVoiceFrame({ track: 0, stereo: false, at: T0, packets: [] }), null);
  assert.equal(encodeVoiceFrame({ track: 9, stereo: false, at: T0, packets: [pkt(T0)] }), null);
  // A packet before the frame's time can't be placed.
  assert.equal(encodeVoiceFrame({ track: 0, stereo: false, at: T0, packets: [pkt(T0 - 5)] }), null);
  assert.equal(encodeVoiceFrame({ track: 0, stereo: false, at: T0, packets: [pkt(T0, VOICE_FRAME_MAX_BYTES)] }), null);
  const f = encodeVoiceFrame({ track: 0, stereo: false, at: T0, packets: [pkt(T0)] })!;
  assert.equal(peekVoiceFrame(f.subarray(0, f.length - 1)), null, 'a cut frame');
  const bad = f.slice();
  bad[0] = 0;
  assert.equal(peekVoiceFrame(bad), null, 'wrong magic');
});

test('track lists and text messages are checked', () => {
  assert.deepEqual(readVoiceTracks([{ i: 0, kind: 'mic', label: 'Mic\u0007', ch: 1 }]), [{ i: 0, kind: 'mic', label: 'Mic', ch: 1 }]);
  assert.equal(readVoiceTracks([{ i: 0, kind: 'webcam' }]), null);
  assert.equal(readVoiceTracks([{ i: 0, kind: 'mic' }, { i: 0, kind: 'pc' }]), null, 'the same index twice');
  assert.equal(readVoiceTracks([{ i: 0, kind: 'pc' }]), null, 'PC audio only ever on its own index');
  assert.equal(readVoiceTracks([{ i: 1, kind: 'mic' }]), null, 'the mic only ever on its own index');
  assert.deepEqual(readVoiceTracks([{ i: 1, kind: 'pc', ch: 2 }])?.[0].i, 1);
  assert.deepEqual(readVoiceText(JSON.stringify({ t: 'mute', i: 1, on: true, at: T0 })), { t: 'mute', i: 1, on: true, at: T0 });
  assert.equal(readVoiceText('{"t":"mute","i":1,"on":"yes","at":1}'), null);
  assert.equal(readVoiceText('not json'), null);
});

// ── The rooms ───────────────────────────────────────────────────────────────────────────────────

function room(delayMs: number) {
  let now = T0;
  const hub = new VoiceHub({ now: () => now });
  const closed: string[] = [];
  const leaveSender = hub.addSender(5, delayMs, { close: (_c, why) => closed.push(why) });
  hub.receive(
    5,
    JSON.stringify({
      t: 'tracks',
      tracks: [
        { i: 0, kind: 'mic', label: 'Mic', ch: 1 },
        { i: 1, kind: 'pc', label: 'PC audio', ch: 2 },
      ],
    }),
  );
  const listen = (pc: boolean) => {
    const got: (Uint8Array | string)[] = [];
    const leave = hub.addListener(5, delayMs, { send: (m) => got.push(m), pc });
    return { got, leave, audio: () => got.filter((m): m is Uint8Array => typeof m !== 'string') };
  };
  const frame = (track: number, at: number) => encodeVoiceFrame({ track, stereo: track === 1, at, packets: [pkt(at)] })!;
  return { hub, listen, frame, closed, leaveSender, tick: (ms: number) => (now += ms), now: () => now };
}

test('a room holds audio until the stream delay has passed over it', () => {
  const r = room(60_000);
  const l = r.listen(true);
  assert.ok(r.hub.receive(5, r.frame(0, r.now())));
  r.hub.pump();
  assert.equal(l.audio().length, 0, 'not before the delay');
  r.tick(59_000);
  r.hub.pump();
  assert.equal(l.audio().length, 0);
  r.tick(1_000);
  r.hub.pump();
  assert.equal(l.audio().length, 1, 'with the picture');
});

test('a listener joining late gets the last few released seconds', () => {
  const r = room(10_000);
  const start = r.now();
  for (let i = 0; i < 100; i++) {
    r.hub.receive(5, r.frame(0, start + i * 200));
    r.tick(200);
    r.hub.pump();
  }
  const l = r.listen(true);
  const ats = l.audio().map((f) => peekVoiceFrame(f)!.at);
  assert.ok(ats.length > 0);
  const gate = r.now() - 10_000;
  assert.ok(ats.every((a) => a <= gate && a >= gate - VOICE_JOIN_BACK_MS), 'only released audio, only the recent stretch');
  const hello = JSON.parse(l.got[0] as string);
  assert.equal(hello.t, 'hello');
  assert.equal(hello.delayMs, 10_000);
});

test('PC audio never reaches a listener who may not hear it', () => {
  const r = room(0);
  const all = r.listen(true);
  const micOnly = r.listen(false);
  r.hub.receive(5, r.frame(0, r.now()));
  r.hub.receive(5, r.frame(1, r.now()));
  r.tick(1);
  r.hub.pump();
  assert.equal(all.audio().length, 2);
  assert.equal(micOnly.audio().length, 1);
  assert.equal(peekVoiceFrame(micOnly.audio()[0])!.track, 0);
  const tracks = JSON.parse(micOnly.got[0] as string).tracks;
  assert.deepEqual(
    tracks.map((t: { kind: string }) => t.kind),
    ['mic'],
    'it is not told PC audio exists',
  );
});

test('a room refuses frames for unknown tracks, from far ahead, too old, or too fast', () => {
  const r = room(1_000);
  assert.equal(r.hub.receive(5, r.frame(3, r.now())), false, 'no such track');
  assert.equal(r.hub.receive(5, r.frame(0, r.now() + 60_000)), false, 'a clock far ahead');
  assert.equal(r.hub.receive(5, r.frame(0, r.now() - 120_000)), false, 'already past');
  // Refused frames count toward the rate too (they cost the server all the same): a new second.
  r.tick(1_000);
  let ok = 0;
  for (let i = 0; i < VOICE_FRAMES_PER_SEC + 10; i++) if (r.hub.receive(5, r.frame(0, r.now()))) ok++;
  assert.equal(ok, VOICE_FRAMES_PER_SEC);
  assert.equal(r.hub.receive(99, r.frame(0, r.now())), false, 'no such room');
});

test('a mute lands with the picture; a new sender replaces the old; closing a room lets everyone go', () => {
  const r = room(5_000);
  const l = r.listen(true);
  r.hub.receive(5, JSON.stringify({ t: 'mute', i: 0, on: true, at: r.now() }));
  r.hub.pump();
  assert.ok(!l.got.some((m) => typeof m === 'string' && m.includes('"mute"')));
  r.tick(5_000);
  r.hub.pump();
  assert.ok(l.got.some((m) => typeof m === 'string' && m.includes('"mute"')));
  r.hub.addSender(5, 5_000, { close: () => {} });
  assert.deepEqual(r.closed, ['replaced']);
  r.hub.closeRoom(5);
  assert.equal(r.hub.size, 0);
  assert.equal(r.hub.bytes, 0);
});

test('an empty room goes, and its bytes with it', () => {
  const r = room(0);
  const l = r.listen(true);
  r.hub.receive(5, r.frame(0, r.now()));
  r.tick(1);
  r.hub.pump();
  r.leaveSender();
  l.leave?.();
  r.tick(VOICE_JOIN_BACK_MS + 1_000);
  r.hub.pump();
  assert.equal(r.hub.size, 0);
  assert.equal(r.hub.bytes, 0);
});

test('PC audio already waiting stays PC audio when the track list changes under it', () => {
  const r = room(5_000);
  const micOnly = r.listen(false);
  r.hub.receive(5, r.frame(1, r.now()));
  // The PC share stops before the delay has passed: the list now names the mic only.
  assert.ok(r.hub.receive(5, JSON.stringify({ t: 'tracks', tracks: [{ i: 0, kind: 'mic', label: 'Mic', ch: 1 }] })));
  r.tick(5_001);
  r.hub.pump();
  assert.equal(micOnly.audio().length, 0, 'the held PC frame is not released to a mic-only listener');
  // Nor can a list relabel the PC index as the mic.
  assert.equal(r.hub.receive(5, JSON.stringify({ t: 'tracks', tracks: [{ i: 1, kind: 'mic', label: 'Mic', ch: 1 }] })), false);
});

test('text from a sender counts toward its rate; an unchanged track list is not sent again; long text is refused', () => {
  const r = room(0);
  const l = r.listen(true);
  const before = l.got.length;
  const list = JSON.stringify({ t: 'tracks', tracks: [{ i: 0, kind: 'mic', label: 'Mic', ch: 1 }, { i: 1, kind: 'pc', label: 'PC audio', ch: 2 }] });
  assert.ok(r.hub.receive(5, list));
  assert.equal(l.got.length, before, 'the same list again goes to nobody');
  r.tick(1_000);
  let ok = 0;
  for (let i = 0; i < VOICE_FRAMES_PER_SEC + 20; i++) if (r.hub.receive(5, JSON.stringify({ t: 'mute', i: 0, on: i % 2 === 0, at: r.now() }))) ok++;
  assert.equal(ok, VOICE_FRAMES_PER_SEC, 'mutes are rate limited like audio');
  assert.equal(r.hub.receive(5, r.frame(0, r.now())), false, 'and share the window with it');
  r.tick(1_000);
  assert.equal(r.hub.receive(5, 'x'.repeat(VOICE_TEXT_MAX_BYTES + 1)), false);
  assert.equal(r.hub.receive(5, JSON.stringify({ t: 'mute', i: 4, on: true, at: r.now() })), false, 'a mute for a track never named');
});

// ── Tickets ─────────────────────────────────────────────────────────────────────────────────────

test('a voice ticket carries its scope, and nothing else passes as one', () => {
  const key = voiceTicketKey('secret');
  const t = signVoiceTicket({ streamId: 12, role: 'listen', delayMs: 60_000, pc: false }, key, T0);
  assert.deepEqual(verifyVoiceTicket(t, key, T0 + 1), { streamId: 12, role: 'listen', delayMs: 60_000, pc: false });
  assert.equal(verifyVoiceTicket(t, voiceTicketKey('other'), T0 + 1), null, 'another key');
  assert.equal(verifyVoiceTicket(t, key, T0 + 10 * 60_000), null, 'expired');
  const [body, mac] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), r: 's' })).toString('base64url');
  assert.equal(verifyVoiceTicket(`${forged}.${mac}`, key, T0 + 1), null, 'a listener cannot make itself the sender');
});

// ── The clock and segments ──────────────────────────────────────────────────────────────────────

test('clock samples place the page clock on the tape, wall-clock steps not smeared back', () => {
  const s = readClock([
    [1000, T0 + 1000],
    [6000, T0 + 6000],
    // NTP stepped the wall clock 300 ms on.
    [11_000, T0 + 11_300],
    ['x', 1],
    [5, 5],
  ]);
  assert.equal(s.length, 3);
  assert.equal(epochAt(s, 3000), T0 + 3000);
  assert.equal(epochAt(s, 10_999), T0 + 10_999);
  assert.equal(epochAt(s, 12_000), T0 + 12_300);
  assert.equal(epochAt(s, 500), T0 + 500, 'before the first sample: its offset');
  assert.equal(epochAt([], 5), null);
});

test('an upload must sit in its session and be sane', () => {
  const session = { startMs: T0, lastMs: T0 + 3_600_000 };
  const now = T0 + 3_600_000;
  assert.equal(segmentProblem({ fromMs: T0 + 1000, toMs: T0 + 121_000, bytes: 1000 }, session, now), null);
  assert.match(segmentProblem({ fromMs: T0, toMs: T0 - 1, bytes: 1 }, session, now)!, /span/);
  assert.match(segmentProblem({ fromMs: T0, toMs: T0 + 7 * 60_000, bytes: 1 }, session, now)!, /long/);
  assert.match(segmentProblem({ fromMs: T0, toMs: T0 + 1000, bytes: 6 << 20 }, session, now)!, /large/);
  assert.match(segmentProblem({ fromMs: T0 - 3_600_000, toMs: T0 - 3_500_000, bytes: 1 }, session, now)!, /outside/);
  assert.match(segmentProblem({ fromMs: now, toMs: now + 120_000, bytes: 1 }, session, now)!, /future/);
});

test('around the playhead: fetch a minute ahead, decode only the one under it and the next', () => {
  const segs = Array.from({ length: 10 }, (_, i) => ({ seq: i, fromMs: T0 + i * 120_000, toMs: T0 + (i + 1) * 120_000 }));
  const p = preloadPlan(segs, T0 + 110_000);
  assert.deepEqual(
    p.fetch.map((s) => s.seq),
    [0, 1],
  );
  assert.deepEqual(
    p.decode.map((s) => s.seq),
    [0, 1],
  );
  const mid = preloadPlan(segs, T0 + 300_000);
  assert.deepEqual(
    mid.decode.map((s) => s.seq),
    [2],
  );
  assert.deepEqual(
    segmentsIn(segs, T0 + 119_000, T0 + 121_000).map((s) => s.seq),
    [0, 1],
  );
});

test('a session takes new tracks only while recording, and its last segments for a while after', () => {
  const now = T0 + 3_600_000;
  assert.equal(sessionTakes('track', { ended: false, updatedAtMs: now - 60_000 }, now), null);
  assert.match(sessionTakes('track', { ended: true, updatedAtMs: now - 1_000 }, now)!, /no longer recording/);
  assert.match(sessionTakes('track', { ended: false, updatedAtMs: now - 11 * 60_000 }, now)!, /no longer recording/, 'gone idle');
  assert.equal(sessionTakes('segment', { ended: true, updatedAtMs: now - 60_000 }, now), null, 'the last segment uploads after the end');
  assert.match(sessionTakes('segment', { ended: true, updatedAtMs: now - VOICE_UPLOAD_GRACE_MS - 1 }, now)!, /too long ago/);
});

test('a segment must sit inside what the session recorded, not up to the server clock', () => {
  const session = { startMs: T0, lastMs: T0 + 60_000 };
  // The session went quiet an hour ago: audio for the hour since is not its own.
  const now = T0 + 3_600_000;
  assert.match(segmentProblem({ fromMs: now - 120_000, toMs: now - 1_000, bytes: 10 }, session, now)!, /outside/);
  assert.equal(segmentProblem({ fromMs: T0 + 30_000, toMs: T0 + 150_000, bytes: 10 }, session, now), null);
});

test('placing a piece: wait for its start, or start part-way into it', () => {
  assert.deepEqual(placePiece({ fromMs: 1000, toMs: 2000 }, 500), { delayS: 0.5, offsetS: 0 });
  assert.deepEqual(placePiece({ fromMs: 1000, toMs: 2000 }, 1250), { delayS: 0, offsetS: 0.25 });
  assert.equal(placePiece({ fromMs: 1000, toMs: 2000 }, 2000), null);
});

test('voice plays at about normal speed only', () => {
  assert.ok(voiceAudible(1));
  assert.ok(voiceAudible(1.05), 'a live catch-up');
  assert.ok(!voiceAudible(2));
  assert.ok(!voiceAudible(0.5));
  assert.ok(!voiceAudible(0));
});

// ── Silenced stretches and settings ─────────────────────────────────────────────────────────────

test('stretches merge, split and fade', () => {
  const r = mergeRanges([
    { from: 0, to: 100 },
    { from: 50, to: 200 },
    { from: 500, to: 600 },
  ]);
  assert.deepEqual(r, [
    { from: 0, to: 200 },
    { from: 500, to: 600 },
  ]);
  assert.deepEqual(removeRange(r, 50, 120), [
    { from: 0, to: 50 },
    { from: 120, to: 200 },
    { from: 500, to: 600 },
  ]);
  assert.deepEqual(addRange([], { from: 10, to: 20 }), [{ from: 10, to: 20 }]);
  const f = [{ from: 1000, to: 2000, fadeIn: 200, fadeOut: 400 }];
  assert.equal(rangeGainAt(f, 500), 1);
  assert.equal(rangeGainAt(f, 900), 0.5, 'half way down the fade in');
  assert.equal(rangeGainAt(f, 1500), 0);
  assert.equal(rangeGainAt(f, 2200), 0.5, 'half way up the fade out');
  assert.equal(rangeGainAt(f, 2400), 1);
  const env = rangeEnvelope(f, 0, 5000);
  assert.deepEqual(env, [
    [0, 1],
    [800, 1],
    [1000, 0],
    [2000, 0],
    [2400, 1],
    [5000, 1],
  ]);
  assert.deepEqual(readRanges([[5, 1], [1, 3], { from: 2, to: 9, fadeIn: 99_999 }]), [{ from: 1, to: 9 }]);
});

test('track settings from stored JSON are checked; a clip alone drops the video-wide stretches', () => {
  const s = readTrackSettings({ mic: { volume: 9, muted: true, ranges: [[1000, 2000]] }, webcam: { volume: 1 }, music: {} });
  assert.deepEqual(Object.keys(s).sort(), ['mic', 'music']);
  assert.equal(s.mic!.volume, 1.5);
  assert.equal(levelOf(s.mic!), 0);
  assert.equal(s.music!.volume, 0.6, 'the music starts quieter');
  assert.deepEqual(withoutRanges(s)!.mic!.ranges, []);
});

test('listener levels from stored JSON', () => {
  const l = parseVoiceLevels({ mic: { volume: 0.5, muted: true }, pc: { volume: 'loud' } });
  assert.equal(voiceLevel(l, 'mic'), 0);
  assert.equal(voiceLevel(l, 'pc'), 0.8);
});

// ── The studio ──────────────────────────────────────────────────────────────────────────────────

test('scene time maps to tape time through the ticks', () => {
  const stamps = [T0, T0 + 600, T0 + 1250];
  const times = [0, 600, 1200];
  assert.equal(epochOfScene(stamps, times, 300), T0 + 300);
  assert.equal(epochOfScene(stamps, times, 900), T0 + 600 + 325);
  assert.equal(epochOfScene(stamps, times, 1500), T0 + 1250 + 300, 'run on past the last tick');
  assert.equal(epochOfScene(stamps, times, -100), T0 - 100);
});

test('recorded voice lands where its moment lands in the video, and only at normal speed', () => {
  const segs = [
    { seq: 0, fromMs: T0, toMs: T0 + 120_000 },
    { seq: 1, fromMs: T0 + 120_000, toMs: T0 + 240_000 },
  ];
  const epochOf = (scene: number) => T0 + scene;
  // 10 s at normal speed from scene 115 s, then 4 s of slow motion, then a freeze.
  const pieces = [
    { out: 0, scene: 115_000, len: 10_000, rate: 1 },
    { out: 10_000, scene: 125_000, len: 4_000, rate: 0.5 },
    { out: 14_000, scene: 127_000, len: 1_000, rate: 0 },
  ];
  const plays = planVoice(pieces, 2_000, segs, epochOf);
  assert.equal(plays.length, 2, 'split across the two segments; slow motion and the freeze left out');
  assert.equal(plays[0].segment.seq, 0);
  assert.equal(plays[0].when, 2);
  assert.equal(plays[0].offset, 115);
  assert.equal(plays[0].duration, 5);
  assert.equal(plays[1].segment.seq, 1);
  assert.equal(plays[1].when, 7);
  assert.equal(plays[1].offset, 0);
  assert.equal(plays[1].duration, 5);
});

test('reports are checked', () => {
  const ok = readVoiceReport({ trackId: 4, kind: 'pc', reason: 'private', note: '  hi  ', atMs: T0 });
  assert.deepEqual(ok, { trackId: 4, streamKey: null, kind: 'pc', atMs: T0, reason: 'private', note: 'hi' });
  assert.ok('error' in readVoiceReport({ kind: 'mic', reason: 'abuse' }));
  assert.ok('error' in readVoiceReport({ trackId: 1, kind: 'webcam', reason: 'abuse' }));
  assert.ok('error' in readVoiceReport({ trackId: 1, kind: 'mic', reason: 'boring' }));
  assert.match(voiceObjectKey(3, 9, 2, 'abc'), /^voice\/3\/9\/2-abc\.webm$/);
});
