// Run: npx tsx --test tests/replay3d-audio-follow.test.ts (pure: a replay or stream starts at its player's
// own in-game sound settings, muted while their sound was off, until the viewer touches a sound control;
// sounds RuneLite muted for the player stay silent when heard as they heard it).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cueGain, playerQuietAt, readReplaySound } from '../src/lib/replay3d/audio/cues.ts';
import { followingPlayer, getSoundPrefs, setPlayerSound, setSoundPrefs, startFollowingPlayer, subscribeSoundPrefs } from '../src/lib/replay3d/audio/prefs.ts';
import { startReplayAudio } from '../src/lib/replay3d/audio/index.ts';
import type { ReplayCache } from '../src/lib/replay3d/cache.ts';

/** A tick's frame with this HUD. */
const frame = (ui: Record<string, unknown>) => [0, 0, [['me', -1, 3200 * 128, 3200 * 128]], [], [], ui];
/** mus: [track, music 0-255, sound 0-127, area 0-127, master 0-100]. */
const mus = (sound: number, area: number, master = 100) => [-1, 0, sound, area, master];

test('the player was quiet: effects and area both at 0, or master at 0 (the music does not count)', () => {
  const s = readReplaySound([frame({ mus: mus(64, 0) }), frame({ mus: mus(0, 0) }), frame({ mus: mus(127, 127, 0) }), frame({ mus: [-1, 255, 0, 0, 100] }), frame({ mus: mus(0, 30) })]);
  assert.equal(playerQuietAt(s, 0), false, 'effects up, area off: heard');
  assert.equal(playerQuietAt(s, 600), true);
  assert.equal(playerQuietAt(s, 1200), true, 'master at 0');
  assert.equal(playerQuietAt(s, 1800), true, 'only the music up');
  assert.equal(playerQuietAt(s, 2400), false, 'area sounds up');
  assert.equal(playerQuietAt(readReplaySound([frame({ snd: [[100, 0, 0, -1, -1, 0]] })]), 0), false, 'no settings recorded: never quiet');
});

test('a sound RuneLite muted for the player is silent heard as they heard it, and plays at full otherwise', () => {
  const s = readReplaySound([frame({ mus: mus(127, 127), snd: [[100, 0, 0, -1, -1, 0], [101, 0, 0, -1, -1, 0, 1]] })]);
  const [heard, muted] = s.cues;
  assert.equal(heard.muted, undefined);
  assert.equal(muted.muted, true);
  s.heard = true;
  assert.equal(cueGain(s, heard, 0), 1);
  assert.equal(cueGain(s, muted, 0), 0);
  s.heard = false;
  assert.equal(cueGain(s, muted, 0), 1, 'all game sound: everything the tape recorded');
});

test('following the player: muted while their sound is off, back when it comes on, the viewer’s touch ends it for the view', () => {
  setSoundPrefs({ muted: false, master: 0.6, heard: null });
  const seen: boolean[] = [];
  const stop = subscribeSoundPrefs((p) => seen.push(p.muted));
  startFollowingPlayer(true, true);
  assert.equal(followingPlayer(), true);
  assert.equal(getSoundPrefs().muted, true, 'their game sound was off: starts muted');
  assert.equal(getSoundPrefs().master, 0.6, 'the viewer’s own level kept');
  assert.equal(getSoundPrefs(), getSoundPrefs(), 'one snapshot while nothing changes');
  setPlayerSound(true, false);
  assert.equal(getSoundPrefs().muted, false, 'they turned it on: so does the stream');
  setPlayerSound(true, false);
  setPlayerSound(true, true);
  assert.equal(getSoundPrefs().muted, true);
  // The viewer turns it on: theirs from now on, whatever the player does.
  setSoundPrefs({ muted: false });
  assert.equal(followingPlayer(), false);
  assert.equal(getSoundPrefs().muted, false);
  setPlayerSound(true, true);
  setPlayerSound(true, false);
  setPlayerSound(true, true);
  assert.equal(getSoundPrefs().muted, false);
  // The next replay opened follows its player again.
  startFollowingPlayer(true, true);
  assert.equal(followingPlayer(), true);
  assert.equal(getSoundPrefs().muted, true);
  stop();
  assert.deepEqual(seen.slice(0, 4), [true, false, true, false], 'one notice per change, none for the same state');
});

test('nothing to follow, or a viewer who chose every sound, or one who muted: as before', () => {
  setSoundPrefs({ muted: false, heard: null });
  startFollowingPlayer(false, false);
  assert.equal(followingPlayer(), false, 'an older tape recorded no settings');
  assert.equal(getSoundPrefs().muted, false);
  setSoundPrefs({ heard: false });
  startFollowingPlayer(true, true);
  assert.equal(followingPlayer(), false, 'saved "As the player heard it" off: never follows');
  assert.equal(getSoundPrefs().muted, false);
  setSoundPrefs({ heard: null, muted: true });
  startFollowingPlayer(true, false);
  assert.equal(followingPlayer(), true);
  assert.equal(getSoundPrefs().muted, true, 'a viewer’s saved mute still holds');
  setSoundPrefs({ muted: false });
});

/** A clock the test moves by hand, and a replay's audio on it. */
function rig(frames: unknown[][]) {
  const frameCbs = new Set<(ms: number) => void>();
  let now = 0;
  const clock = {
    ticks: frames.length,
    tickTime: (i: number) => i * 600,
    time: () => now,
    playing: () => false,
    speed: () => 1,
    onFrame(cb: (ms: number) => void) {
      frameCbs.add(cb);
      return () => frameCbs.delete(cb);
    },
  };
  const cache = { musicRows: null, index: () => null } as unknown as ReplayCache;
  const audio = startReplayAudio(frames, clock, cache);
  assert.ok(audio);
  const at = (ms: number) => {
    now = ms;
    for (const cb of frameCbs) cb(ms);
  };
  return { audio, at };
}

/** What a cue plays at, all told: its gain times the engine's lane, master and mute. */
const loudness = (audio: NonNullable<ReturnType<typeof startReplayAudio>>, cueIndex: number, ms: number) => {
  const m = audio.engine.getMix();
  const cue = audio.sound.cues[cueIndex];
  return m.muted ? 0 : cueGain(audio.sound, cue, ms) * (cue.area ? m.area : m.effects) * m.master;
};

test('a replay starts at its player’s settings, follows them as it plays, and stops when the viewer takes over', () => {
  setSoundPrefs({ muted: false, master: 0.8, heard: null, effects: 1, area: 1, music: 0.6 });
  // Sound off for two ticks, then on at half the effects.
  const { audio, at } = rig([frame({ mus: mus(0, 0) }), frame({}), frame({ mus: mus(64, 0), snd: [[100, 0, 0, -1, -1, 0]] }), frame({ mus: mus(127, 127) })]);
  assert.equal(getSoundPrefs().muted, true, 'quiet at the start');
  assert.equal(audio.sound.heard, true, 'heard as the player heard it while following');
  at(1300);
  assert.equal(getSoundPrefs().muted, false);
  assert.equal(cueGain(audio.sound, audio.sound.cues[0], 1300), 64 / 127, 'their effects volume');
  setSoundPrefs({ master: 0.5 });
  assert.equal(followingPlayer(), false);
  at(1900);
  assert.equal(audio.engine.getMix().effects, 64 / 127, 'their level then stays: the player turning up no longer counts');
  audio.dispose();
  assert.equal(followingPlayer(), false, 'gone: nothing to follow');
});

test('taking over never jumps: the levels heard stay, only the viewer’s change applies', () => {
  setSoundPrefs({ muted: false, master: 0.8, heard: null, effects: 1, area: 1, music: 0.6 });
  const { audio, at } = rig([frame({ mus: [-1, 128, 64, 32, 50], snd: [[100, 0, 0, -1, -1, 0], [101, 0, 0, 3200 * 128, 3200 * 128, 5]] }), frame({})]);
  at(0);
  const fx = loudness(audio, 0, 0);
  const area = loudness(audio, 1, 0);
  assert.ok(Math.abs(fx - (64 / 127) * 0.5 * 0.8) < 1e-9, 'following: their effects times their master, at the viewer’s level');
  // A lane nudged (the studio mix): nothing else moves.
  setSoundPrefs({ area: 1 });
  assert.ok(Math.abs(loudness(audio, 0, 0) - fx) < 1e-9, 'effects as loud as a moment before');
  assert.ok(Math.abs(loudness(audio, 1, 0) - area) < 1e-9, 'area sounds as loud as a moment before');
  // Then their own change: half the volume is half as loud.
  setSoundPrefs({ master: 0.4 });
  assert.ok(Math.abs(loudness(audio, 0, 0) - fx / 2) < 1e-9);
  // Picking "As the player heard it" off: every sound, at the viewer's own levels.
  setSoundPrefs({ heard: false });
  assert.ok(Math.abs(loudness(audio, 0, 0) - 0.4) < 1e-9);
  setSoundPrefs({ heard: null });
  audio.dispose();
});

test('a sound RuneLite muted stays out after the viewer takes over, until they pick every sound', () => {
  setSoundPrefs({ muted: false, master: 1, heard: null, effects: 1, area: 1, music: 0.6 });
  const { audio, at } = rig([frame({ mus: mus(127, 127), snd: [[101, 0, 0, -1, -1, 0, 1]] }), frame({})]);
  at(0);
  assert.equal(loudness(audio, 0, 0), 0);
  setSoundPrefs({ master: 0.9 });
  assert.equal(loudness(audio, 0, 0), 0);
  setSoundPrefs({ heard: false });
  assert.ok(loudness(audio, 0, 0) > 0);
  setSoundPrefs({ heard: null });
  audio.dispose();
});

test('taking over a quiet player: the mute holds until the viewer turns the sound on, then every sound plays', () => {
  setSoundPrefs({ muted: false, master: 0.8, heard: null, effects: 1, area: 1, music: 0.6 });
  const { audio, at } = rig([frame({ mus: mus(0, 0), snd: [[100, 0, 0, -1, -1, 0]] }), frame({})]);
  at(0);
  assert.equal(getSoundPrefs().muted, true);
  setSoundPrefs({ music: 0.5 });
  assert.equal(followingPlayer(), false);
  assert.equal(getSoundPrefs().muted, true, 'they heard nothing, and still do');
  assert.equal(loudness(audio, 0, 0), 0);
  // The speaker clicked (SoundControls' toggle).
  setSoundPrefs({ muted: false, master: 0.8 });
  assert.equal(getSoundPrefs().muted, false);
  assert.ok(Math.abs(loudness(audio, 0, 0) - 0.8) < 1e-9, 'sound on: every sound at the viewer’s level');
  // Not kept: the next replay opened starts afresh.
  startFollowingPlayer(true, false);
  assert.equal(getSoundPrefs().muted, false);
  audio.dispose();
});
