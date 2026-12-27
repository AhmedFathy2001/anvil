// Clan polls (lib/clanPolls): options, one vote per person across the site and Discord, ties, winner's pick.
//
// Run: npx tsx --test tests/clan-polls.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  cleanOptions,
  cleanWinnersPick,
  decide,
  discordPollBody,
  nextHour,
  optionLabel,
  parsePollButton,
  pickPool,
  pickersFromStandings,
  pollMessage,
  pressVote,
  randomFrom,
  scheduleWindows,
  tally,
  type Vote,
} from '../src/lib/clanPolls.ts';

const opts = cleanOptions([
  { type: 'skill', metric: 'agility' },
  { type: 'boss', metric: 'vorkath' },
  { type: 'skill', metric: 'mining' },
]);

test('options: known metrics only, no repeats, ids in order', () => {
  const o = cleanOptions([
    { type: 'skill', metric: 'agility' },
    { type: 'skill', metric: 'agility' },
    { type: 'skill', metric: 'notaskill' },
    { type: 'hunt', metric: 'x' },
    { type: 'boss', metric: 'vorkath' },
  ]);
  assert.deepEqual(o.map((x) => [x.id, x.metric]), [['1', 'agility'], ['2', 'vorkath']]);
  assert.equal(cleanOptions(Array.from({ length: 30 }, () => ({ type: 'skill', metric: 'agility' }))).length, 1);
});

test('one person counts once: the site vote wins over their Discord vote', () => {
  const votes: Vote[] = [
    { voterKey: 'p:1', optionId: '1', source: 'site' },
    { voterKey: 'p:1', optionId: '2', source: 'discord' },
    { voterKey: 'd:9', optionId: '2', source: 'discord' },
    { voterKey: 'p:2', optionId: '3', source: 'discord' },
    { voterKey: 'p:2', optionId: '3', source: 'discord' },
  ];
  const c = tally(votes, opts);
  assert.deepEqual([c.get('1'), c.get('2'), c.get('3')], [1, 1, 1]);
  // Roster only: the unlinked Discord voter drops out.
  const r = tally(votes, opts, new Set(['p:1', 'p:2']));
  assert.deepEqual([r.get('1'), r.get('2'), r.get('3')], [1, 0, 1]);
});

test('decide: winner, top N, ties across the cut, nobody voted', () => {
  const counts = (a: number, b: number, c: number) => new Map([['1', a], ['2', b], ['3', c]]);
  assert.deepEqual(decide(counts(5, 3, 1), opts, 1), { kind: 'chosen', ids: ['1'] });
  assert.deepEqual(decide(counts(5, 3, 1), opts, 2), { kind: 'chosen', ids: ['1', '2'] });
  assert.deepEqual(decide(counts(4, 4, 1), opts, 1), { kind: 'tie', ids: ['1', '2'], settled: [] });
  assert.deepEqual(decide(counts(5, 2, 2), opts, 2), { kind: 'tie', ids: ['2', '3'], settled: ['1'] });
  // A tie that fits inside the cut is no tie.
  assert.deepEqual(decide(counts(4, 4, 1), opts, 2), { kind: 'chosen', ids: ['1', '2'] });
  assert.deepEqual(decide(counts(0, 0, 0), opts, 1), { kind: 'none' });
  // Asking for more than got votes takes what did.
  assert.deepEqual(decide(counts(3, 0, 0), opts, 3), { kind: 'chosen', ids: ['1'] });
});

test('a series runs one after another', () => {
  const start = Date.UTC(2026, 11, 14, 18);
  const w = scheduleWindows(start, 7, 2);
  assert.equal(w[0].startDate, '2026-12-14T18:00:00.000Z');
  assert.equal(w[0].endDate, w[1].startDate);
  assert.equal(w[1].endDate, '2026-12-28T18:00:00.000Z');
  assert.equal(nextHour(Date.UTC(2026, 0, 1, 10, 30)), Date.UTC(2026, 0, 1, 11));
});

test('the Discord poll body keeps to Discord’s limits', () => {
  const b = discordPollBody('x'.repeat(400), opts, 99999, true);
  assert.equal(b.question.text.length, 300);
  assert.equal(b.duration, 336);
  assert.equal(b.answers.length, 3);
  assert.equal(b.allow_multiselect, true);
});

test('winner’s pick: who picks, from what, defaults', () => {
  const standings = [
    { rsn: 'A', gained: 100 },
    { rsn: 'B', gained: 50 },
    { rsn: 'C', gained: 50 },
    { rsn: 'D', gained: 0 },
  ];
  assert.deepEqual(pickersFromStandings(standings, 1), ['A']);
  assert.deepEqual(pickersFromStandings(standings, 2), ['A', 'B', 'C']);
  assert.deepEqual(pickersFromStandings([{ rsn: 'D', gained: 0 }], 1), []);

  const cfg = cleanWinnersPick({ on: true, maxPicks: 99, pool: [{ type: 'boss', metric: 'zulrah' }, { type: 'skill', metric: 'nope' }], make: 'weird', channelId: 'abc' });
  assert.equal(cfg.maxPicks, 5);
  assert.equal(cfg.make, 'auto');
  assert.equal(cfg.channelId, null);
  assert.deepEqual(cfg.pool, [{ type: 'boss', metric: 'zulrah' }]);
  assert.equal(cfg.rosterOnly, true);
  assert.ok(pickPool({ pool: [] }, 'skill').every((p) => p.type === 'skill' && p.metric !== 'overall'));
  assert.ok(pickPool({ pool: [] }, 'boss').every((p) => p.type === 'boss'));

  let i = 0;
  const seq = [0.1, 0.9, 0.5, 0.3];
  const picked = randomFrom([1, 2, 3, 4, 5], 3, () => seq[i++ % seq.length]);
  assert.equal(new Set(picked).size, 3);
});

test('a button press: swaps the vote, takes it back, or adds to it', () => {
  assert.deepEqual(pressVote([], '1', false), ['1']);
  assert.deepEqual(pressVote(['1'], '2', false), ['2']);
  assert.deepEqual(pressVote(['1'], '1', false), []);
  assert.deepEqual(pressVote(['1'], '2', true), ['1', '2']);
  assert.deepEqual(pressVote(['1', '2'], '1', true), ['2']);
});

test('vote buttons: only our own ids are read', () => {
  assert.deepEqual(parsePollButton('pv:12:3'), { pollId: 12, optionId: '3' });
  for (const id of ['pv:12', 'pv:a:1', 'xpv:1:1', 'pv:1:1:1', '']) assert.equal(parsePollButton(id), null);
});

test('the Discord message: buttons and counts while open, the winner and no buttons after', () => {
  const at = { id: 7, question: 'Next?', options: opts, counts: new Map([['1', 0], ['2', 3], ['3', 1]]), voters: 4, multi: false, closesAt: '2026-12-26T18:00:00.000Z', link: 'https://x.test/#polls' };
  const open = pollMessage({ ...at, status: 'open' });
  assert.equal(open.components.length, 2);
  assert.deepEqual((open.components[0].components as { custom_id: string }[]).map((b) => b.custom_id), ['pv:7:1', 'pv:7:2', 'pv:7:3']);
  assert.match(open.embeds[0].description, /4 people have voted\. Closes <t:1798308000:R>\./);
  assert.ok(open.embeds[0].description.includes('\n') && !open.embeds[0].description.includes('\\n'));
  const done = pollMessage({ ...at, status: 'done', chosen: ['2'] });
  assert.deepEqual(done.components, []);
  assert.match(done.embeds[0].description, /Vorkath\*\* \(won\)[\s\S]*Vorkath won\.$/);
  assert.match(pollMessage({ ...at, status: 'tied', tied: [], voters: 0 }).embeds[0].description, /Nobody voted, so staff are picking/);
});

test('options: several counted together, efficiency races and earlier competitions', () => {
  const o = cleanOptions([
    { type: 'boss', metric: ' vorkath, zulrah,vorkath ' },
    { type: 'boss', metric: 'zulrah,vorkath' }, // the same set again
    { type: 'boss', metric: 'vorkath,agility' }, // not all bosses
    { type: 'skill', metric: 'overall,mining' }, // counts mining twice
    { type: 'efficiency', metric: 'ehb' },
    { type: 'efficiency', metric: 'nope' },
    { type: 'run', metric: '12', label: 'Raid rush', icon: '/x.png' },
    { type: 'run', metric: '1 or 1=1' },
  ]);
  assert.deepEqual(o.map((x) => `${x.id} ${x.type}:${x.metric}`), ['1 boss:vorkath,zulrah', '2 efficiency:ehb', '3 run:12']);
  assert.deepEqual(o.map(optionLabel), ['Vorkath + Zulrah', 'Hours bossed', 'Raid rush']);
  const many = optionLabel({ type: 'boss', metric: 'dukeSucellus,leviathan,whisperer,vardorvis,vorkath,zulrah' });
  assert.ok(many.length <= 55 && / \+ \d more$/.test(many), many);
});
