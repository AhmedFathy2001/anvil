// One vote per person across the site and Discord's buttons (lib/clanPollsDb), against a real database with
// Discord itself stubbed: the latest vote stands wherever it was made, a login linked later doesn't count
// twice, a closed poll refuses, the message follows, and staff can read who voted for what.
//
// Run: npx tsx --test --test-concurrency=1 tests/clan-polls-db.test.ts   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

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
const press = async (pollId: number, optionId: string, discordId: string, guild = GUILD) => {
  const r = await lib.handlePollButton({ type: 3, guild_id: guild, member: { user: { id: discordId } }, data: { custom_id: `pv:${pollId}:${optionId}` } } as never);
  return (r as { data: { content: string; flags: number } }).data;
};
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
  const [c] = await db.insert(s.clans).values({ slug: 'pollclan', name: 'Poll Clan', kind: 'clan', plan: 'free' }).returning();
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
  assert.match(said.content, /voting for Mining/);
  assert.deepEqual(await counts(poll.id), [0, 1, 1], 'Discord moved the site vote');
  assert.deepEqual((await lib.pollView(row, m.playerId)).mine, ['2'], 'and the site shows it');
  await lib.setSiteVote(row, m.playerId, ['1']);
  assert.deepEqual(await counts(poll.id), [1, 0, 1], 'and back');
  await press(poll.id, '1', '1001');
  assert.deepEqual(await counts(poll.id), [0, 0, 0], 'pressed again: taken back');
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

test('closing edits the message: the winner shows and the buttons go; later presses are refused', async () => {
  const m = await member('1004');
  const poll = await start();
  const row = (await db.query.clanPolls.findFirst({ where: eq(s.clanPolls.id, poll.id) }))!;
  await lib.setSiteVote(row, m.playerId, ['2']);
  calls.length = 0;
  await lib.closePoll(poll.id, clanId);
  const edit = calls.filter((c) => c.method === 'PATCH').at(-1)!;
  assert.equal(edit.path, '/channels/55/messages/777');
  assert.deepEqual(edit.body!.components, []);
  assert.match((edit.body!.embeds as { description: string }[])[0].description, /Mining won\./);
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
