// Clan polls (lib/clanPolls): options, one vote per person across the site and Discord, ties, winner's pick.
//
// Run: npx tsx --test tests/clan-polls.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MAX_OPTIONS, MAX_VOTE_ROWS, castVote, cleanOptions, cleanWinnersPick, decide, discordPollBody, lengthWords, nextHour, optionDetail, optionLabel, parsePickPress, parsePollButton, parsePollCheck, parsePollMenu, parsePollRemove, pickPool, pickReply, pickersFromStandings, pollMessage, pollMessageEdit, poolSignature, pressVote, randomFrom, scheduleWindows, tally, type Vote, voteReply, becomes, cleanPollSetup, nextStart, parsePollSetup, planRounds, roundKind, withMoneyOf } from '../src/lib/clanPolls.ts';
import { BOSSES } from '../src/lib/constants.ts';
import { METRIC_GROUPS, metricGroupOf } from '../src/lib/metricGroups.ts';
import { checkWeeklyMetric } from '../src/lib/weeklyMetricInput.ts';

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
  const w = scheduleWindows(start, [168, 168]);
  assert.equal(w[0].startDate, '2026-12-14T18:00:00.000Z');
  assert.equal(w[0].endDate, w[1].startDate);
  assert.equal(w[1].endDate, '2026-12-28T18:00:00.000Z');
  // Each as long as it says, hours included, with no gap between them.
  const mixed = scheduleWindows(start, [36, 6]);
  assert.deepEqual([mixed[0].endDate, mixed[1].startDate, mixed[1].endDate], ['2026-12-16T06:00:00.000Z', '2026-12-16T06:00:00.000Z', '2026-12-16T12:00:00.000Z']);
  assert.deepEqual([6, 24, 36, 60, 168].map(lengthWords), ['6 hours', '1 day', '36 hours', '2 days and 12 hours', '7 days']);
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

const flat = (m: ReturnType<typeof pollMessage>) => {
  const out: Record<string, unknown>[] = [];
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n !== 'object') return;
    const o = n as Record<string, unknown>;
    if (typeof o.type === 'number') out.push(o);
    walk(o.components);
    walk(o.accessory);
  };
  walk(m.components);
  return out;
};
const said = (m: ReturnType<typeof pollMessage>) => flat(m).filter((c) => c.type === 10).map((c) => c.content as string).join('\n');
const ids = (m: ReturnType<typeof pollMessage>) => flat(m).flatMap((c) => (typeof c.custom_id === 'string' ? [c.custom_id] : []));
const at = { id: 7, question: 'Next?', options: opts, counts: new Map([['1', 0], ['2', 3], ['3', 1]]), voters: 4, multi: false, closesAt: '2026-12-26T18:00:00.000Z', link: 'https://x.test/#polls' };

test('the Discord message: a row and a button each while open, the winner and no buttons after', () => {
  const open = pollMessage({ ...at, status: 'open' });
  assert.equal(open.flags, 32768);
  assert.deepEqual(ids(open), ['pv:7:1', 'pv:7:2', 'pv:7:3', 'pvc:7']);
  assert.match(said(open), /4 people have voted\. Closes <t:1798308000:R>\./);
  assert.match(said(open), /Vorkath\*\* \(leading\)/);
  const done = pollMessage({ ...at, status: 'done', chosen: ['2'] });
  assert.deepEqual(flat(done).filter((c) => c.type === 2 || c.type === 3), []);
  assert.match(said(done), /Vorkath\*\* \(won\)[\s\S]*Vorkath won\.$/);
  assert.match(said(pollMessage({ ...at, status: 'tied', tied: [], voters: 0 })), /Nobody voted, so staff are picking/);
  // An embed posted before has to be cleared for the message to take the layout.
  const edit = pollMessageEdit({ ...at, status: 'open' });
  assert.deepEqual([edit.content, edit.embeds], [null, []]);
});

test('the Discord message stays inside Discord’s limits at any number of options', () => {
  const bosses = BOSSES.map((b) => ({ type: 'boss', metric: b.key, name: `${b.label} `.padEnd(55, 'x') }));
  for (const n of [2, MAX_VOTE_ROWS, MAX_VOTE_ROWS + 1, 25, 26, MAX_OPTIONS]) {
    const options = cleanOptions(bosses.slice(0, n));
    assert.equal(options.length, n);
    for (const status of ['open', 'done'] as const) {
      const m = pollMessage({ ...at, question: 'x'.repeat(300), options, status, multi: true, chosen: options.slice(0, 5).map((o) => o.id) });
      const all = flat(m);
      assert.ok(all.length <= 40, `${n} options: ${all.length} components`);
      assert.ok(said(m).length <= 4000, `${n} options: ${said(m).length} characters`);
      if (status !== 'open') continue;
      const menus = all.filter((c) => c.type === 3) as { options: { value: string; label: string }[]; max_values: number }[];
      if (n <= MAX_VOTE_ROWS) assert.equal(ids(m).length, n + 1);
      else assert.deepEqual(menus.flatMap((x) => x.options.map((o) => o.value)), options.map((o) => o.id), 'every option can be voted for');
      assert.ok(menus.every((x) => x.options.length <= 25 && x.max_values === x.options.length && x.options.every((o) => o.label.length <= 100)));
    }
  }
});

test('voting from the channel never takes a vote away', () => {
  assert.deepEqual(parsePollMenu('pvm:12:1'), { pollId: 12, menu: 1 });
  assert.equal(parsePollMenu('pv:12:1'), null);
  assert.deepEqual(castVote(['2'], ['1', '2'], ['2'], false), ['2'], 'the same one again keeps it');
  assert.deepEqual(castVote(['30'], ['1', '2'], ['2'], false), ['2']);
  assert.deepEqual(castVote(['1', '30'], ['1', '2', '3'], ['2', '3', '99'], true), ['1', '30', '2', '3']);
  assert.deepEqual(castVote(['1'], ['1', '2'], [], true), ['1']);
});

test('the private reply says what happened, and holds the way to undo it', () => {
  assert.equal(parsePollCheck('pvc:12'), 12);
  assert.deepEqual(parsePollRemove('pvx:12:all'), { pollId: 12, optionId: 'all' });
  assert.equal(parsePollRemove('pvx:12:x'), null);
  const [a, b] = opts.map((o) => `\\*\\*${optionLabel(o)}\\*\\*`);
  const tell = (before: string[] | null, now: string[], multi = false) => voteReply({ pollId: 7, options: opts, multi, before, now });
  const undo = (r: ReturnType<typeof tell>) => r.components.flatMap((c) => c.components.map((x) => x.custom_id));
  assert.match(tell([], ['1']).content, new RegExp(`^Your vote is in: ${a}\\.`));
  assert.match(tell(['1'], ['2']).content, new RegExp(`^Switched from ${a} to ${b}\\.`));
  assert.match(tell(['1'], ['1']).content, /already voting for .* Nothing changed\.$/);
  assert.match(tell(['1'], ['1', '2'], true).content, new RegExp(`^Added ${b}\\. You’re voting for ${a} and ${b}\\.`));
  assert.match(tell(['1', '2'], ['2'], true).content, new RegExp(`^Took back ${a}\\. You’re still voting for ${b}\\.`));
  assert.match(tell(null, []).content, /haven’t voted/);
  assert.match(tell(['1'], []).content, /^Your vote is taken back/);
  assert.deepEqual(undo(tell([], ['1'])), ['pvx:7:1']);
  assert.deepEqual(undo(tell(['1'], ['1', '2'], true)), ['pvx:7:1', 'pvx:7:2', 'pvx:7:all']);
  assert.deepEqual(undo(tell(['1'], [])), []);
  const many = cleanOptions(BOSSES.map((x) => ({ type: 'boss', metric: x.key })));
  for (const n of [24, 25, many.length]) {
    const r = voteReply({ pollId: 7, options: many, multi: true, before: [], now: many.slice(0, n).map((o) => o.id) });
    assert.ok(r.components.length <= 5 && r.components.every((c) => c.components.length <= 5) && r.content.length <= 2000);
    assert.equal(undo(r).at(-1), 'pvx:7:all');
  }
});

test('names: staff’s own, a ready-made set’s in any order, else what it counts', () => {
  const dt2 = { type: 'boss' as const, metric: 'leviathan,vardorvis,dukeSucellus,whisperer' };
  assert.equal(optionLabel(dt2), 'DT2 bosses');
  assert.match(optionDetail(dt2)!, /Vardorvis/);
  assert.equal(optionLabel({ ...dt2, name: 'Blorva week' }), 'Blorva week');
  assert.equal(optionDetail({ type: 'boss', metric: 'vorkath' }), null);
  assert.equal(optionDetail({ type: 'boss', metric: 'vorkath', name: 'Dragon week' }), 'Vorkath');
  const [o] = cleanOptions([{ type: 'boss', metric: 'vorkath', name: '  Dragon\n  week  ' }]);
  assert.equal(o.name, 'Dragon week');
  assert.equal(cleanOptions([{ type: 'boss', metric: 'vorkath', name: 'x'.repeat(99) }])[0].name!.length, 55);
  assert.equal('name' in cleanOptions([{ type: 'boss', metric: 'vorkath', name: ' ' }])[0], false);
  const formatted = pollMessage({ ...at, options: cleanOptions([{ type: 'boss', metric: 'vorkath', name: '**x** [a](http://b)' }]), status: 'open' });
  assert.ok(!said(formatted).includes('[a](http'), 'a name is not formatting');
});

test('ready-made sets are real, distinct, and fit one competition', () => {
  for (const g of METRIC_GROUPS) assert.deepEqual(checkWeeklyMetric(g.type, g.metric), { ok: true, metric: g.metric }, g.label);
  assert.equal(new Set(METRIC_GROUPS.map((g) => g.label)).size, METRIC_GROUPS.length);
  assert.ok(METRIC_GROUPS.every((g) => metricGroupOf(g.type, g.metric) === g));
  assert.equal(metricGroupOf('boss', 'vardorvis,leviathan'), null);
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

test('a long poll message keeps the order it was written in, whatever the votes', () => {
  const options = Array.from({ length: 30 }, (_, i) => ({ id: String(i + 1), type: 'skill' as const, metric: 'agility', name: `Option ${i + 1}` }));
  const order = (votes: Record<string, number>) => {
    const m = JSON.stringify(pollMessage({ pollId: 1, question: 'Next?', status: 'open', options, counts: new Map(Object.entries(votes)), voters: 3, multi: false, closesAt: null } as never));
    return [...m.matchAll(/\*\*Option (\d+)\*\*/g)].map((x) => Number(x[1]));
  };
  const before = order({ 4: 2, 9: 2, 20: 1 });
  assert.deepEqual(before, [...before].sort((a, b) => a - b));
  assert.equal(before.length, 30);
  assert.deepEqual(order({ 4: 2, 9: 2, 20: 9 }), before);
});

test('picking in Discord: presses read back, and the reply stays inside Discord’s limits', () => {
  assert.deepEqual(parsePickPress('wpo:7'), { pollId: 7, act: 'open' });
  assert.deepEqual(parsePickPress('wpm:7:abc:3-12:1'), { pollId: 7, act: 'menu', sig: 'abc', draft: [3, 12] });
  assert.deepEqual(parsePickPress('wpx:7:abc:'), { pollId: 7, act: 'clear', sig: 'abc', draft: [] });
  for (const bad of ['wpz:7', 'wpd:7', 'wpd:7:abc:1-2-3-4-5-6', 'wpo:7;1', 'pv:7:1']) assert.equal(parsePickPress(bad), null);

  const pool = pickPool({ pool: [] }, 'boss');
  for (const draft of [[], [0], [0, 30], [0, 30, 71]]) {
    const r = pickReply({ pollId: 999_999_999, pool, maxPicks: 3, draft });
    assert.ok(r.components.length <= 5);
    const parts = r.components.flatMap((c) => c.components) as { custom_id: string; type: number; options?: { value: string }[]; max_values?: number; placeholder?: string }[];
    assert.equal(new Set(parts.map((c) => c.custom_id)).size, parts.length);
    for (const c of parts) {
      assert.ok(c.custom_id.length <= 100);
      assert.ok(parsePickPress(c.custom_id), c.custom_id);
      if (c.type !== 3) continue;
      assert.ok(c.options!.length >= 1 && c.options!.length <= 25 && c.max_values! <= 3 - draft.length && c.placeholder!.length <= 150);
      assert.ok(c.options!.every((o) => !draft.includes(Number(o.value))));
    }
    assert.equal(parts.some((c) => c.type === 3), draft.length < 3);
    assert.equal(parts.some((c) => c.custom_id.startsWith('wpd')), draft.length > 0);
  }
  assert.notEqual(poolSignature(pool), poolSignature(pool.slice(1)));
});

test('icons sit beside the names in the Discord message, only where there is one', () => {
  const emojis = new Map([['2', { id: '5', name: 'vorkath' }]]);
  const text = said(pollMessage({ ...at, status: 'open', emojis }));
  assert.match(text, /<:vorkath:5> \*\*Vorkath\*\*/);
  assert.equal(text.match(/<:/g)!.length, 1);
});

const DAY = 86_400_000;

test('taking turns: each round offers its own kind only, and the cycle keeps its place', () => {
  const cfg = cleanWinnersPick({ on: true, order: 'cycle', cycle: ['skill', 'boss', 'skill', 'rush', 'nope'], pool: [{ type: 'boss', metric: 'nex' }, { type: 'hunt', metric: 'h1', name: 'Raids rush', hunt: { rule: 'rush' } }] });
  assert.deepEqual(cfg.cycle, ['skill', 'boss', 'skill', 'rush']);
  assert.equal(cfg.turn, 'own');
  assert.equal(roundKind(cfg, 'skill'), 'boss');
  assert.equal(roundKind({ ...cfg, at: 3 }, 'skill'), 'rush', 'the second skill of the cycle leads to the rush');
  assert.equal(roundKind({ ...cfg, at: 3 }, 'boss'), 'skill', 'a place that no longer fits what ran is dropped');
  assert.deepEqual(pickPool(cfg, 'boss').map((o) => o.metric), ['nex']);
  assert.ok(pickPool(cfg, 'skill').every((o) => o.type === 'skill'));
  assert.deepEqual(pickPool(cfg, 'rush').map((o) => o.metric), ['h1']);
});

test('settings saved before there was an order or a start rule mean what they did', () => {
  assert.equal(cleanWinnersPick({ on: true }).order, 'same');
  assert.equal(cleanWinnersPick({ on: true, pool: [{ type: 'boss', metric: 'nex' }] }).order, 'any');
  assert.equal(cleanWinnersPick({ startDelayHours: 24 }).start, 'gap');
  assert.equal(cleanWinnersPick({}).start, 'soon');
});

test('when the next one starts: right after, after a break, or on a set day, never before it is decided', () => {
  const end = Date.parse('2026-12-28T12:00:00Z'); // a Monday
  const base = { startDelayHours: 168, startDay: 1, startHour: 12 };
  const early = end - 3 * DAY;
  const late = end + 2 * DAY;
  assert.equal(nextStart({ ...base, start: 'soon' }, early, end), end);
  assert.equal(nextStart({ ...base, start: 'soon' }, late, end), late + 3_600_000);
  assert.equal(nextStart({ ...base, start: 'gap' }, early, end), end + 7 * DAY);
  assert.equal(nextStart({ ...base, start: 'gap' }, late, end), end + 7 * DAY);
  assert.equal(nextStart({ ...base, start: 'day' }, early, end), end, 'the set day is the day it ends');
  assert.equal(nextStart({ ...base, start: 'day' }, late, end), end + 7 * DAY);
});

test('the plan: taking turns leaves no gap, one winner after another does', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const last = { kind: 'boss' as const, start: now - DAY, end: now + 6 * DAY };
  const cfg = cleanWinnersPick({ on: true, order: 'cycle', cycle: ['skill', 'boss'], pickHours: 24, pollHours: 48 });
  const own = planRounds(cfg, last, now, 4);
  assert.deepEqual(own.map((r) => r.kind), ['skill', 'boss', 'skill', 'boss']);
  assert.deepEqual(own.map((r) => r.gap), [0, 0, 0, 0]);
  assert.ok(planRounds({ ...cfg, turn: 'last' }, last, now).every((r) => r.gap >= 72));
  assert.deepEqual(planRounds({ ...cfg, start: 'gap', startDelayHours: 168 }, last, now).map((r) => r.gap), [168, 168, 168]);
});

test('teams and settings for each kind: read back, and only the money is a treasurer’s', () => {
  const s = cleanPollSetup({ hours: 72, prizes: [5_000_000], teams: ['Red', ' red ', 'Blue', ''] });
  assert.deepEqual(s.teams, ['Red', 'Blue']);
  assert.deepEqual(cleanPollSetup({ teams: ['Red'] }).teams, []);
  const raw = JSON.stringify({ byKind: { boss: s } });
  assert.equal(parsePollSetup(raw, { type: 'boss' })?.hours, 72);
  assert.equal(parsePollSetup(raw, { type: 'skill' }), null);
  const kept = withMoneyOf(cleanPollSetup({ hours: 48, prizes: [999_000_000] }), s);
  assert.equal(kept.hours, 48);
  assert.deepEqual(kept.prizes, s.prizes);
  assert.deepEqual(withMoneyOf(s, null).prizes, []);
  assert.equal(becomes({ type: 'boss' }, s), 'Boss of the week, 3 days, 1 paid place, 2 teams');
});

test('a poll saved before the post switches existed still posts the start and the results', () => {
  const old = cleanPollSetup({ hours: 48 });
  assert.deepEqual([old.postOnStart, old.postOnEnd], [true, true]);
  const off = cleanPollSetup({ postOnStart: false, postOnEnd: true });
  assert.deepEqual([off.postOnStart, off.postOnEnd], [false, true]);
});
