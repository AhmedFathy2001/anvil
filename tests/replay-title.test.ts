// Titles for live streams and recordings, the pure rules (lib/replayTitleRules): plain text, 80 at most,
// empty clears, links and gold adverts refused, and the default names.
// Run: npx tsx --test tests/replay-title.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TITLE_MAX, checkTitle, cleanTitle, followsStreamTitle, fromStreamKey, liveRecordingName, recordingTitle } from '../src/lib/replayTitleRules.ts';

test('cleanTitle: trimmed, spaces collapsed, empty is null', () => {
  assert.equal(cleanTitle('  Inferno   attempt  #3 '), 'Inferno attempt #3');
  assert.equal(cleanTitle(''), null);
  assert.equal(cleanTitle('   \n\t '), null);
  assert.equal(cleanTitle(null), null);
  assert.equal(cleanTitle(42), null);
});

test('cleanTitle: tags and control characters dropped, styled letters folded', () => {
  assert.equal(cleanTitle('<col=ff0000>Red</col> run'), 'Red run');
  assert.equal(cleanTitle('<scr<script>ipt>x'), 'x');
  assert.equal(cleanTitle('a\u0000b​c‮d'), 'abcd');
  assert.equal(cleanTitle('ＣＯＸ ｒｕｎ'), 'COX run');
  assert.equal(cleanTitle('<b></b>'), null, 'nothing left');
});

test('cleanTitle: capped at 80 characters, by character not code unit', () => {
  assert.equal(cleanTitle('abcdefghij'.repeat(20))!.length, TITLE_MAX);
  assert.equal([...cleanTitle('😀😁'.repeat(60))!].length, TITLE_MAX);
  assert.equal(cleanTitle('x'.repeat(200)), 'xxxxxx', 'a run of one letter is cut to six, as in chat');
});

test('checkTitle: refuses with a reason the page shows', () => {
  assert.deepEqual(checkTitle('  Chill  bossing '), { ok: true, title: 'Chill bossing' });
  assert.deepEqual(checkTitle(''), { ok: true, title: null });
  assert.deepEqual(checkTitle(null), { ok: true, title: null });
  assert.deepEqual(checkTitle(undefined), { ok: true, title: null });
  const long = checkTitle('abcdefghi '.repeat(8) + 'z');
  assert.equal(long.ok, false);
  assert.match((long as { reason: string }).reason, /80/);
  assert.deepEqual(checkTitle('abcdefghij'.repeat(8)), { ok: true, title: 'abcdefghij'.repeat(8) });
  assert.equal(checkTitle(5).ok, false);
  const link = checkTitle('come watch at mysite.com');
  assert.equal(link.ok, false);
  assert.match((link as { reason: string }).reason, /link/i);
  assert.equal(checkTitle('https://x.y/z').ok, false);
  const gold = checkTitle('cheap gp here');
  assert.equal(gold.ok, false);
  assert.match((gold as { reason: string }).reason, /gold/i);
  assert.equal(checkTitle('Selling my soul to Zulrah').ok, true, 'a normal word is fine');
});

test('liveRecordingName: "Live stream, <day>" in UTC', () => {
  assert.equal(liveRecordingName(new Date(Date.UTC(2026, 11, 15, 23, 30))), 'Live stream, 15 Dec 2026');
  assert.equal(liveRecordingName('2026-01-02T00:00:00Z'), 'Live stream, 2 Jan 2026');
  assert.equal(liveRecordingName('not a date'), 'Live stream');
});

test('fromStreamKey: a stream id, not a Reel start time', () => {
  assert.equal(fromStreamKey(42), true);
  assert.equal(fromStreamKey(1_765_000_000_000), false);
  assert.equal(fromStreamKey(0), false);
  assert.equal(fromStreamKey(null), false);
});

test('recordingTitle: the title, else the kept stream default, else the raid or Session', () => {
  const at = new Date(Date.UTC(2026, 11, 15));
  assert.equal(recordingTitle({ title: 'My title', raid: 'cox', startedAt: at, fromStream: true }), 'My title');
  assert.equal(recordingTitle({ title: '   ', raid: null, startedAt: at, fromStream: true }), 'Live stream, 15 Dec 2026');
  assert.equal(recordingTitle({ title: null, raid: null, startedAt: at, fromStream: false }), 'Session');
  assert.equal(recordingTitle({ title: null, raid: 'cox', startedAt: at, fromStream: false }), 'Chambers of Xeric');
  assert.equal(recordingTitle({ title: null, raid: 'not-a-raid', startedAt: at, fromStream: false }), 'Session');
});

test('followsStreamTitle: none yet, or still the stream’s old one', () => {
  assert.equal(followsStreamTitle(null, 'Old'), true);
  assert.equal(followsStreamTitle('Old', 'Old'), true);
  assert.equal(followsStreamTitle('Renamed', 'Old'), false);
  assert.equal(followsStreamTitle('Renamed', null), false);
});
