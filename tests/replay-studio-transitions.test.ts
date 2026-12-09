// Run: npx tsx --test tests/replay-studio-transitions.test.ts (pure: transitions, clip operations, caption files, voice clips).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildTimeMap, DEFAULT_LOOK, type Effect } from '../src/lib/studio/effects.ts';
import {
  activeAfterMove,
  canSplit,
  duplicateSegment,
  MAX_SEGMENTS,
  moveSegment,
  parseSequence,
  sequenceAt,
  splitSegment,
  TRANSITION_MS_DEFAULT,
  TRANSITION_MS_MAX,
  TRANSITION_MS_MIN,
  TRANSITIONS,
  transitionMsOf,
  type Segment,
} from '../src/lib/studio/sequence.ts';
import { parseSubtitles, parseTimestamp, placeCues, plainCueText, sequenceCues, toSrt } from '../src/lib/studio/subtitles.ts';
import { fitVoice, mixPlan, VOICE_CLIP_MAX_MS, VOICE_CLIPS_MAX, VOICE_MIN_MS, VOICE_TOTAL_BYTES, VOICE_VOLUME_MAX, voiceFits, voicesAt } from '../src/lib/studio/voice.ts';

const seg = (over: Partial<Segment> = {}): Segment => ({ replayId: 1, inMs: 0, outMs: 2000, effects: [], look: DEFAULT_LOOK, camera: 'game', hud: true, transition: 'cut', label: '', ...over });

test('transitions: old saved values still load, new ones and their length validate', () => {
  for (const t of ['cut', 'fade', 'flash']) assert.ok((TRANSITIONS as readonly string[]).includes(t));
  const base = { replayId: 7, inMs: 0, outMs: 1000, effects: [], look: {}, camera: 'game' };
  const p = parseSequence({ segments: [{ ...base, transition: 'fade' }, { ...base, transition: 'crossfade', transitionMs: 99999 }, { ...base, transition: 'wipeLeft', transitionMs: 10 }, { ...base, transition: 'nope', transitionMs: 'x' }] });
  assert.ok(p.ok);
  const s = p.draft.segments;
  assert.equal(s[0].transition, 'fade');
  assert.equal(s[0].transitionMs, undefined, 'old sequences gain no field');
  assert.equal(transitionMsOf(s[0]), TRANSITION_MS_DEFAULT);
  assert.equal(s[1].transition, 'crossfade');
  assert.equal(s[1].transitionMs, TRANSITION_MS_MAX);
  assert.equal(s[2].transitionMs, TRANSITION_MS_MIN);
  assert.equal(s[3].transition, 'cut');
});

test('transitions: dips centre on the cut, blends run over the start of the incoming clip', () => {
  const lengths = [2000, 2000, 2000];
  // Old string form still reads with the default 0.7 s.
  const dip = sequenceAt(lengths, ['cut', 'fade', 'cut'], 2000);
  assert.equal(dip.black, 1);
  assert.equal(dip.blend, null);
  // A longer dip starts earlier.
  const longDip = [seg(), seg({ transition: 'fade', transitionMs: 1400 }), seg()];
  assert.ok(sequenceAt(lengths, longDip, 1400).black > 0.1);
  assert.equal(sequenceAt(lengths, ['cut', 'fade', 'cut'], 1400).black, 0);

  const cross = [seg(), seg({ transition: 'crossfade', transitionMs: 1000 }), seg({ transition: 'wipeRight' })];
  // Nothing before the cut: the outgoing clip plays to its end untouched.
  const before = sequenceAt(lengths, cross, 1990);
  assert.equal(before.blend, null);
  assert.equal(before.black, 0);
  const at = sequenceAt(lengths, cross, 2000);
  assert.deepEqual(at.blend, { kind: 'crossfade', p: 0, from: 0 });
  const mid = sequenceAt(lengths, cross, 2500);
  assert.equal(mid.index, 1);
  assert.equal(mid.blend?.p, 0.5);
  assert.equal(sequenceAt(lengths, cross, 3000).blend, null);
  // Default length for the wipe into the third clip.
  assert.equal(sequenceAt(lengths, cross, 4000 + TRANSITION_MS_DEFAULT / 2).blend?.p, 0.5);
  // A blend never outlasts its clip.
  const short = sequenceAt([2000, 400], [seg(), seg({ transition: 'zoom', transitionMs: 1500 })], 2200);
  assert.equal(short.blend?.p, 0.5);
});

test('clip operations: duplicate, split, move', () => {
  const fx: Effect = { id: 'a', kind: 'caption', from: 100, to: 900, text: 'hi', style: 'lower' };
  const list = [seg({ effects: [fx], transition: 'cut' }), seg({ replayId: 2, transition: 'crossfade' })];
  const dup = duplicateSegment(list, 0);
  assert.ok(dup);
  assert.equal(dup.length, 3);
  assert.equal(dup[1].replayId, 1);
  assert.notEqual(dup[1].effects[0].id, 'a', 'the copy gets its own effect ids');
  assert.equal(duplicateSegment(Array(MAX_SEGMENTS).fill(seg()), 0), null);

  assert.equal(canSplit(list[0], 100, 2), false, 'too close to the in point');
  assert.equal(canSplit(list[0], 1000, MAX_SEGMENTS), false, 'full');
  const split = splitSegment(list, 1, 800);
  assert.ok(split);
  assert.equal(split.length, 3);
  assert.deepEqual([split[1].inMs, split[1].outMs, split[1].transition], [0, 800, 'crossfade']);
  assert.deepEqual([split[2].inMs, split[2].outMs, split[2].transition], [800, 2000, 'cut']);
  assert.equal(splitSegment(list, 0, 1900), null);

  assert.deepEqual(moveSegment(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
  assert.deepEqual(moveSegment(['a', 'b', 'c'], 2, 1), ['a', 'c', 'b']);
  assert.equal(activeAfterMove(1, 1, 2), 2);
  assert.equal(activeAfterMove(1, 0, 2), 0);
  assert.equal(activeAfterMove(1, 2, 0), 2);
  assert.equal(activeAfterMove(0, 1, 2), 0);
});

test('caption files: srt and vtt read, markup stripped, limits kept', () => {
  assert.equal(parseTimestamp('00:01:02,500'), 62500);
  assert.equal(parseTimestamp('01:02.25'), 62250);
  assert.equal(parseTimestamp('1:00:00.000'), 3600000);
  assert.equal(parseTimestamp('00:61:00,000'), null);
  assert.equal(plainCueText('<i>Hello</i> {\\an8}there &amp; <c.yellow>you</c>'), 'Hello there & you');
  assert.ok(plainCueText('x '.repeat(80)).length <= 80);

  const srt = '﻿1\r\n00:00:00,500 --> 00:00:01,500\r\n<b>First</b>\r\nline\r\n\r\n2\r\n00:00:03,000 --> 00:00:02,000\r\nbackwards\r\n\r\n3\r\n00:00:02,000 --> 00:00:04,000\r\nThird\r\n';
  const a = parseSubtitles(srt);
  assert.ok(a.ok);
  assert.equal(a.format, 'srt');
  assert.deepEqual(a.cues, [
    { from: 500, to: 1500, text: 'First line' },
    { from: 2000, to: 4000, text: 'Third' },
  ]);
  assert.equal(a.dropped, 1);

  const vtt = 'WEBVTT\n\nNOTE a comment\n\nSTYLE\n::cue { color: red }\n\nintro\n00:01.000 --> 00:02.000 align:start position:10%\n<v Bob>Hey</v>\n\n00:02.500 --> 00:03.000\nYo\n';
  const b = parseSubtitles(vtt);
  assert.ok(b.ok);
  assert.equal(b.format, 'vtt');
  assert.deepEqual(b.cues.map((c) => c.text), ['Hey', 'Yo']);

  assert.equal(parseSubtitles('just words').ok, false);
  assert.equal(parseSubtitles('x'.repeat(300 * 1024)).ok, false);
  const many = Array.from({ length: 600 }, (_, i) => `${i + 1}\n00:00:${String(i % 60).padStart(2, '0')},000 --> 00:00:${String(i % 60).padStart(2, '0')},500\nline ${i}\n`).join('\n');
  const c = parseSubtitles(many);
  assert.ok(c.ok);
  assert.equal(c.cues.length, 500);
});

test('caption files: placed on clips in scene time, and back out as srt', () => {
  // Clip one: scene 1000..3000 with half speed over 1000..2000 (output 3000 long). Clip two: scene 0..2000.
  const slow: Effect = { id: 's', kind: 'slow', from: 1000, to: 2000, rate: 0.5 };
  const clips = [seg({ inMs: 1000, outMs: 3000, effects: [slow] }), seg({ replayId: 2 })];
  assert.equal(buildTimeMap(clips[0]).length, 3000);
  const placed = placeCues(
    [
      { from: 0, to: 2000, text: 'in the slow part' },
      { from: 2500, to: 3500, text: 'across the cut' },
    ],
    clips,
  );
  const first = placed[0].map((e) => (e.kind === 'caption' ? [e.from, e.to, e.text] : null));
  assert.deepEqual(first, [
    [1000, 2000, 'in the slow part'],
    [2500, 3000, 'across the cut'],
  ]);
  assert.deepEqual(
    placed[1].map((e) => (e.kind === 'caption' ? [e.from, e.to] : null)),
    [[0, 500]],
  );
  const withCaps = clips.map((c, i) => ({ ...c, effects: [...c.effects, ...placed[i]] }));
  const back = sequenceCues(withCaps);
  assert.deepEqual(
    back.map((q) => [q.from, q.to]),
    [
      [0, 2000],
      [2500, 3000],
      [3000, 3500],
    ],
  );
  assert.equal(toSrt(back.slice(0, 1)), '1\n00:00:00,000 --> 00:00:02,000\nin the slow part\n');
});

test('voice clips: kept in range, found at a time, planned into the mix', () => {
  const base = { id: 'v', name: 'Voice 1', at: -50, offset: 0, length: 999999, duration: 5000, volume: 3 };
  const v = fitVoice(base);
  assert.deepEqual([v.at, v.offset, v.length, v.volume], [0, 0, 5000, VOICE_VOLUME_MAX]);
  const trimmed = fitVoice({ ...base, at: 1000, offset: 4950, length: 10 });
  assert.equal(trimmed.offset, 5000 - VOICE_MIN_MS);
  assert.equal(trimmed.length, VOICE_MIN_MS);
  assert.equal(fitVoice({ ...base, duration: 10 * 60_000, length: 10 * 60_000 }).length, VOICE_CLIP_MAX_MS);

  const clips = [fitVoice({ ...base, id: 'a', at: 1000, offset: 500, length: 2000, volume: 1 }), fitVoice({ ...base, id: 'b', at: 2500, length: 1000, volume: 0.5 }), fitVoice({ ...base, id: 'c', at: 0, length: 1000, volume: 0 })];
  assert.deepEqual(voicesAt(clips, 2600).map((x) => [x.clip.id, x.pos]), [
    ['a', 2100],
    ['b', 100],
  ]);
  assert.deepEqual(voicesAt(clips, 3000).map((x) => x.clip.id), ['b']);
  // Silent ones left out; one running past the end cut to it.
  assert.deepEqual(mixPlan(clips, 3000), [
    { id: 'a', when: 1, offset: 0.5, duration: 2, gain: 1 },
    { id: 'b', when: 2.5, offset: 0, duration: 0.5, gain: 0.5 },
  ]);
  assert.equal(voiceFits(0, VOICE_TOTAL_BYTES + 1, 0), false);
  assert.equal(voiceFits(0, 1000, VOICE_CLIPS_MAX), false);
  assert.equal(voiceFits(1000, 1000, 1), true);
});
