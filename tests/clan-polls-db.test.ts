// One vote per person across the site and Discord's buttons (lib/clanPollsDb), against a real database with
// Discord itself stubbed: the latest vote stands wherever it was made, a login linked later doesn't count
// twice, a closed poll refuses, the message follows, and staff can read who voted for what.
//
// Run: npx tsx --test --test-concurrency=1 tests/clan-polls-db.test.ts   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('clan-polls-db');
process.env.DISCORD_BOT_TOKEN = 'test-token';

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let lib: typeof import('../src/lib/clanPollsDb.ts');
let settings: typeof import('../src/lib/settings.ts');
let clanId = 0;
const GUILD = '900000000000000001';
const calls: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
const realFetch = globalThis.fetch;

let n = 0;
async function member(discordId: string | null, seat = true) {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `Voter${n}` }).returning();
  await db.insert(s.users).values({ displayName: `Voter${n}`, playerId: pl.id, discordId });
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Vrsn${n}`, rsnNormalized: `vrsn${n}` }).returning();
  if (seat) await db.insert(s.clanMemberships).values({ clanId, accountId: a.id, kind: 'member' });
  return { playerId: pl.id, rsn: `Vrsn${n}` };
}

const start = (over: Partial<Parameters<typeof lib.createPoll>[0]> = {}) =>
  lib.createPoll({
    clanId, question: 'Next?', options: [{ id: '1', type: 'skill', metric: 'agility' }, { id: '2', type: 'skill', metric: 'mining' }] as never, multi: false, hours: 24, channelId: '55',
    resultMode: 'winner', topN: 1, make: 'ask', startAt: null, lengthDays: 7, templateCompetitionId: null, rosterOnly: true, copyMoney: false, createdById: null, ...over,
  });
const tap = async (id: string, discordId: string, guild = GUILD) =>
  (await lib.handlePollButton({ type: 3, guild_id: guild, member: { user: { id: discordId } }, data: { custom_id: id } } as never)) as { type: number; data: { content: string; flags: number; components: { components: { custom_id: string }[] }[] } };
const press = async (pollId: number, optionId: string, discordId: string, guild = GUILD) => (await tap(`pv:${pollId}:${optionId}`, discordId, guild)).data;
const counts = async (id: number) => {
  const row = await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, id) });
  const { counts: c, voters } = await lib.pollTally(row!);
  return [c.get('1') ?? 0, c.get('2') ?? 0, voters];
};

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  lib = await import('../src/lib/clanPollsDb.ts');
  settings = await import('../src/lib/settings.ts');
  const [c] = await db.insert(s.hosts).values({ slug: 'pollclan', name: 'Poll Clan', kind: 'clan', plan: 'free' }).returning();
  clanId = c.id;
  await settings.setSetting(clanId, 'discord_guild_id', GUILD);
  await settings.setSetting(clanId, 'discord_guild_verified_id', GUILD);
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (!u.includes('discord.com')) return realFetch(url as string, init);
    const path = u.replace(/^.*\/api\/v\d+/, '');
    calls.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (path.includes('/members/')) return Response.json({ nick: 'Lurker', user: { username: 'lurk' } });
    return Response.json({ id: '777' });
  }) as typeof fetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  await pool.end();
  await dropDatabase(DB);
});

test('the latest vote stands, wherever it was made, and counts once', async () => {
  const m = await member('1001');
  const poll = await start();
  const row = (await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) }))!;
  assert.equal(row.discordButtons, true);
  assert.equal(row.messageId, '777');
  assert.ok(await lib.setSiteVote(row, m.playerId, ['1']));
  assert.deepEqual(await counts(poll.id), [1, 0, 1]);
  const said = await press(poll.id, '2', '1001');
  assert.equal(said.flags, 64, 'answered privately');
  assert.match(said.content, /Switched from \*\*Agility\*\* to \*\*Mining\*\*/);
  assert.deepEqual(await counts(poll.id), [0, 1, 1], 'Discord moved the site vote');
  assert.deepEqual((await lib.pollView(row, m.playerId)).mine, ['2'], 'and the site shows it');
  await lib.setSiteVote(row, m.playerId, ['1']);
  assert.deepEqual(await counts(poll.id), [1, 0, 1], 'and back');
  assert.match((await press(poll.id, '1', '1001')).content, /already voting for .*Nothing changed/);
  assert.deepEqual(await counts(poll.id), [1, 0, 1], 'pressed again: kept');
  const asked = await tap(`pvc:${poll.id}`, '1001');
  assert.deepEqual([asked.type, asked.data.flags], [4, 64]);
  assert.match(asked.data.content, /voting for \*\*Agility/);
  assert.deepEqual(await counts(poll.id), [1, 0, 1], 'asking changes nothing');
  const undone = await tap(asked.data.components[0].components[0].custom_id, '1001');
  assert.equal(undone.type, 7, 'the private reply is rewritten');
  assert.deepEqual(undone.data.components, []);
  assert.deepEqual(await counts(poll.id), [0, 0, 0], 'taken back');
  assert.match((await tap(`pvc:${poll.id}`, '1001')).data.content, /haven’t voted/);
});

test('two presses at once leave one vote', async () => {
  await member('1002');
  const poll = await start();
  await Promise.all([press(poll.id, '1', '1002'), press(poll.id, '2', '1002')]);
  assert.equal((await counts(poll.id))[2], 1);
  assert.equal((await db.select().from(s.clanPollVotes).where(eq(s.clanPollVotes.pollId, poll.id))).length, 1);
});

test('someone not linked is told so and not counted; linking later counts them once', async () => {
  const poll = await start();
  assert.match((await press(poll.id, '1', '1003')).content, /can’t match this Discord account/);
  assert.deepEqual(await counts(poll.id), [0, 0, 0]);
  const row = (await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) }))!;
  const before = await lib.pollVoters(row);
  assert.deepEqual(before.voters.map((v) => [v.name, v.counts, v.options]), [['Lurker', false, ['1']]]);
  await member('1003');
  const closed = await lib.closePoll(poll.id, clanId);
  assert.equal(closed?.status, 'closed');
  assert.deepEqual(JSON.parse(closed!.result!).chosen, ['1']);
  assert.deepEqual(await counts(poll.id), [1, 0, 1]);
});

test('a login nobody linked counts by its server name: once per character, and not once somebody signs in for it', async () => {
  const [pl] = await db.insert(s.players).values({ displayName: 'Lurker' }).returning();
  const [acc] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: 'Lurker', rsnNormalized: 'lurker' }).returning();
  await db.insert(s.clanMemberships).values({ clanId, accountId: acc.id, kind: 'member' });
  const as = async (poll: number, option: string, id: string, nick: string | null, username = 'x') =>
    ((await lib.handlePollButton({ type: 3, guild_id: GUILD, member: { nick, user: { id, username } }, data: { custom_id: `pv:${poll}:${option}` } } as never)) as { data: { content: string } }).data.content;
  const poll = await start();
  const row = (await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) }))!;
  assert.match(await as(poll.id, '1', '1070', null, 'LURKER'), /Counted as \*\*Lurker\*\*/);
  assert.deepEqual(await counts(poll.id), [1, 0, 1]);
  // They change it, still one vote; a second login using the name adds none.
  await as(poll.id, '2', '1070', 'lurker');
  assert.match(await as(poll.id, '1', '1071', 'Lurker'), /can’t match/);
  assert.match(await as(poll.id, '1', '1072', 'Somebody'), /can’t match/);
  assert.deepEqual(await counts(poll.id), [0, 1, 1]);
  const { voters } = await lib.pollVoters(row);
  assert.deepEqual(voters.filter((v) => v.counts).map((v) => [v.name, v.byName, v.options]), [['Lurker', true, ['2']]]);

  // One cast before names were matched: the tick finds the character.
  const old = await start();
  await db.insert(s.clanPollVotes).values({ pollId: old.id, voterKey: 'd:1073', optionId: '1', source: 'discord' });
  assert.deepEqual(await counts(old.id), [0, 0, 0]);
  await lib.pollTick();
  assert.deepEqual(await counts(old.id), [1, 0, 1]);

  // Whoever signs in for the character speaks for it from then on.
  await db.insert(s.users).values({ displayName: 'Real', playerId: pl.id, discordId: '1079' });
  assert.deepEqual(await counts(old.id), [0, 0, 0]);
  for (const id of [poll.id, old.id]) await lib.cancelPoll(id, clanId);
});

test('closing edits the message: the winner shows and the buttons go; later presses are refused', async () => {
  const m = await member('1004');
  const poll = await start();
  const row = (await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) }))!;
  await lib.setSiteVote(row, m.playerId, ['2']);
  calls.length = 0;
  await lib.closePoll(poll.id, clanId);
  const edit = calls.filter((c) => c.method === 'PATCH').at(-1)!;
  assert.equal(edit.path, '/channels/55/messages/777');
  assert.deepEqual([edit.body!.flags, edit.body!.embeds, edit.body!.content], [32768, [], null], 'a message posted as an embed takes the new layout');
  assert.ok(!JSON.stringify(edit.body).includes('custom_id'));
  assert.match(JSON.stringify(edit.body), /Mining won\./);
  assert.match((await press(poll.id, '1', '1004')).content, /has closed/);
  assert.equal(await lib.setSiteVote(row, m.playerId, ['1']), false);
});

test('who voted: names, where, and how many could have', async () => {
  const a = await member('1005');
  const b = await member(null);
  const poll = await start();
  const row = (await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) }))!;
  await press(poll.id, '1', '1005');
  await lib.setSiteVote(row, b.playerId, ['2']);
  const { voters, members } = await lib.pollVoters(row);
  assert.deepEqual(voters.map((v) => [v.name, v.via, v.counts, v.options]), [[b.rsn, 'site', true, ['2']], [a.rsn, 'discord', true, ['1']]]);
  assert.ok(members >= 2);
});

test('a press from another server does nothing; a clan on its own bot keeps the native poll', async () => {
  const poll = await start();
  assert.match((await press(poll.id, '1', '1001', '123')).content, /gone/);
  await settings.setSetting(clanId, 'discord_bot_token', 'their-own');
  calls.length = 0;
  const native = await start();
  const row = await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, native.id) });
  assert.equal(row?.discordButtons, false);
  assert.ok(calls.find((c) => c.method === 'POST')?.body?.poll);
});

test('a Boss Rush voted for runs again with its rules; its prizes only when a treasurer started the poll', async () => {
  const { serializeHunt, parseHunt } = await import('../src/lib/itemHunt.ts');
  const { runChoices, resolveOptions } = lib;
  const hunt = serializeHunt({ v: 2, target: 'items', items: [{ id: 22477, name: 'Avernic defender hilt', sources: [], count: 'drops', points: 25, bounty: [5_000_000] }], petGroup: null, rule: 'points', ends: { on: 'date' }, confirm: 'staff', killsOf: 'theatreOfBlood', xpSkill: null } as never);
  const row = { type: 'hunt', metric: 'Avernic defender hilt', startDate: '2026-01-01T00:00:00Z', endDate: '2026-01-08T00:00:00Z', status: 'completed', hunt, entryFee: 1_000_000 };
  const [other] = await db.insert(s.hosts).values({ slug: 'othclan', name: 'Other', kind: 'clan', plan: 'free' }).returning();
  const [mine] = await db.insert(s.weeklyCompetitions).values({ ...row, clanId, title: 'Raid rush' }).returning();
  const [theirs] = await db.insert(s.weeklyCompetitions).values({ ...row, clanId: other.id, title: 'Not yours' }).returning();
  const [versus] = await db.insert(s.weeklyCompetitions).values({ ...row, clanId, title: 'Against others', mode: 'clans' }).returning();
  assert.deepEqual((await runChoices(clanId)).map((r) => r.title), ['Raid rush']);

  const asked = [mine, theirs, versus].map((c) => ({ type: 'run', metric: String(c.id), label: 'Made up' }));
  const plain = [{ type: 'efficiency', metric: 'ehb', label: '' }, { type: 'boss', metric: 'vorkath,zulrah', label: '' }];
  const options = await resolveOptions(clanId, [...asked, ...plain]);
  assert.deepEqual(options.map((o) => o.label ?? o.metric), ['Raid rush', 'ehb', 'vorkath,zulrah']);

  for (const copyMoney of [false, true]) {
    const poll = await start({ options: await resolveOptions(clanId, asked.concat(plain), undefined, () => copyMoney), copyMoney, channelId: null, lengthDays: 5 });
    const made = await lib.makeFromPoll(poll.id, clanId, ['1', '2', '3'], 'staff');
    const rows = await Promise.all(made!.map((id) => db.query.weeklyCompetitions.findFirst({ where: eq(s.weeklyCompetitions.id, id) })));
    assert.deepEqual(rows.map((r) => [r!.type, r!.title, r!.status]), [
      ['hunt', 'Raid rush', 'upcoming'],
      ['efficiency', 'Efficiency: Hours bossed', 'upcoming'],
      ['boss', 'BOTW: Vorkath + Zulrah', 'upcoming'],
    ]);
    const [rush, ehb] = rows;
    assert.equal(Date.parse(rush!.endDate) - Date.parse(rush!.startDate), 5 * 86_400_000);
    assert.equal(rush!.endDate, ehb!.startDate);
    const item = parseHunt(rush!.hunt)!.items[0];
    assert.equal(item.points, 25);
    assert.deepEqual([item.bounty, rush!.entryFee], copyMoney ? [[5_000_000], 1_000_000] : [undefined, null]);
  }
});

test('staff picking for a winner get prizes only from the list a treasurer saved', async () => {
  const { WINNERS_PICK_KEY } = await import('../src/lib/clanPolls.ts');
  const row = { clanId, type: 'hunt', metric: 'x', startDate: '2026-01-01T00:00:00Z', endDate: '2026-01-08T00:00:00Z', status: 'completed', entryFee: 2_000_000 };
  const { serializeHunt } = await import('../src/lib/itemHunt.ts');
  const hunt = serializeHunt({ v: 2, target: 'items', items: [{ id: 22477, name: 'Avernic defender hilt', sources: [], count: 'drops', points: 5 }], petGroup: null, rule: 'points', ends: { on: 'date' }, confirm: 'staff', killsOf: null, xpSkill: null } as never);
  const [listed] = await db.insert(s.weeklyCompetitions).values({ ...row, hunt, title: 'On the list' }).returning();
  const [swapped] = await db.insert(s.weeklyCompetitions).values({ ...row, hunt, title: 'Swapped in' }).returning();
  const feeOf = async (pick: number, cfgMoney: boolean) => {
    await settings.setSetting(clanId, WINNERS_PICK_KEY, JSON.stringify({ on: true, copyMoney: cfgMoney, pool: [{ type: 'run', metric: String(listed.id), label: 'On the list' }] }));
    const poll = await start({ copyMoney: true, channelId: null });
    await db.update(s.clanPolls).set({ status: 'picking', kind: 'winners_pick', make: 'auto' }).where(eq(s.clanPolls.id, poll.id));
    await lib.finishPicking(poll.id, clanId, Date.now(), [{ type: 'run', metric: String(pick), money: true } as never]);
    const done = (await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) }))!;
    const [id] = JSON.parse(done.result!).made as number[];
    return (await db.query.weeklyCompetitions.findFirst({ where: eq(s.weeklyCompetitions.id, id) }))!.entryFee;
  };
  assert.equal(await feeOf(listed.id, true), 2_000_000);
  assert.equal(await feeOf(swapped.id, true), null, 'not on the approved list');
  assert.equal(await feeOf(listed.id, false), null, 'a moderator saved the list since');
});

test('an option whose competition was deleted goes back to staff', async () => {
  const [c] = await db.insert(s.weeklyCompetitions).values({ clanId, type: 'hunt', metric: 'x', title: 'Gone soon', startDate: '2026-01-01T00:00:00Z', endDate: '2026-01-08T00:00:00Z', status: 'completed' }).returning();
  const poll = await start({ options: await lib.resolveOptions(clanId, [{ type: 'run', metric: String(c.id) }, { type: 'skill', metric: 'mining' }]), channelId: null });
  await db.delete(s.weeklyCompetitions).where(eq(s.weeklyCompetitions.id, c.id));
  assert.equal(await lib.makeFromPoll(poll.id, clanId, ['1'], 'vote'), null);
  assert.equal((await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) }))!.status, 'closed');
});

test('a Boss Rush and an item hunt set up in the poll become those events, with the poll\'s own settings', async () => {
  const { DEFAULT_HUNT, huntPayload, huntFormRow } = await import('../src/lib/huntForm.ts');
  const { DEFAULT_SETUP, cleanPollSetup, optionLabel, optionDetail } = await import('../src/lib/clanPolls.ts');
  const { parseHunt } = await import('../src/lib/itemHunt.ts');
  const { parseWeeklyPrizes } = await import('../src/lib/weeklyPrizes.ts');
  const rush = huntPayload({ ...DEFAULT_HUNT, rule: 'rush', rush: { ...DEFAULT_HUNT.rush, targets: ['Theatre of Blood: Hard Mode', 'Tombs of Amascut: Expert Mode'], kcPoints: 3 } });
  const row = { ...huntFormRow({ id: 22477, name: 'Avernic defender hilt', sources: ['Theatre of Blood'] }), bounty: [5_000_000] };
  const hunt = huntPayload({ ...DEFAULT_HUNT, items: [row] });
  const raw = [
    { type: 'hunt', metric: 'hrush', name: 'Hard raids', hunt: rush, setup: { hours: 36, prizes: [9_000_000] } },
    { type: 'hunt', metric: 'hhunt', hunt },
    { type: 'boss', metric: 'vorkath' },
  ];

  // A moderator is told, not quietly cut short; a broken one is refused in the event form's words.
  assert.match((lib.checkHuntOptions(raw, false) as { error: string }).error, /treasurer or admin can set prizes/);
  assert.match((lib.checkHuntOptions([raw[1]], false) as { error: string }).error, /bounty/);
  assert.equal(lib.checkHuntOptions([{ type: 'hunt', metric: 'hempty', hunt: huntPayload(DEFAULT_HUNT) }], true).ok, false);

  const checked = lib.checkHuntOptions(raw, true);
  assert.ok(checked.ok);
  const options = await lib.resolveOptions(clanId, checked.options, undefined, () => true);
  assert.deepEqual(options.map(optionLabel), ['Hard raids', 'Item hunt: Avernic defender hilt', 'Vorkath']);
  assert.match(optionDetail(options[0])!, /Runs 36 hours$/);

  const setup = cleanPollSetup({ ...DEFAULT_SETUP, hours: 60, prizes: [4_000_000, 1_000_000], signup: true, entryFee: 500_000, includeGuests: true, postOnStart: false });
  const poll = await start({ options, setup, copyMoney: true, channelId: null });
  const view = await lib.pollView((await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) }))!, null);
  assert.equal(view.runs, '2 days and 12 hours');
  assert.ok(!('hunt' in view.options[0]) && !('money' in view.options[0]), 'members get names and votes, not the rules object');

  const made = (await lib.makeFromPoll(poll.id, clanId, ['1', '2', '3'], 'staff'))!;
  const [a, b, c] = await Promise.all(made.map(async (id) => (await db.query.weeklyCompetitions.findFirst({ where: eq(s.weeklyCompetitions.id, id) }))!));
  assert.deepEqual([a.type, a.title, b.title, c.type, c.metric], ['hunt', 'Hard raids', 'Item hunt: Avernic defender hilt', 'boss', 'vorkath']);
  const rules = parseHunt(a.hunt)!;
  assert.deepEqual([rules.rule, rules.rush!.kcPoints, rules.rush!.targets.length], ['rush', 3, 2]);
  assert.deepEqual(parseHunt(b.hunt)!.items[0].bounty, [5_000_000]);
  const hours = (x: typeof a) => (Date.parse(x.endDate) - Date.parse(x.startDate)) / 3_600_000;
  assert.deepEqual([hours(a), hours(b), hours(c), a.endDate === b.startDate], [36, 60, 60, true]);
  const gp = (x: typeof a) => parseWeeklyPrizes(x.prizes).places.map((p) => p.gp);
  assert.deepEqual([gp(a), gp(b)], [[9_000_000], [4_000_000, 1_000_000]]);
  assert.deepEqual([b.selfSignup, b.hostEntrants, b.entryFee, b.includeGuests], [true, 'selected', 500_000, 0]);
  assert.deepEqual([b.postOnStart, b.postOnEnd], [false, true]);

  // Without the treasurer's approval the same options carry no gp at all.
  const bare = await lib.resolveOptions(clanId, checked.options);
  assert.ok(!JSON.stringify(bare).includes('5000000') && !JSON.stringify(bare).includes('9000000') && !JSON.stringify(bare).includes('"money"'));
});

test('a moderator who rewrites an option on the approved list does not get its prizes', async () => {
  const { WINNERS_PICK_KEY } = await import('../src/lib/clanPolls.ts');
  const { DEFAULT_HUNT, huntPayload } = await import('../src/lib/huntForm.ts');
  const { parseHunt } = await import('../src/lib/itemHunt.ts');
  const { parseWeeklyPrizes } = await import('../src/lib/weeklyPrizes.ts');
  const rushOn = (boss: string) => huntPayload({ ...DEFAULT_HUNT, rule: 'rush', rush: { ...DEFAULT_HUNT.rush, targets: [boss] } });
  const listed = lib.checkHuntOptions([{ type: 'hunt', metric: 'hlisted', hunt: rushOn('Zulrah'), setup: { prizes: [9_000_000] } }], true);
  assert.ok(listed.ok);
  await settings.setSetting(clanId, WINNERS_PICK_KEY, JSON.stringify({ on: true, copyMoney: true, pool: await lib.resolveOptions(clanId, listed.options, undefined, () => true) }));
  const madeFrom = async (pick: object, money: boolean) => {
    const poll = await start({ copyMoney: true, channelId: null });
    await db.update(s.clanPolls).set({ status: 'picking', kind: 'winners_pick', make: 'auto' }).where(eq(s.clanPolls.id, poll.id));
    const checked = lib.checkHuntOptions([pick], money);
    const picks = 'hunt' in pick ? (checked as { options: unknown[] }).options : [pick];
    await lib.finishPicking(poll.id, clanId, Date.now(), picks as never, money);
    const done = (await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) }))!;
    const [id] = JSON.parse(done.result!).made as number[];
    const c = (await db.query.weeklyCompetitions.findFirst({ where: eq(s.weeklyCompetitions.id, id) }))!;
    return [parseHunt(c.hunt)!.rush!.targets[0], parseWeeklyPrizes(c.prizes).places.map((x) => x.gp)];
  };
  const key = { type: 'hunt', metric: 'hlisted' };
  assert.deepEqual(await madeFrom(key, false), ['Zulrah', [9_000_000]], 'as the treasurer saved it');
  assert.deepEqual(await madeFrom({ ...key, hunt: rushOn('Vorkath') }, false), ['Vorkath', []], 'their rules, no prizes');
  assert.deepEqual(await madeFrom({ ...key, hunt: rushOn('Vorkath'), setup: { prizes: [1_000_000] } }, true), ['Vorkath', [1_000_000]], 'a treasurer writes their own');
});

test('a vote from Discord or the site tells the clan\'s members, once for a burst, and nobody else', async () => {
  const pg = await pool.connect();
  const heard: { k: string; p: number[] }[] = [];
  pg.on('notification', (n) => { const m = JSON.parse(n.payload!); if (m.k === 'poll') heard.push(m); });
  await pg.query('listen anvil_push');
  try {
    const { playerId } = await member('5001');
    const outsider = await member('5002', false);
    const idOf = async (p: number) => (await db.query.users.findFirst({ where: eq(s.users.playerId, p) }))!.id;
    const poll = await start();
    await press(poll.id, '1', '5001');
    await lib.setSiteVote(poll, playerId, ['2']);
    const until = Date.now() + 5_000;
    while (!heard.length && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    assert.ok(heard.length >= 1 && heard.length <= 2, `${heard.length} messages for three changes`);
    assert.ok(heard[0].p.includes(await idOf(playerId)));
    assert.ok(!heard[0].p.includes(await idOf(outsider.playerId)));
  } finally {
    pg.release(true);
  }
});

test('the winner picks in Discord: mentioned, only them, and the vote is a new message', async () => {
  await settings.setSetting(clanId, 'discord_bot_token', null); // an earlier test put the clan on its own bot
  const [winner, other] = [await member('4001'), await member('4002')];
  const [comp] = await db.insert(s.weeklyCompetitions).values({ clanId, type: 'boss', metric: 'zulrah', title: 'Boss week', status: 'completed', startDate: '2026-12-01T00:00:00.000Z', endDate: '2099-12-08T00:00:00.000Z', resultsPostedAt: '2026-12-08T00:10:00.000Z' }).returning();
  const [acct] = await db.select().from(s.accounts).where(eq(s.accounts.rsn, winner.rsn));
  await settings.setSetting(clanId, 'winners_pick', JSON.stringify({ on: true, pickers: 1, maxPicks: 2, channelId: '55', since: '2026-12-01T00:00:00.000Z', pool: [{ type: 'boss', metric: 'vorkath' }, { type: 'boss', metric: 'zulrah' }, { type: 'boss', metric: 'cerberus' }] }));
  const [poll] = await db.insert(s.clanPolls).values({ clanId, kind: 'winners_pick', status: 'picking', question: 'Next?', options: '[]', channelId: '55', make: 'ask', resultMode: 'winner', topN: 1, sourceCompetitionId: comp.id, pickers: JSON.stringify([winner.playerId]), pickBy: new Date(Date.now() + 3_600_000).toISOString(), maxPicks: 2, pollHours: 24, messageId: '600', discordButtons: true } as never).returning();
  assert.ok(acct);

  assert.match((await tap(`wpo:${poll.id}`, '4002')).data.content, /Only the winner picks/);
  assert.match((await tap(`wpo:${poll.id}`, '4001', '900000000000000009')).data.content, /gone/);
  // Gone from the clan since winning: the button and the site both say no, and coming back opens it again.
  const seats = and(eq(s.clanMemberships.clanId, clanId), eq(s.clanMemberships.accountId, acct.id));
  await db.update(s.clanMemberships).set({ leftAt: '2026-12-09T00:00:00.000Z' }).where(seats);
  assert.match((await tap(`wpo:${poll.id}`, '4001')).data.content, /in the clan/);
  assert.equal((await lib.setPicks(poll, winner.playerId, [{ type: 'boss', metric: 'zulrah' }])).ok, false);
  await db.update(s.clanMemberships).set({ leftAt: null }).where(seats);
  const opened = await tap(`wpo:${poll.id}`, '4001');
  assert.equal(opened.data.flags, 64);
  const menuId = opened.data.components[0].components[0].custom_id;
  const chosen = (await lib.handlePollButton({ type: 3, guild_id: GUILD, member: { user: { id: '4001' } }, data: { custom_id: menuId, values: ['0', '2'] } } as never)) as typeof opened;
  assert.equal(chosen.type, 7);
  assert.match(chosen.data.content, /Vorkath\*\* and \*\*Cerberus/);
  // Nothing is stored until it is settled, and a changed list starts over.
  assert.equal((await lib.picksOf(poll.id, winner.playerId)).length, 0);
  assert.match((await tap(`wpd:${poll.id}:zzz:0-2`, '4001')).data.content, /changed the list/);

  calls.length = 0;
  const settle = chosen.data.components.flatMap((c) => c.components).find((c) => c.custom_id.startsWith('wpd'))!.custom_id;
  assert.match((await tap(settle, '4001')).data.content, /Done/);
  let row = null as typeof poll | null;
  for (let i = 0; i < 100 && row?.messageId !== '777'; i++) {
    await new Promise((r) => setTimeout(r, 100));
    row = (await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) })) ?? null;
  }
  assert.deepEqual([row!.status, row!.messageId, row!.discordButtons], ['open', '777', true]);
  const old = calls.find((c) => c.method === 'PATCH' && c.path.endsWith('/messages/600'))!;
  assert.match(JSON.stringify(old.body), /Picked: Vorkath, Cerberus\. The vote is open/);
  assert.equal(calls.filter((c) => c.method === 'POST' && c.path === '/channels/55/messages').length, 1);
  assert.match((await tap(`wpo:${poll.id}`, '4001')).data.content, /already/);
  assert.ok(other);
});

const weekly = async (over: Record<string, unknown>) => (await db.insert(s.weeklyCompetitions).values({ clanId, type: 'skill', metric: 'mining', title: 'SOTW: Mining', startDate: '2026-01-01T00:00:00Z', endDate: '2026-01-08T00:00:00Z', ...over } as never).returning())[0];
const reread = (id: number) => db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, id) }).then((r) => r!);

test('editing a running poll keeps every vote, changes kills to waves, and what wins follows', async () => {
  const t = await weekly({ postOnEnd: false, prizes: JSON.stringify({ places: [{ gp: 7_000_000 }], payZeroGain: false }) });
  const m = await member('7101');
  const poll = await start({ options: [{ id: '1', type: 'boss', metric: 'doomOfMokhaiotl' }, { id: '2', type: 'boss', metric: 'nex' }] as never, templateCompetitionId: t.id, copyMoney: true, lengthDays: 5 });
  await lib.setSiteVote(await reread(poll.id), m.playerId, ['1']);
  const setup = await lib.currentSetup(await reread(poll.id));
  assert.equal(setup.hours, 120, 'its own length');
  assert.deepEqual([setup.postOnStart, setup.postOnEnd], [true, false], 'which posts go out, as the earlier one had it');
  assert.deepEqual(setup.prizes, [7_000_000], 'and what it would have copied');

  const waves = { id: '1', type: 'skill', metric: 'agility', setup: { runCount: { by: 'waves' }, hours: 48 } };
  const refused = await lib.editPoll(await reread(poll.id), { setup: { ...setup, prizes: [900_000_000] } }, false);
  assert.equal(refused.ok, false, 'a moderator can’t change prizes');
  assert.equal((await lib.editPoll(await reread(poll.id), { options: [{ id: '1', setup: { prizes: [1] } }], setup }, false)).ok, false, 'an option’s own neither');
  calls.length = 0;
  assert.deepEqual(await lib.editPoll(await reread(poll.id), { options: [waves, { id: '9', type: 'boss', metric: 'zulrah' }], setup: { ...setup, teams: ['Red', 'Blue'] } }, false), { ok: true });
  assert.ok(calls.some((c) => c.method === 'PATCH'), 'the Discord message follows');
  assert.deepEqual(await counts(poll.id), [1, 0, 1], 'the vote is still there');
  await lib.closePoll(poll.id, clanId);
  await lib.makeFromPoll(poll.id, clanId, ['1'], 'staff');
  const made = lib.parseResult((await reread(poll.id)).result).made!;
  const comp = (await db.query.weeklyCompetitions.findFirst({ where: eq(s.weeklyCompetitions.id, made[0]) }))!;
  assert.equal(comp.metric, 'doomOfMokhaiotl', 'what it counts can’t be swapped');
  assert.match(comp.runCount ?? '', /waves/);
  assert.equal(Date.parse(comp.endDate) - Date.parse(comp.startDate), 48 * 3_600_000);
  assert.match(comp.prizes ?? '', /7000000/);
  assert.equal(comp.mode, 'teams');
  assert.equal((await db.select().from(s.weeklyCompetitionTeams).where(eq(s.weeklyCompetitionTeams.competitionId, comp.id))).length, 2);
  assert.equal((await lib.editPoll(await reread(poll.id), { setup }, true)).ok, false, 'not once it is set up');
});

test('taking turns: the last skill’s winner picks the next skill while the boss week runs, and it starts when that ends', async () => {
  const cp = await import('../src/lib/clanPolls.ts');
  await db.delete(s.clanPolls);
  await db.delete(s.weeklyCompetitions);
  const H = 3_600_000;
  const now = Date.now();
  const iso = (t: number) => new Date(t).toISOString();
  const [skillWinner, bossWinner] = [await member('7201'), await member('7202')];
  const won = async (c: { id: number }, rsn: string) => db.insert(s.weeklyParticipants).values({ competitionId: c.id, clanId, rsn, rsnNormalized: rsn.toLowerCase(), baselineValue: 0, currentValue: 50 } as never);
  const skill = await weekly({ status: 'completed', resultsPostedAt: iso(now - 50 * H), startDate: iso(now - 218 * H), endDate: iso(now - 50 * H) });
  await won(skill, skillWinner.rsn);
  const bossEnd = Math.ceil((now + 118 * H) / H) * H;
  const boss = await weekly({ type: 'boss', metric: 'nex', title: 'BOTW: Nex', status: 'active', startDate: iso(now - 50 * H), endDate: iso(bossEnd) });
  await won(boss, bossWinner.rsn);
  await settings.setSetting(clanId, cp.WINNERS_PICK_KEY, JSON.stringify({ on: true, order: 'cycle', cycle: ['skill', 'boss'], maxPicks: 1, pool: [{ type: 'boss', metric: 'zulrah' }], setups: { skill: { hours: 72, prizes: [3_000_000] } } }));

  await lib.pollTick(now);
  const [round] = await db.select().from(s.clanPolls);
  assert.equal(round.status, 'picking');
  assert.deepEqual(lib.parsePickers(round.pickers), [skillWinner.playerId]);
  assert.equal((await lib.setPicks(round, bossWinner.playerId, [{ type: 'skill', metric: 'agility' }])).ok, false, 'not the boss winner’s turn');
  assert.equal((await lib.setPicks(round, skillWinner.playerId, [{ type: 'boss', metric: 'zulrah' }])).ok, false, 'a skill round takes no boss');
  assert.equal((await lib.setPicks(round, skillWinner.playerId, [{ type: 'skill', metric: 'agility' }])).ok, true);
  const next = (await db.query.weeklyCompetitions.findFirst({ where: and(eq(s.weeklyCompetitions.clanId, clanId), eq(s.weeklyCompetitions.metric, 'agility')) }))!;
  assert.equal(Date.parse(next.startDate), bossEnd, 'as the boss week ends');
  assert.equal(Date.parse(next.endDate) - Date.parse(next.startDate), 72 * H, 'staff’s length');
  assert.match(next.prizes ?? '', /3000000/, 'and staff’s prizes');

  await lib.pollTick(now + H);
  assert.equal((await db.select().from(s.clanPolls)).length, 1, 'one ahead is enough');

  await db.update(s.weeklyCompetitions).set({ status: 'completed', resultsPostedAt: iso(bossEnd) }).where(eq(s.weeklyCompetitions.id, boss.id));
  await lib.pollTick(bossEnd + H);
  const rounds = await db.select().from(s.clanPolls).orderBy(s.clanPolls.id);
  assert.equal(rounds.length, 2);
  assert.deepEqual(lib.parsePickers(rounds[1].pickers), [bossWinner.playerId], 'now the boss winner, for the next boss');
  assert.equal(lib.parseResult(rounds[1].result).kind, 'boss');
  await lib.cancelPoll(rounds[1].id, clanId);
  await lib.pollTick(bossEnd + 2 * H);
  assert.equal((await db.select().from(s.clanPolls)).length, 2, 'a round staff cancelled isn’t started again at once');
});
