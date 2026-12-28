// Boards belong to a host, and only a real clan is a clan (drizzle/0406): what each kind of host has,
// what goes when one goes, and that dropping the old clans columns lost nothing.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/hosts.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import pg from 'pg';

import { useTestDatabase, resetDatabase, migrateRest, dropDatabase, loadDb } from './helpers/testDb.ts';
import { addHosts, hostRow, setHost } from './helpers/hosts.ts';

const DB = useTestDatabase('hosts');
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let n = 0;

const one = async (q: string, params: unknown[] = []) => (await pool.query(q, params)).rows[0];
const character = async () => {
  const name = `char ${(n += 1)}`;
  const [person] = await db.insert(s.players).values({ displayName: name }).returning();
  const [account] = await db.insert(s.accounts).values({ playerId: person.id, rsn: name, rsnNormalized: name }).returning();
  return account;
};

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a clan host is a clan; no other host is', async () => {
  for (const kind of ['clan', 'creator', 'friends', 'goals']) {
    const [host] = await db.insert(s.hosts).values({ slug: `kind-${kind}`, name: kind, kind, plan: kind === 'creator' ? 'creator_free' : 'free' }).returning();
    const clan = await db.query.clans.findFirst({ where: eq(s.clans.id, host.id) });
    assert.equal(!!clan, kind === 'clan', kind);
  }
});

test('only a clan can have what only a clan has', async () => {
  const [host] = await db.insert(s.hosts).values({ slug: 'no-coffer', name: 'Goals', kind: 'goals' }).returning();
  await assert.rejects(pool.query(`insert into guide_categories (clan_id, key, label, created_at, updated_at) values ($1, 'x', 'x', 'now', 'now')`, [host.id]), /clan_details/);
  await db.insert(s.events).values({ clanId: host.id, name: 'Goals', boardSize: 25 });
});

test('deleting a clan takes its clan half, the board, the sign-ups and the seats', async () => {
  const [clan] = await addHosts({ slug: 'two', name: 'Two', inGameName: 'Two CC' });
  const account = await character();
  const [seat] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: account.id, kind: 'member', source: 'admin' }).returning();
  const [event] = await db.insert(s.events).values({ clanId: clan.id, name: 'Board', boardSize: 25 }).returning();
  // RESTRICT from the sign-up to the seat: this works only while events cascade before seats.
  await db.insert(s.eventSignups).values({ eventId: event.id, clanMemberId: seat.id });
  await db.delete(s.hosts).where(eq(s.hosts.id, clan.id));
  assert.equal(await db.query.clans.findFirst({ where: eq(s.clans.id, clan.id) }), undefined);
  assert.equal(await db.query.events.findFirst({ where: eq(s.events.id, event.id) }), undefined);
  assert.ok(await db.query.accounts.findFirst({ where: eq(s.accounts.id, account.id) }), 'the character stays');
});

test('two tabs make one goals host, and deleting the character takes it and its boards', async () => {
  const { ensureGoalsHost } = await import('../src/lib/goalBoards.ts');
  const account = await character();
  const [a, b] = await Promise.all([ensureGoalsHost(account.id, null), ensureGoalsHost(account.id, null)]);
  assert.equal(a.id, b.id);
  assert.equal((await one(`select count(*)::int as n from hosts where name = (select name from hosts where id = $1)`, [a.id])).n, 1, 'the loser took its host back');
  const [event] = await db.insert(s.events).values({ clanId: a.id, name: 'Goals', boardSize: 25 }).returning();
  await db.delete(s.accounts).where(eq(s.accounts.id, account.id));
  assert.equal(await db.query.hosts.findFirst({ where: eq(s.hosts.id, a.id) }), undefined);
  assert.equal(await db.query.events.findFirst({ where: eq(s.events.id, event.id) }), undefined);
});

test('updateHost writes each half to its own table, and refuses a column neither has', async () => {
  const [clan] = await addHosts({ slug: 'split', name: 'Split' });
  await setHost(clan.id, { plan: 'silver', fundPlan: 'silver', fundFunded: true });
  const row = await hostRow(clan.id);
  assert.deepEqual([row.plan, row.fundPlan, row.fundFunded], ['silver', 'silver', true]);
  await assert.rejects(setHost(clan.id, { nonsense: 1 } as never), /no such column/);
});

test('two clans cannot share an in-game name', async () => {
  await addHosts({ slug: 'real', name: 'Real', inGameName: 'Taken CC', ingameNameVerifiedAt: 'now' });
  await assert.rejects(addHosts({ slug: 'copy', name: 'Copy', inGameName: 'taken cc' }));
});

test('dropping the old columns keeps every host, what each has, and what goes when one goes', async () => {
  const UPGRADE = `${DB}_upgrade`;
  await resetDatabase(UPGRADE, '0407_host_names_not_unique');
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = `/${UPGRADE}`;
  const old = new pg.Client({ connectionString: url.toString() });
  await old.connect();
  try {
    const get = async (q: string, params: unknown[] = []) => (await old.query(q, params)).rows;
    const [{ id: player }] = await get(`insert into players (display_name) values ('P') returning id`);
    const [{ id: account }] = await get(`insert into accounts (player_id, rsn, rsn_normalized) values ($1, 'P', 'p') returning id`, [player]);
    const [{ id: user }] = await get(`insert into users (player_id, display_name) values ($1, 'P') returning id`, [player]);
    await get(`insert into clans (slug, name, in_game_name, recruiting, fund_plan, join_questions) values ('c', 'C', 'C CC', true, 'gold', '["Why?"]')`);
    // A goals host as the old bug left it: a clan's name in the old column.
    await get(`insert into clans (slug, name, kind, goals_account_id, goals_default_event_id, in_game_name) values ('g', 'G', 'goals', $1, 7, 'C CC')`, [account]);
    await get(`insert into clans (slug, name, kind, friends_owner_user_id) values ('f', 'F', 'friends', $1)`, [user]);
    const state = async () => ({
      hosts: await get(`select id, slug, name, kind, plan, status, created_at from hosts order by id`),
      clans: await get(`select * from clan_details order by host_id`),
      goals: await get(`select * from goals_hosts`),
      friends: await get(`select * from friends_hosts`),
    });
    const was = await state();
    assert.deepEqual([was.hosts.length, was.clans.length, was.goals.length, was.friends.length], [3, 1, 1, 1]);

    migrateRest(UPGRADE);

    assert.deepEqual(await state(), was);
    assert.deepEqual(await get(`select to_regclass('clans') as v`), [{ v: null }]);
    await get(`insert into hosts (slug, name) values ('new', 'New')`);
    assert.equal((await get(`select 1 from clan_details d join hosts h on h.id = d.host_id where h.slug = 'new'`)).length, 1);
    await get(`update clan_details set fund_plan = 'silver'`);
    // The character took its host along through the old column too; now only through goals_hosts.
    await get(`delete from accounts where id = $1`, [account]);
    assert.deepEqual(await get(`select slug from hosts where kind = 'goals'`), []);
  } finally {
    await old.end();
    await dropDatabase(UPGRADE);
  }
});
