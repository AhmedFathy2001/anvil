// The Members page's weekly titles: who holds what, how close it is, and what the next place takes.
//
// Run: npx tsx --test tests/member-week.test.ts (no database).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  dayGains, easiestClimb, guestLine, justHappened, lastTaken, ordinal, placeLine, playsLike, raceLine, recordLine, rivals, tally, timeWords,
  titlesHeld, weekTitles, type MemberWeek, type WeekMetric,
} from '../src/lib/memberWeek.ts';

const metric = (key: string, kind: WeekMetric['kind'], perHour: number | null = null): WeekMetric => ({ key, label: key === 'hours' ? 'Hours' : key, kind, icon: null, art: null, perHour });
const people = ['Ann', 'Bob', 'Cat', 'Dee'].map((rsn, i) => ({ id: i + 1, rsn }));
const names = new Map(people.map((p) => [p.id, p.rsn]));
const week: MemberWeek = {
  start: '2026-12-21T00:00:00.000Z',
  over: false,
  metrics: { hours: metric('hours', 'hours'), Zulrah: metric('Zulrah', 'boss', 30), Slayer: metric('Slayer', 'skill'), Nex: metric('Nex', 'boss', 10) },
  hours: { 1: 20, 2: 10, 3: 9.5, 4: 0.01 },
  acts: { 1: [['Nex', 40]], 2: [['Zulrah', 90], ['Slayer', 5000]], 3: [['Zulrah', 85]], 4: [['Slayer', 9000]] },
  records: {},
  taken: null,
};
const titles = weekTitles(people, week);
const title = (key: string) => titles.find((t) => t.metric.key === key)!;
const me = (id: number) => new Set([id]);

test('hours lead, then bosses and skills in turn, busiest first', () => {
  assert.deepEqual(titles.map((t) => t.metric.key), ['hours', 'Zulrah', 'Slayer', 'Nex']);
  // What prints as 0.0 is not on the board.
  assert.deepEqual(title('hours').rows.map((r) => r.id), [1, 2, 3]);
  assert.deepEqual([...titlesHeld(titles)].map(([id, m]) => [id, m.map((x) => x.key)]), [[1, ['hours', 'Nex']], [2, ['Zulrah']], [4, ['Slayer']]]);
});

test('the race in words: a runaway, a close one, a dead heat, and one player alone', () => {
  assert.equal(raceLine(title('hours'), names), 'Did 51% of everything here, 10.0 hours clear of Bob.');
  assert.equal(raceLine(title('Zulrah'), names), 'Only 5 kills ahead of Cat. This could flip tonight.');
  assert.match(raceLine(title('Nex'), names), /^Nobody else/);
  const level = { metric: week.metrics.Zulrah, rows: [{ id: 1, value: 5 }, { id: 2, value: 5 }] };
  assert.equal(raceLine(level, names), 'Level with Bob. The next one takes it.');
  assert.equal(raceLine(level, names, true), 'Level with Bob.');
});

test('the next place costs one kill more than the gap, and says how long that takes', () => {
  assert.deepEqual(placeLine(title('Zulrah'), me(3), names), { lead: 'You are 2nd.', rest: '6 kills more passes Bob, about 12 minutes of killing.' });
  assert.equal(placeLine(title('hours'), me(3), names).rest, '0.5 hours more passes Bob.');
  assert.equal(placeLine(title('Zulrah'), me(2), names).rest, 'Cat needs 6 kills to take it.');
  assert.equal(placeLine(title('Zulrah'), me(1), names).rest, '86 kills passes Cat.');
  assert.equal(placeLine(title('Zulrah'), me(3), names, true).lead, 'You came 2nd.');
});

test('the easiest climb is the least time, never a skill and never one already held', () => {
  assert.equal(easiestClimb(titles, me(3))?.metric.key, 'Zulrah');
  assert.equal(easiestClimb(titles, me(1)), null);
});

test('a guest hears where they would stand', () => {
  assert.equal(guestLine(title('Zulrah'), 87).rest, 'Your 87 kills would be 2nd of 3.');
  assert.match(guestLine(title('Zulrah'), 0).rest, /any this week/);
});

test('the record to beat, and a week that is the record', () => {
  const old = { rsn: 'Dee', value: 25, startedAt: '2026-10-05T00:00:00.000Z' };
  assert.deepEqual(recordLine(title('hours'), old, week), { lead: 'Clan record: 25.0 hours in a week', rest: 'Dee, October. 5.0 hours to go.' });
  assert.equal(recordLine(title('hours'), { ...old, value: 20, startedAt: week.start }, week)?.lead, 'New clan record');
  assert.equal(recordLine(title('hours'), undefined, week), null);
});

test('who plays alike, and who is near on hours', () => {
  assert.deepEqual([...playsLike(week, people, 2)], [3, 4]);
  assert.deepEqual([...playsLike(week, people, 1)], []);
  assert.deepEqual([...rivals(titles, 2, 1)], [1, 3]);
  assert.deepEqual([...rivals(titles, 4)], []);
});

test('a day keeps what somebody did, not Hitpoints and not a history that landed at once', () => {
  const rate = (k: string) => ({ slayer: 50_000, hitpoints: 1, zulrah: 30 })[k] ?? null;
  assert.deepEqual(dayGains(JSON.stringify({ skills: { slayer: 900, hitpoints: 300, unknown: 4 }, bosses: { zulrah: 12 } }), rate), { slayer: 900, zulrah: 12 });
  assert.deepEqual(dayGains(JSON.stringify({ bosses: { zulrah: 5000 } }), rate), {});
  assert.deepEqual(dayGains('not json', rate), {});
  assert.deepEqual(dayGains('null', rate), {});
});

test('a title taken is the newest change of holder, not the first to hold it', () => {
  const day = (seat: number, d: number, z: number) => ({ seat, day: `2026-12-2${d}`, hours: 0, gains: { zulrah: z } as Record<string, number> });
  const rows = [day(1, 1, 10), day(2, 2, 15), day(1, 3, 2), day(3, 4, 1)];
  assert.deepEqual(tally(rows, '2026-12-23').gains, { 1: { zulrah: 12 }, 2: { zulrah: 15 } });
  assert.deepEqual(lastTaken(rows, names), { metric: 'zulrah', by: 'Bob', from: 'Ann', day: '2026-12-22' });
  assert.equal(lastTaken(rows.slice(0, 1), names), null);
  // Somebody this viewer is not told about is never named.
  assert.equal(lastTaken(rows, new Map([[2, 'Bob']])), null);
});

test('just happened: one line a person, newest first, a fresh title change leading', () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  const h = (rsn: string, at: string) => ({ rsn, at, text: rsn, icon: null });
  const items = [h('Ann', '2026-12-24 10:00:00'), h('Ann', '2026-12-25T01:00:00Z'), h('Bob', '2026-12-23T01:00:00Z'), h('Cat', '2026-12-20T01:00:00Z')];
  assert.deepEqual(justHappened(items, h('Dee', '2026-12-24'), now).map((x) => x.rsn), ['Dee', 'Ann', 'Bob']);
  assert.deepEqual(justHappened(items, h('Dee', '2026-12-21'), now).map((x) => x.rsn), ['Ann', 'Bob', 'Cat']);
});

test('small words', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th']);
  assert.deepEqual([0.001, 0.15, 1, 2.5].map(timeWords), ['1 minute', '9 minutes', '1 hour', '2.5 hours']);
});
