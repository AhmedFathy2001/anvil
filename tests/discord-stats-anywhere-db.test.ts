// /stats on anyone, anywhere: a DM, a server no clan claimed, a name off this clan's roster, a name
// Anvil has never seen. Holds the two promises that matter: a character the site hides is answered
// exactly like an unknown one, and nothing ties a public character to its owner's others.
//
// Run: npx tsx --test tests/discord-stats-anywhere-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { addHosts } from './helpers/hosts.ts';

const DB = useTestDatabase('discord-stats-anywhere');
const GUILD = 'guild-home';
const ME = '111111111111111111';
const STRANGER = '222222222222222222';

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let C: typeof import('../src/lib/discordCommands.ts');
let P: typeof import('../src/lib/discordPublicStats.ts');
let en: typeof import('../src/lib/discordI18n/en.ts').en;

type Embed = { title?: string; url?: string; description?: string; author?: { name?: string }; fields?: { name: string; value: string }[] };
type Res = { type: number; data?: { content?: string; flags?: number; embeds?: Embed[]; components?: { components: { custom_id?: string }[] }[]; choices?: { name: string; value: string }[] } };

const SNAPSHOT = {
  skills: { overall: { rank: 1, level: 1500, xp: 50_000_000 }, attack: { rank: 1, level: 80, xp: 2_000_000 }, slayer: { rank: 1, level: 85, xp: 3_300_000 } },
  bosses: { zulrah: { rank: 1, score: 321 } },
  activities: {},
};

function ask(sub: string, player: string | null, extra: Record<string, unknown> = {}) {
  const user = { id: ME, username: 'me' };
  return {
    id: 'i', type: 2, application_id: 'a', token: 't', locale: 'en-US', context: 1, user,
    data: { id: 'd', name: 'stats', options: [{ name: sub, type: 1, options: player ? [{ name: 'player', type: 3, value: player }] : [] }] },
    ...extra,
  };
}
const run = async (i: unknown) => (await C.handleCommand(i as never)) as Res;
const whole = (r: Res) => JSON.stringify(r.data).replace(/"timestamp":"[^"]*"/g, '');

before(async () => {
  await resetDatabase(DB);
  const { db, pool: p, schema: s } = await loadDb();
  pool = p;
  C = await import('../src/lib/discordCommands.ts');
  P = await import('../src/lib/discordPublicStats.ts');
  ({ en } = await import('../src/lib/discordI18n/en.ts'));

  const now = new Date().toISOString();
  const [clan] = await addHosts({ slug: 'home', name: 'Home Clan', inGameName: 'Home' });
  await db.insert(s.settings).values([
    { clanId: clan.id, key: 'discord_guild_id', value: GUILD },
    { clanId: clan.id, key: 'discord_guild_verified_id', value: GUILD },
  ]);
  const person = async (name: string, banned = false) => (await db.insert(s.players).values({ displayName: name, banned }).returning())[0].id;
  const account = async (playerId: number, rsn: string, o: { claimed?: boolean; primary?: boolean } = {}) => {
    const [a] = await db
      .insert(s.accounts)
      .values({
        playerId, rsn, rsnNormalized: rsn.toLowerCase(), isPrimary: o.primary ? 1 : 0,
        claimedAt: o.claimed === false ? null : now, statsOverallXp: 50_000_000,
      })
      .returning();
    // Read off the hiscores, never pushed by the plugin (no live_stats_at): still has stats to show.
    await db.insert(s.accountStatSnapshots).values({ accountId: a.id, snapshot: JSON.stringify(SNAPSHOT) });
    return a.id;
  };
  const me = await person('Me');
  await db.insert(s.users).values({ displayName: 'Me', discordId: ME, playerId: me });
  const main = await account(me, 'Main Char', { primary: true });
  await account(me, 'Secret Alt');
  await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: main, kind: 'member', source: 'roster' });
  await db.insert(s.memberClog).values({ accountId: main, obtained: 700, total: 1500, syncedAt: now } as never);

  const other = await account(await person('Other'), 'Far Player', { primary: true });
  await db.insert(s.memberClog).values({ accountId: other, obtained: 900, total: 1500, syncedAt: now } as never);
  const fresh = await account(await person('Fresh'), 'Just Joined', { primary: true });
  await db.delete(s.accountStatSnapshots).where(eq(s.accountStatSnapshots.accountId, fresh));
  await account(await person('Banned', true), 'Hidden One', { primary: true });
  await account(await person('Unclaimed'), 'Hidden Two', { claimed: false });

  // Hiscores answers, already cached, so nothing here calls out.
  await db.insert(s.publicHiscoresCache).values(
    ['Hidden One', 'Hidden Two', 'Never Seen', 'Just Joined'].map((rsn) => ({ rsnKey: rsn.toLowerCase(), rsn, outcome: 'value', body: JSON.stringify(SNAPSHOT), fetchedAt: now })),
  );
  await db.insert(s.publicHiscoresCache).values({ rsnKey: 'no such guy', rsn: 'No Such Guy', outcome: 'unranked', body: null, fetchedAt: now });
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('in a DM, blank is your own main, kept in the chat and with no share button', async () => {
  const r = await run(ask('profile', null));
  assert.match(r.data!.embeds![0].title!, /Main Char/);
  assert.equal(r.data!.embeds![0].author!.name, 'Anvil');
  assert.equal(r.data!.flags, undefined);
  assert.equal(r.data!.components, undefined);
  assert.doesNotMatch(whole(r), /Secret Alt|Home Clan/);
});

test('in a DM, anyone Anvil tracks answers in full', async () => {
  const r = await run(ask('clog', 'far player'));
  assert.match(r.data!.embeds![0].title!, /Far Player/);
  assert.match(whole(r), /900\/1500/);
  for (const sub of ['profile', 'levels', 'efficiency']) assert.match((await run(ask(sub, 'Far Player'))).data!.embeds![0].title!, /Far Player/);
});

test('a hidden character reads exactly like a name Anvil has never seen', async () => {
  for (const sub of ['profile', 'levels', 'efficiency', 'clog', 'pbs', 'luck']) {
    const unknown = whole(await run(ask(sub, 'Never Seen')));
    for (const hidden of ['Hidden One', 'Hidden Two']) {
      assert.equal(whole(await run(ask(sub, hidden))).replaceAll(hidden, 'Never Seen'), unknown, `${sub} ${hidden}`);
    }
  }
  assert.match(whole(await run(ask('profile', 'Never Seen'))), /Zulrah: \*\*321\*\*/);
});

test('on Anvil but not read yet: the hiscores answer meanwhile', async () => {
  assert.match(whole(await run(ask('profile', 'Just Joined'))), /Zulrah: \*\*321\*\*/);
});

test('names that are not there, and things that are not names', async () => {
  assert.equal((await run(ask('profile', 'No Such Guy'))).data!.content, en.stats.notOnHiscores.replace('{who}', 'No Such Guy'));
  const bad = await run(ask('profile', '@everyone <b>hello</b>'));
  assert.equal(bad.data!.content, en.stats.badName);
});

test('in the clan server: own people keep the clan answer, others get the public one, both private', async () => {
  const home = { guild_id: GUILD, context: 0, user: undefined, member: { user: { id: ME, username: 'me' } } };
  const mine = await run(ask('profile', null, home));
  assert.equal(mine.data!.embeds![0].author!.name, 'Home Clan');
  assert.match(mine.data!.embeds![0].description!, /#1 of 1 in Home Clan/);
  const far = await run(ask('profile', 'Far Player', home));
  assert.equal(far.data!.embeds![0].author!.name, 'Anvil');
  assert.doesNotMatch(whole(far), /Home Clan/);
  assert.equal(far.data!.flags, 64);

  // Share posts the same public answer to the channel.
  const id = far.data!.components![0].components[0].custom_id!;
  const shared = (await C.handleComponent({ ...ask('profile', null, home), type: 3, data: { id: 'd', custom_id: id } } as never)) as Res;
  assert.match(shared.data!.embeds![0].title!, /Far Player/);
  assert.equal(shared.data!.flags, undefined);
});

test('between friends: private with a share button that works with no server', async () => {
  const r = await run(ask('profile', null, { context: 2 }));
  assert.equal(r.data!.flags, 64);
  const id = r.data!.components![0].components[0].custom_id!;
  const shared = (await C.handleComponent({ ...ask('profile', null, { context: 2 }), type: 3, data: { id: 'd', custom_id: id } } as never)) as Res;
  assert.match(shared.data!.embeds![0].title!, /Main Char/);
  assert.doesNotMatch(whole(shared), /Secret Alt/);
});

test('a server no clan claimed answers a stranger too, and points a blank ask at signing in', async () => {
  const away = { guild_id: 'guild-nobody', context: 0, user: undefined, member: { user: { id: STRANGER, username: 's' } } };
  assert.match((await run(ask('profile', 'Far Player', away))).data!.embeds![0].title!, /Far Player/);
  assert.match((await run(ask('profile', null, away))).data!.content!, /Sign in/);
  assert.equal((await run(ask('collectors', null, away))).data!.content, en.stats.needsClan);
});

test('the clan leaderboards in a DM are your own public clan', async () => {
  assert.match((await run(ask('collectors', null))).data!.embeds![0].title!, /Home Clan/);
});

test('the other commands still need a server', async () => {
  const r = await run({ ...ask('x', null), data: { id: 'd', name: 'coffer', options: [] } });
  assert.equal(r.data!.content, en.errors.dm);
});

test('the type-ahead: yours first, then anyone public, never a hidden name', async () => {
  const type = async (value: string) =>
    ((await C.handleAutocomplete({ ...ask('profile', null), type: 4, data: { id: 'd', name: 'stats', options: [{ name: 'profile', type: 1, options: [{ name: 'player', type: 3, value, focused: true }] }] } } as never)) as Res).data!.choices!;
  assert.deepEqual((await type('')).map((c) => c.name), ['Main Char (you)', 'Secret Alt (you)']);
  assert.deepEqual((await type('far')).map((c) => c.value), ['Far Player']);
  assert.deepEqual(await type('hidden'), []);
  assert.deepEqual(await type('%'), []);
});

test('one person cannot drain the hiscores budget', async () => {
  let calls = 0;
  const lookup = async () => { calls++; return { kind: 'unranked' as const }; };
  for (let i = 0; i < 40; i++) await P.untrackedStats({ t: en, sub: 'profile', name: 'Some Guy', discordId: 'spammer' }, lookup);
  assert.ok(calls <= 30, `${calls} lookups`); // 15 a minute; a run may straddle two windows
});
