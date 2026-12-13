// Instant replay and chat polls on a live stream, the pure rules: what the replay button plays (never past
// what the picture has shown), the chip, the angles; a poll's checks, "!N" votes, percents and the result
// line; the push room's poll messages (lib/push/liveWire, lib/push/liveRoom); the R key and the mod log.
//
// Run: npx tsx --test tests/live-replay-polls.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  INSTANT_REPLAY_FALLBACK_MS,
  INSTANT_REPLAY_LEAD_MS,
  INSTANT_REPLAY_TAIL_MS,
  instantReplayWindow,
  lastReplayMoment,
  leftWindow,
  replayAngles,
  replayChip,
  replayLeftS,
  replayTitle,
} from '../src/lib/liveInstantReplayRules.ts';
import { countsOf, pollLeftLabel, pollOpen, pollPercents, pollResultLine, readPollDraft, voteOfLine } from '../src/lib/livePollRules.ts';
import { LiveHub, type LiveViewer } from '../src/lib/push/liveRoom.ts';
import { LIVE_POLL_EVERY_MS, livePollPayload, parseLivePoll, readLivePollMessage } from '../src/lib/push/liveWire.ts';
import { LIVE_SHORTCUTS, liveKeyAction } from '../src/lib/liveViewerRules.ts';
import { MOD_LOG_KINDS, modLogLine } from '../src/lib/liveModRules.ts';

const T = 1_700_000_000_000;
const m = (s: number, kind: string, label = kind) => ({ ms: T + s * 1000, kind, label });

test('instant replay: the last kill or death the picture has shown, its lead-in to just after', () => {
  const moments = [m(10, 'kill'), m(30, 'drop'), m(40, 'death', 'Killed by Vorkath'), m(55, 'level')];
  const w = instantReplayWindow(moments, T + 60_000, T)!;
  assert.equal(w.moment?.label, 'Killed by Vorkath');
  assert.equal(w.fromMs, T + 40_000 - INSTANT_REPLAY_LEAD_MS);
  assert.equal(w.toMs, T + 40_000 + INSTANT_REPLAY_TAIL_MS);
  // A moment the picture hasn't reached yet (in the jitter buffer) is not replayed.
  assert.equal(instantReplayWindow(moments, T + 39_000, T)!.moment?.ms, T + 10_000);
});

test('instant replay never ends past the playhead, nor starts before what is held', () => {
  const moments = [m(59, 'death')];
  const head = T + 60_000;
  const w = instantReplayWindow(moments, head, T + 56_000)!;
  assert.ok(w.toMs <= head, 'never ahead of what was shown');
  assert.equal(w.toMs, head);
  assert.equal(w.fromMs, T + 56_000);
  // An old moment no longer held falls back to the last 10 s.
  const f = instantReplayWindow([m(5, 'kill')], head, T + 20_000)!;
  assert.equal(f.moment, null);
  assert.equal(f.toMs, head);
  assert.equal(f.fromMs, head - INSTANT_REPLAY_FALLBACK_MS);
  // Nothing held yet, or too little: nothing to replay.
  assert.equal(instantReplayWindow([], T, T), null);
  assert.equal(instantReplayWindow([], T + 1_000, T), null);
  // A picked moment (the chip's Replay it) is used, but still clamped to the playhead.
  const picked = instantReplayWindow([m(20, 'kill'), m(50, 'death')], head, T, m(20, 'kill'))!;
  assert.equal(picked.moment?.ms, T + 20_000);
  const ahead = instantReplayWindow([m(20, 'kill')], head, T, m(70, 'death'))!;
  assert.equal(ahead.moment?.ms, T + 20_000, 'a pick ahead of the picture is ignored');
});

test('instant replay helpers: last moment, countdown, leaving the window, title, chip, angles', () => {
  assert.equal(lastReplayMoment([m(1, 'drop'), m(2, 'level')], T + 9_000, T), null);
  assert.equal(replayLeftS({ toMs: T + 7_000 }, T, 0.5), 14);
  assert.equal(replayLeftS({ toMs: T + 7_000 }, T + 8_000, 0.5), 0);
  assert.equal(leftWindow({ fromMs: T, toMs: T + 7_000 }, T + 3_000), false);
  assert.equal(leftWindow({ fromMs: T, toMs: T + 7_000 }, T + 30_000), true);
  assert.equal(leftWindow({ fromMs: T, toMs: T + 7_000 }, T - 5_000), true);
  assert.equal(replayTitle({ fromMs: 0, toMs: 1, moment: m(1, 'death') }, () => '41:02'), 'Death, 41:02');
  assert.equal(replayTitle({ fromMs: 0, toMs: 1, moment: m(1, 'kill') }, () => '1:26'), 'Kill, 1:26');
  assert.equal(replayTitle({ fromMs: 0, toMs: 1, moment: null }, () => ''), 'The last 10 s');
  const chip = replayChip([m(40, 'death', 'Killed by Vorkath')], T + 52_000)!;
  assert.equal(chip.agoS, 12);
  assert.equal(replayChip([m(40, 'death')], T + 80_000), null);
  assert.equal(replayChip([m(40, 'death')], null), null);
  assert.deepEqual(
    replayAngles(true).map((a) => a.label),
    ['Low orbit', 'Top down', 'Their camera'],
  );
  assert.deepEqual(
    replayAngles(false).map((a) => a.id),
    ['lowOrbit', 'topDown'],
  );
});

test('R replays; it is in the shortcuts list', () => {
  assert.deepEqual(liveKeyAction('r'), { kind: 'replay' });
  assert.deepEqual(liveKeyAction('R'), { kind: 'replay' });
  assert.equal(liveKeyAction('r', { ctrl: true }), null);
  assert.ok(LIVE_SHORTCUTS.some(([k]) => k === 'R'));
});

test('a poll draft: a question, 2 to 5 different answers, a duration', () => {
  const ok = readPollDraft({ question: '  Which   boss next? ', answers: ['Vorkath', ' Zulrah ', '', 'Corp'], duration: '5m', overlay: true });
  assert.deepEqual(ok, { ok: true, draft: { question: 'Which boss next?', answers: ['Vorkath', 'Zulrah', 'Corp'], durationMs: 300_000, overlay: true } });
  const open = readPollDraft({ question: 'Pet?', answers: ['Yes', 'No'], duration: 'open' });
  assert.equal(open.ok && open.draft.durationMs, null);
  assert.equal(open.ok && open.draft.overlay, false);
  assert.equal(readPollDraft({ question: '', answers: ['a', 'b'], duration: '2m' }).ok, false);
  assert.equal(readPollDraft({ question: 'q', answers: ['a'], duration: '2m' }).ok, false);
  assert.equal(readPollDraft({ question: 'q', answers: ['a', 'b', 'c', 'd', 'e', 'f'], duration: '2m' }).ok, false);
  assert.equal(readPollDraft({ question: 'q', answers: ['Yes', 'yes'], duration: '2m' }).ok, false);
  assert.equal(readPollDraft({ question: 'q', answers: ['a', 'b'], duration: '10m' }).ok, false);
  assert.equal(readPollDraft(null).ok, false);
  const long = readPollDraft({ question: 'x'.repeat(200), answers: ['y'.repeat(100), 'b'], duration: '2m' });
  assert.equal(long.ok && long.draft.question.length, 80);
  assert.equal(long.ok && long.draft.answers[0].length, 40);
});

test('"!N" is a vote for answer N; nothing else is', () => {
  assert.equal(voteOfLine('!1'), 0);
  assert.equal(voteOfLine(' !3 '), 2);
  assert.equal(voteOfLine('!0'), null);
  assert.equal(voteOfLine('!12'), null);
  assert.equal(voteOfLine('!1 vork'), null);
  assert.equal(voteOfLine('1'), null);
  assert.equal(voteOfLine(undefined), null);
});

test('tallies, the time left, open or not, and the result line', () => {
  assert.deepEqual(pollPercents([25, 13, 0]), [66, 34, 0]);
  assert.deepEqual(pollPercents([0, 0]), [0, 0]);
  assert.deepEqual(countsOf(3, [{ answer: 2, n: 4 }, { answer: 0, n: 1 }, { answer: 9, n: 5 }]), [1, 0, 4]);
  assert.equal(pollLeftLabel(T + 102_000, T), '1:42 left');
  assert.equal(pollLeftLabel(T - 5, T), '0:00 left');
  assert.equal(pollLeftLabel(null, T), null);
  assert.equal(pollOpen({ closedAt: null, endsAt: T + 1 }, T, true), true);
  assert.equal(pollOpen({ closedAt: null, endsAt: null }, T, true), true);
  assert.equal(pollOpen({ closedAt: null, endsAt: T }, T, true), false);
  assert.equal(pollOpen({ closedAt: T - 1, endsAt: null }, T, true), false);
  assert.equal(pollOpen({ closedAt: null, endsAt: null }, T, false), false, 'a stream that ended takes no votes');
  assert.equal(pollResultLine(['Vorkath', 'Zulrah', 'Corp'], [24, 9, 5]), 'Anvil poll: Vorkath won, 63% of 38 votes');
  assert.equal(pollResultLine(['Yes', 'No'], [1, 0]), 'Anvil poll: Yes won, 100% of 1 vote');
  assert.equal(pollResultLine(['A', 'B', 'C'], [2, 2, 1]), 'Anvil poll: A and B tied, 40% each of 5 votes');
  assert.equal(pollResultLine(['A', 'B'], [0, 0]), 'Anvil poll: no votes');
});

test('the push wire: a poll NOTIFY and the page message read back; anything else is not one', () => {
  const n = { streamId: 7, pollId: 3, counts: [4, 0, 2], open: true };
  assert.deepEqual(parseLivePoll(livePollPayload(n)), n);
  assert.equal(parseLivePoll('{"k":"live","s":1}'), null);
  assert.equal(parseLivePoll('{"k":"live-poll","s":-1,"p":1,"c":[]}'), null);
  assert.equal(parseLivePoll('{"k":"live-poll","s":1,"p":1,"c":[1,2,3,4,5,6,7,8,9,10]}'), null);
  assert.deepEqual(readLivePollMessage({ t: 'poll', p: 3, c: [1, 2], o: 0 }), { pollId: 3, counts: [1, 2], open: false });
  assert.equal(readLivePollMessage({ t: 'hello' }), null);
});

test('the push room: poll changes go to its pages, the newest of a burst, at most every LIVE_POLL_EVERY_MS', async () => {
  let now = 1_000_000;
  const hub = new LiveHub({ fetch: async () => null, now: () => now });
  const got: string[] = [];
  const page = (owner = false): LiveViewer => ({ send: (d) => typeof d === 'string' && got.push(d), buffered: () => 0, close: () => undefined, owner });
  hub.addViewer(9, page());
  hub.addViewer(9, page(true));
  got.length = 0;
  // A stream with no pages here: ignored.
  hub.poll({ streamId: 8, pollId: 1, counts: [1], open: true });
  hub.poll({ streamId: 9, pollId: 2, counts: [1, 0], open: true });
  hub.poll({ streamId: 9, pollId: 2, counts: [1, 1], open: true });
  await hub.pump();
  assert.deepEqual(got.map((g) => JSON.parse(g)), [
    { t: 'poll', p: 2, c: [1, 1], o: 1 },
    { t: 'poll', p: 2, c: [1, 1], o: 1 },
  ]);
  got.length = 0;
  hub.poll({ streamId: 9, pollId: 2, counts: [2, 1], open: true });
  now += LIVE_POLL_EVERY_MS - 1;
  await hub.pump();
  assert.equal(got.length, 0, 'held until the gap has passed');
  now += 1;
  await hub.pump();
  assert.equal(got.length, 2);
  got.length = 0;
  await hub.pump();
  assert.equal(got.length, 0, 'sent once');
});

test('the moderation log reads poll acts', () => {
  for (const k of ['poll_start', 'poll_end', 'poll_delete']) assert.ok((MOD_LOG_KINDS as readonly string[]).includes(k));
  assert.equal(modLogLine('poll_start', 'Moys', null, 'Which boss next?'), 'Moys started a poll: Which boss next?');
  assert.equal(modLogLine('poll_end', 'Kettle', null, null), 'Kettle ended the poll');
  assert.equal(modLogLine('poll_delete', 'Kettle', null, 'Pet?'), 'Kettle deleted the poll: Pet?');
});
