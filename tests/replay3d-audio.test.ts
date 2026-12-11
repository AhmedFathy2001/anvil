// Run: npx tsx --test tests/replay3d-audio.test.ts (pure: the sound effect synthesiser, music track
// decoding and stand-in synth, the replay's snd/mus cues, the export's game sound plan). The real-cache
// checks run when the split cache is on disk (OSRS_CACHE_DIR, else .osrs-cache) and skip otherwise.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { SoundBank } from '../src/lib/replay3d/audio/bank.ts';
import { areaFalloff, cueGain, meAt, musicAt, readReplaySound, readVolume, soundIds, SOUNDS_PER_TICK_MAX, trackOfRow, trackStartAt } from '../src/lib/replay3d/audio/cues.ts';
import { PEDAL_HOLD_MAX_S, renderSong, songNotes } from '../src/lib/replay3d/audio/music.ts';
import { parsePrefs, DEFAULT_PREFS, resolveHeard } from '../src/lib/replay3d/audio/prefs.ts';
import { loopEffect, LOOPED_MAX_MS, synthesizeEffect, SYNTH_RATE, type SynthPcm } from '../src/lib/replay3d/audio/synth.ts';
import { parseMidi, trackToMidi, type MidiSong } from '../src/lib/replay3d/audio/track.ts';
import { encodeWav, levels } from '../src/lib/replay3d/audio/wav.ts';
import { ReplayCache } from '../src/lib/replay3d/cache.ts';
import { OSRS_CACHE_ID } from '../src/lib/replay3d/cachePaths.ts';
import { FIXTURE_REPLAY } from '../src/lib/replay3d/fixture.ts';
import { planGameAudio } from '../src/lib/studio/gameAudio.ts';

// ── A hand-built sound effect: one sine instrument ───────────────────────────────────────────────

const u16 = (v: number) => [(v >> 8) & 255, v & 255];
const i32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
/** An envelope: form, start, end, then segments of [duration, phase]. */
const env = (form: number, start: number, end: number, segs: [number, number][]) => [form, ...i32(start), ...i32(end), segs.length, ...segs.flatMap(([d, p]) => [...u16(d), ...u16(p)])];
/** One instrument: a `hz` tone, `ms` long, at full volume from `offset` ms; optional echo. */
function instrument(hz: number, ms: number, offset = 0, form = 2): number[] {
  return [
    ...env(form, hz, hz, [
      [0, 0],
      [65535, 0],
    ]),
    ...env(0, 0, 0, [
      [0, 65535],
      [65535, 65535],
    ]),
    0, // no vibrato
    0, // no tremolo
    0, // no gating
    100, // oscillator volume (smart, one byte)
    64, // oscillator pitch 0 (signed smart: 64 - 64)
    0, // oscillator delay
    0, // end of oscillators
    0, // echo delay
    0, // echo decay
    ...u16(ms),
    ...u16(offset),
    0, // no filter
  ];
}
function effectBytes(instruments: number[][], loop: [number, number] = [0, 0]): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < 10; i++) out.push(...(instruments[i] ?? [0]));
  out.push(...u16(loop[0]), ...u16(loop[1]));
  return new Uint8Array(out);
}
const crossings = (s: Float32Array) => {
  let n = 0;
  for (let i = 1; i < s.length; i++) if (s[i - 1] < 0 !== s[i] < 0) n++;
  return n;
};

test('synth: a hand-built sine instrument renders at the right pitch, length and level', () => {
  const pcm = synthesizeEffect(effectBytes([instrument(440, 500)]));
  assert.equal(pcm.rate, SYNTH_RATE);
  assert.equal(pcm.samples.length, Math.trunc((500 * SYNTH_RATE) / 1000));
  const lv = levels(pcm.samples);
  assert.ok(lv.peak > 0.9 && lv.peak <= 1, `peak ${lv.peak}`);
  assert.ok(lv.rms > 0.6 && lv.rms < 0.75, `rms ${lv.rms}`);
  // 440 Hz over half a second: ~440 zero crossings.
  const z = crossings(pcm.samples);
  assert.ok(Math.abs(z - 440) <= 4, `crossings ${z}`);
});

test('synth: instruments mix at their offsets and clip at full scale; square, saw and noise forms render', () => {
  const two = synthesizeEffect(effectBytes([instrument(220, 200), instrument(220, 200, 300)]));
  assert.equal(two.samples.length, Math.trunc((500 * SYNTH_RATE) / 1000));
  const gap = two.samples.subarray(Math.trunc(0.21 * SYNTH_RATE), Math.trunc(0.29 * SYNTH_RATE));
  assert.equal(levels(gap).peak, 0, 'silent between the two instruments');
  const loud = synthesizeEffect(effectBytes([instrument(300, 200), instrument(300, 200)]));
  assert.ok(levels(loud.samples).peak <= 1);
  for (const form of [1, 3, 4]) {
    const s = synthesizeEffect(effectBytes([instrument(330, 100, 0, form)])).samples;
    assert.ok(levels(s).rms > 0.1, `form ${form} sounds`);
    assert.ok(s.every((x) => Number.isFinite(x) && x >= -1 && x <= 1));
  }
});

test('synth: truncated or nonsense bytes throw instead of yielding noise', () => {
  const good = effectBytes([instrument(440, 500)]);
  assert.throws(() => synthesizeEffect(good.subarray(0, 20)));
  assert.throws(() => synthesizeEffect(new Uint8Array([1, 2, 3])));
  // An instrument claiming 60 s is refused.
  assert.throws(() => synthesizeEffect(effectBytes([instrument(440, 60_000)])));
});

test('synth: loops repeat the loop range (or the whole sound) and are capped', () => {
  const pcm: SynthPcm = { rate: 1000, samples: Float32Array.from({ length: 100 }, (_, i) => i), loopStart: 20, loopEnd: 40 };
  const three = loopEffect(pcm, 3);
  assert.equal(three.length, 100 + 2 * 20);
  assert.deepEqual([...three.subarray(38, 44)], [38, 39, 20, 21, 22, 23]);
  assert.equal(three[three.length - 1], 99);
  const whole = loopEffect({ ...pcm, loopStart: 0, loopEnd: 0 }, 2);
  assert.equal(whole.length, 200);
  assert.equal(loopEffect(pcm, 1), pcm.samples);
  assert.equal(loopEffect({ ...pcm, loopStart: 0, loopEnd: 0 }, 50_000).length, (LOOPED_MAX_MS * 1000) / 1000);
});

// ── Music ────────────────────────────────────────────────────────────────────────────────────────

/** A tiny SMF: format 0, 96 ticks a quarter, 120 bpm, C-E-G on piano then a drum hit. */
function tinyMidi(): Uint8Array {
  const ev = [
    0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20, // tempo 500000
    0x00, 0xc0, 0x00, // piano
    0x00, 0x90, 60, 100,
    0x60, 0x80, 60, 0,
    0x00, 0x90, 64, 100,
    0x60, 0x80, 64, 0,
    0x00, 0x90, 67, 100,
    0x60, 0x80, 67, 0,
    0x00, 0x99, 36, 120,
    0x30, 0x89, 36, 0,
    0x00, 0xff, 0x2f, 0x00,
  ];
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, ...i32(ev.length), ...ev]);
}

test('music: an SMF reads into timed notes, and renders to stereo PCM without clipping', () => {
  const song = parseMidi(tinyMidi());
  const ons = song.events.filter((e) => e.kind === 'on');
  assert.equal(ons.length, 4);
  assert.deepEqual(
    ons.map((e) => +e.t.toFixed(3)),
    [0, 0.5, 1, 1.5],
  );
  const notes = songNotes(song);
  assert.equal(notes.length, 4);
  assert.ok(Math.abs(notes[0].end - 0.5) < 1e-9);
  const pcm = renderSong(song);
  assert.equal(pcm.left.length, pcm.right.length);
  assert.ok(pcm.duration > 1.5 && pcm.duration < 4);
  const lv = levels(pcm.left);
  assert.ok(lv.peak > 0.02 && lv.peak <= 0.9 + 1e-6, `peak ${lv.peak}`);
  assert.equal(lv.clipped, 0);
});

test('music: the sustain pedal never lifted holds notes a few seconds at most, and a re-struck key stops the held one', () => {
  const song: MidiSong = {
    duration: 600,
    events: [
      { t: 0, kind: 'program', ch: 5, program: 16 }, // organ: holds while sounding
      { t: 1, kind: 'cc', ch: 5, cc: 64, value: 107 }, // pedal down, never up
      { t: 2, kind: 'on', ch: 5, note: 60, vel: 100 },
      { t: 2.5, kind: 'off', ch: 5, note: 60 },
      { t: 3, kind: 'on', ch: 5, note: 60, vel: 100 },
      { t: 3.5, kind: 'off', ch: 5, note: 60 },
      { t: 4, kind: 'on', ch: 5, note: 64, vel: 100 },
      { t: 4.5, kind: 'off', ch: 5, note: 64 },
      { t: 600, kind: 'on', ch: 0, note: 40, vel: 1 },
    ],
  };
  const notes = songNotes(song);
  assert.equal(notes.length, 4);
  assert.ok(Math.abs(notes[0].end - 3) < 1e-9, 'struck again at 3 s: the held one stops');
  assert.ok(Math.abs(notes[1].end - (3.5 + PEDAL_HOLD_MAX_S)) < 1e-9);
  assert.ok(Math.abs(notes[2].end - (4.5 + PEDAL_HOLD_MAX_S)) < 1e-9);
  // Lifting the pedal lets go at once.
  const lifted = songNotes({ duration: 10, events: [...song.events.slice(0, 4), { t: 2.8, kind: 'cc', ch: 5, cc: 64, value: 0 }] });
  assert.ok(Math.abs(lifted[0].end - 2.8) < 1e-9);
});

test('music: bad MIDI and bad packed tracks throw', () => {
  assert.throws(() => parseMidi(new Uint8Array([1, 2, 3, 4, 5])));
  assert.throws(() => trackToMidi(new Uint8Array([0, 0])));
  assert.throws(() => trackToMidi(new Uint8Array([9, 9, 9, 9, 1, 0, 96])));
});

// ── Cues read from a replay ──────────────────────────────────────────────────────────────────────

/** The fixture replay with sound injected into copies of its frames' interface maps. */
function withSound(): unknown[][] {
  const frames = FIXTURE_REPLAY.frames.map((f) => {
    const g: unknown[] = [...f];
    while (g.length < 6) g.push(null);
    g[5] = g[5] && typeof g[5] === 'object' ? { ...(g[5] as object) } : {};
    return g;
  });
  const ui = (i: number) => frames[i][5] as Record<string, unknown>;
  const meRow = FIXTURE_REPLAY.frames[0][2].find((a) => a[0] === 'me')!;
  // Row 2777 of the music table plays track 76. Music full, sounds full, area half, master half.
  ui(0).mus = [2777, 255, 127, 64, 50];
  ui(1).snd = [
    [2500, 0, 1, -1, -1, 0],
    [2501, 10, 2, meRow[2] + 3 * 128, meRow[3], 8],
  ];
  // Junk that must be dropped: bad id, bad delay, area without coordinates, not an array.
  ui(2).snd = [[-5, 0, 1], [70000, 0, 1], [10, -1, 1], [11, 0, 1, 5], 'x', [12, 1e9, 1e9, -1, -1, 0]];
  ui(3).snd = Array.from({ length: 80 }, (_, i) => [100 + i, 0, 1, -1, -1, 0]);
  ui(5).mus = [-1, 255, 127, 127, 100];
  ui(7).mus = [-1, 51, 0, 0, 100];
  return frames;
}

test('cues: snd and mus are read, checked and capped; positions and volumes come out right', () => {
  const frames = withSound();
  const s = readReplaySound(frames);
  const t1 = s.cues.filter((c) => c.tick === 1);
  assert.equal(t1.length, 2);
  assert.deepEqual(t1[0], { tick: 1, at: 600, id: 2500, loops: 1, area: null });
  assert.equal(t1[1].at, 600 + 10 * 20);
  assert.equal(t1[1].loops, 2);
  assert.deepEqual(t1[1].area?.range, 8);
  // Tick 2: only [12, huge delay, huge loops] survives, its delay and loops capped.
  const t2 = s.cues.filter((c) => c.tick === 2);
  assert.equal(t2.length, 1);
  assert.equal(t2[0].id, 12);
  assert.equal(t2[0].at, 1200 + 250 * 20);
  assert.equal(t2[0].loops, 50);
  assert.equal(s.cues.filter((c) => c.tick === 3).length, SOUNDS_PER_TICK_MAX);
  // Sorted by start time.
  for (let i = 1; i < s.cues.length; i++) assert.ok(s.cues[i].at >= s.cues[i - 1].at);
  // Music: track 76; then no track; then volumes change. Recorded as sent, 0..1 on each scale.
  assert.equal(s.music.length, 3);
  assert.deepEqual(s.music[0], { at: 0, track: 76, music: 1, sound: 1, areaSound: 64 / 127, master: 0.5 });
  assert.equal(s.music[2].music, 51 / 255);
  // By default everything plays at full volume, whatever the player had set.
  assert.equal(s.heard, false);
  assert.deepEqual(musicAt(s, 0), { at: 0, track: 76, music: 1, sound: 1, areaSound: 1, master: 1 });
  assert.equal(musicAt(s, 99_999).sound, 1);
  // As the player heard it: the recorded volumes, each times master.
  s.heard = true;
  assert.equal(musicAt(s, 0).track, 76);
  assert.equal(musicAt(s, 0).music, 0.5);
  assert.ok(Math.abs(musicAt(s, 0).areaSound - (64 / 127) * 0.5) < 1e-9);
  assert.equal(musicAt(s, 3000).track, -1);
  assert.equal(musicAt(s, 3000).music, 1, 'master back to 100');
  assert.equal(musicAt(s, 99_999).sound, 0);
  assert.ok(Math.abs(musicAt(s, 99_999).music - 51 / 255) < 1e-9);
  s.heard = false;
  assert.equal(trackStartAt(s, 2000), 0);
  assert.deepEqual(soundIds(s).tracks, [76]);
  assert.ok(soundIds(s).effects.includes(2500));
  // Given tick times win over i * 600.
  const timed = readReplaySound(frames, frames.map((_, i) => i * 500));
  assert.equal(timed.cues.find((c) => c.id === 2500)?.at, 500);
});

test('cues: replays without sound, or with junk where the map should be, read as silent', () => {
  const s = readReplaySound(FIXTURE_REPLAY.frames);
  assert.equal(s.cues.length, 0);
  assert.equal(s.music.length, 0);
  const junk = readReplaySound([[0, 0, [], [], [], 'nope'], [600, 0, null, [], [], { snd: 'x', mus: { a: 1 } }], ['x']]);
  assert.equal(junk.cues.length, 0);
  assert.equal(junk.music.length, 0);
});

test('cues: volumes read on the scale the plugin sends each on; music table rows map to tracks', () => {
  assert.equal(readVolume(0, 255), 0);
  assert.equal(readVolume(255, 255), 1);
  assert.equal(readVolume(127, 127), 1);
  assert.equal(readVolume(50, 100), 0.5);
  assert.equal(readVolume(128, 127), null);
  assert.equal(readVolume(-1, 100), null);
  assert.equal(readVolume(1.5, 100), null);
  assert.equal(readVolume('50', 100), null);
  assert.equal(readVolume([2, 4], 100), null, 'no step scale');
  assert.equal(trackOfRow(2777), 76, 'Harmony');
  assert.equal(trackOfRow(-1), -1);
  assert.equal(trackOfRow(123_456), -1, 'a row not in the table: no music');
  // A track id sent where a row belongs isn't taken as a track.
  const s = readReplaySound([[0, 0, [], [], [], { mus: [999_999, 255, 127, 127, 100] }]]);
  assert.equal(s.music[0].track, -1);
  // Junk volumes carry the last good one (full before any).
  const j = readReplaySound([
    [0, 0, [], [], [], { mus: [2777, 128, 64, 'x', 200] }],
    [600, 0, [], [], [], { mus: [2777, -4, 1e9, 64, 50] }],
  ]);
  assert.deepEqual(
    j.music.map((m) => [m.music, m.sound, m.areaSound, m.master]),
    [
      [128 / 255, 64 / 127, 1, 1],
      [128 / 255, 64 / 127, 64 / 127, 0.5],
    ],
  );
});

test('cues: heard or full follows the viewer once they pick, else the owner', () => {
  assert.equal(resolveHeard({ heard: null }, true), true);
  assert.equal(resolveHeard({ heard: null }, false), false);
  assert.equal(resolveHeard({ heard: false }, true), false);
  assert.equal(resolveHeard({ heard: true }, false), true);
  const s = readReplaySound(withSound());
  const ui = s.cues.find((c) => c.id === 2500)!;
  s.heard = true;
  assert.equal(cueGain(s, ui, ui.at), 0.5, 'sound volume 127 of 127, master 50');
  s.heard = false;
  assert.equal(cueGain(s, ui, ui.at), 1);
});

test('cues: area sounds fall off with distance the way the client does, and follow the player', () => {
  const area = { x: 100 * 128 + 64, y: 100 * 128 + 64, range: 5 };
  assert.equal(areaFalloff(area, { x: area.x, y: area.y }), 1);
  assert.equal(areaFalloff(area, { x: area.x + 128, y: area.y }), 1, 'the first tile is free');
  assert.equal(areaFalloff(area, { x: area.x + 128 * 3.5, y: area.y }), 0.5);
  assert.equal(areaFalloff(area, { x: area.x + 128 * 6, y: area.y }), 0);
  assert.equal(areaFalloff(area, null), 0);
  const s = readReplaySound(withSound());
  const me0 = meAt(s, 0)!;
  assert.ok(Number.isFinite(me0.x));
  const ui = s.cues.find((c) => c.id === 2500)!;
  assert.equal(cueGain(s, ui, ui.at), 1, 'interface sounds at the sound volume');
  const near = s.cues.find((c) => c.id === 2501)!;
  const g = cueGain(s, near, near.at);
  assert.ok(g > 0 && g < 1, `area gain ${g}`);
  s.heard = true;
  const heard = cueGain(s, near, near.at);
  assert.ok(Math.abs(heard - g * (64 / 127) * 0.5) < 1e-9, `heard area gain ${heard}`);
});

// ── Export plan ──────────────────────────────────────────────────────────────────────────────────

test('export: effects land through the time map (slowed: later and at the slow rate), music runs over segments', () => {
  const s = readReplaySound(withSound());
  const sounds = new Map([[1, s]]);
  const seg = { replayId: 1, inMs: 0, outMs: 4000, effects: [] };
  const plain = planGameAudio([seg], sounds, 10_000, { musicOn: true }, () => 1);
  const ui = plain.effects.find((e) => e.cue.id === 2500)!;
  assert.equal(ui.when, 0.6);
  assert.equal(ui.rate, 1);
  assert.equal(ui.stop, 4);
  // Music: track 76 from 0 until the 'no track' setting at 3000 ms.
  assert.equal(plain.music.length, 1);
  assert.equal(plain.music[0].track, 76);
  assert.equal(plain.music[0].when, 0);
  assert.ok(Math.abs(plain.music[0].duration - 3) < 1e-9);
  // Half speed over 0..2000 ms: the 600 ms cue lands at 1.2 s, played at 0.5x.
  const slow = planGameAudio([{ ...seg, effects: [{ id: 'a', kind: 'slow' as const, from: 0, to: 2000, rate: 0.5 }] }], sounds, 10_000, { musicOn: false }, () => 1);
  const e = slow.effects.find((x) => x.cue.id === 2500)!;
  assert.ok(Math.abs(e.when - 1.2) < 1e-9, `when ${e.when}`);
  assert.equal(e.rate, 0.5);
  assert.equal(slow.music.length, 0, 'music off');
  // A second segment starting at 700 ms: the 600 ms cue (1 s long) rings over its in point, part-way.
  const two = planGameAudio([seg, { ...seg, inMs: 700, outMs: 1700 }], sounds, 10_000, { musicOn: true }, () => 1);
  const ring = two.effects.filter((x) => x.cue.id === 2500);
  assert.equal(ring.length, 2);
  assert.ok(Math.abs(ring[1].when - 4) < 1e-9);
  assert.ok(Math.abs(ring[1].offset - 0.1) < 1e-9);
  // Output cut short: nothing starts past it.
  const short = planGameAudio([seg], sounds, 500, { musicOn: true }, () => 1);
  assert.equal(short.effects.filter((x) => x.when >= 0.5).length, 0);
});

test('prefs: stored settings are checked field by field', () => {
  assert.deepEqual(parsePrefs(null), DEFAULT_PREFS);
  assert.deepEqual(parsePrefs({ master: 7, muted: 'yes', effects: -1, music: 0.3, musicInExport: false }), { ...DEFAULT_PREFS, master: 1, effects: 0, music: 0.3, musicInExport: false });
  assert.equal(parsePrefs({}).heard, null, 'not picked: the owner decides');
  assert.equal(parsePrefs({ heard: true }).heard, true);
  assert.equal(parsePrefs({ heard: 'yes' }).heard, null);
});

test('wav: a mono 16-bit file with the right header and length', () => {
  const w = encodeWav([new Float32Array([0, 1, -1, 2])], 22050);
  assert.equal(w.length, 44 + 8);
  assert.equal(String.fromCharCode(...w.subarray(0, 4)), 'RIFF');
  const v = new DataView(w.buffer);
  assert.equal(v.getUint32(24, true), 22050);
  assert.equal(v.getInt16(46, true), 32767);
  assert.equal(v.getInt16(50, true), 32767, 'over full scale is clipped');
});

test('bank: a track asked for before its group came is fetched, and never kept as silent while it is missing', async () => {
  const cache = new ReplayCache();
  const asked: string[] = [];
  // Nothing arrives: the group stays missing (offline, or the replay's prefetch not done yet).
  cache.store.fetchGroups = async (refs) => {
    for (const [i, g] of refs) asked.push(`${i}/${g}`);
  };
  const bank = new SoundBank(cache);
  assert.equal(await bank.musicLater(740), null);
  assert.ok(asked.includes('6/740'), 'the track group is fetched when it is asked for');
  assert.equal(bank.musicReady(740), null);
  asked.length = 0;
  assert.equal(await bank.musicLater(740), null);
  assert.ok(asked.includes('6/740'), 'asked again, not remembered as silent');
  assert.equal(bank.musicNow(741), null);
  asked.length = 0;
  await bank.musicLater(741);
  assert.ok(asked.includes('6/741'), 'musicNow before the fetch does not keep it silent either');
});

// ── The real cache (when it's on disk) ───────────────────────────────────────────────────────────

const cacheRoot = path.resolve(process.env.OSRS_CACHE_DIR ?? '.osrs-cache', String(OSRS_CACHE_ID));
const haveAudio = existsSync(path.join(cacheRoot, '255', '4.dat')) && existsSync(path.join(cacheRoot, '255', '6.dat'));

function realBank(effects: number[], tracks: number[]): SoundBank {
  const cache = new ReplayCache();
  const put = (i: number, g: number) => {
    const p = path.join(cacheRoot, String(i), `${g}.dat`);
    if (existsSync(p)) cache.store.put(i, g, Int8Array.from(readFileSync(p)));
  };
  put(255, 4);
  put(255, 6);
  for (const id of effects) put(4, id);
  for (const id of tracks) put(6, id);
  return new SoundBank(cache);
}

test('cache: known sound effects decode and render in range', { skip: !haveAudio && 'split cache with indexes 4 and 6 not on disk' }, () => {
  const ids = [0, 1, 2, 3, 4, 100, 1000, 2500, 5000, 10000];
  const bank = realBank(ids, []);
  for (const id of ids) {
    const pcm = bank.effect(id);
    assert.ok(pcm, `effect ${id} decodes`);
    assert.equal(pcm.rate, SYNTH_RATE);
    assert.ok(pcm.samples.length > 100 && pcm.samples.length <= 20 * SYNTH_RATE, `effect ${id}: ${pcm.samples.length} samples`);
    const lv = levels(pcm.samples);
    assert.ok(pcm.samples.every((x) => Number.isFinite(x) && x >= -1 && x <= 1), `effect ${id} in range`);
    assert.ok(lv.peak > 0.001, `effect ${id} not silent`);
  }
  // Stable: the first effect's length is what the client makes of its instruments.
  assert.equal(bank.effect(0)!.samples.length, 110250);
  assert.equal(bank.effect(2500)!.samples.length, 11025);
  // Ids not in the cache are null, not a throw.
  assert.equal(realBank([99999], []).effect(99999), null);
});

test('cache: effects stored as Vorbis decode to what a reference Vorbis decoder makes of them', { skip: !haveAudio && 'split cache with indexes 4 and 6 not on disk' }, () => {
  // Newer effects are [u32 setup length][Vorbis setup][sample], not synth instruments. Reference
  // values: the same packets wrapped as an Ogg Vorbis file and decoded by ffmpeg (libvorbis), 16-bit.
  const ref: Record<number, { n: number; rms: number; at20000: number[] }> = {
    11988: { n: 284578, rms: 0.042, at20000: [-3579, -3547, -3511, -3470, -3427] },
    12140: { n: 56754, rms: 0.0439, at20000: [-349, -312, -276, -239, -202] },
    12808: { n: 67914, rms: 0.1045, at20000: [1635, 758, -4, -576, -981] },
  };
  const ids = Object.keys(ref).map(Number);
  const bank = realBank(ids, []);
  for (const id of ids) {
    const pcm = bank.effect(id);
    assert.ok(pcm, `vorbis effect ${id} decodes`);
    assert.equal(pcm.rate, 44100);
    assert.equal(pcm.samples.length, ref[id].n);
    assert.ok(Math.abs(levels(pcm.samples).rms - ref[id].rms) < 0.0005, `effect ${id} rms ${levels(pcm.samples).rms}`);
    const got = Array.from(pcm.samples.subarray(20000, 20005), (v) => Math.round(v * 32768));
    got.forEach((v, i) => assert.ok(Math.abs(v - ref[id].at20000[i]) <= 2, `effect ${id} sample ${20000 + i}: ${v} vs ${ref[id].at20000[i]}`));
  }
  // A cut-short Vorbis effect throws rather than yielding noise.
  const p = path.join(cacheRoot, '4', '12140.dat');
  const cache = new ReplayCache();
  cache.store.put(255, 4, Int8Array.from(readFileSync(path.join(cacheRoot, '255', '4.dat'))));
  cache.store.put(4, 12140, Int8Array.from(readFileSync(p)));
  const a = cache.index(4).getArchive(12140);
  const f = a.getFile(0) ?? a.getFile(a.fileIds[0])!;
  const bytes = new Uint8Array(f.data.buffer, f.data.byteOffset, f.data.byteLength);
  assert.throws(() => synthesizeEffect(bytes.subarray(0, 4100)), /vorbis/);
});

test('cache: music tracks unpack to valid MIDI and render', { skip: !haveAudio && 'split cache with indexes 4 and 6 not on disk' }, () => {
  const bank = realBank([], [0, 76, 300]);
  for (const id of [0, 76, 300]) {
    const song = bank.song(id);
    assert.ok(song, `track ${id} decodes`);
    assert.ok(song.events.length > 100);
    assert.ok(song.duration > 30 && song.duration < 900, `track ${id}: ${song.duration} s`);
  }
  const pcm = bank.musicNow(300)!;
  assert.ok(pcm.duration > 30);
  assert.equal(levels(pcm.left).clipped, 0);
  assert.ok(levels(pcm.left).rms > 0.005);
});
