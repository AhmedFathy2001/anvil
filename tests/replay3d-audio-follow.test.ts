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

test('a replay starts at its player’s settings, follows them as it plays, and stops when the viewer takes over', () => {
  setSoundPrefs({ muted: false, master: 0.8, heard: null });
  // Sound off for two ticks, then on at half the effects.
  const frames = [frame({ mus: mus(0, 0) }), frame({}), frame({ mus: mus(64, 0), snd: [[100, 0, 0, -1, -1, 0]] }), frame({})];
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
  const audio = startReplayAudio(frames, clock, cache, false);
  assert.ok(audio);
  const at = (ms: number) => {
    now = ms;
    for (const cb of frameCbs) cb(ms);
  };
  assert.equal(getSoundPrefs().muted, true, 'quiet at the start');
  assert.equal(audio.sound.heard, true, 'heard as the player heard it while following');
  at(1300);
  assert.equal(getSoundPrefs().muted, false);
  assert.equal(cueGain(audio.sound, audio.sound.cues[0], 1300), 64 / 127, 'their effects volume');
  setSoundPrefs({ master: 0.5 });
  assert.equal(audio.sound.heard, false, 'the viewer’s own: the owner’s choice (every sound) from now on');
  at(0);
  assert.equal(getSoundPrefs().muted, false);
  audio.dispose();
  assert.equal(followingPlayer(), false, 'gone: nothing to follow');
});
