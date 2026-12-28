// Boards belong to a host, and only a real clan is a clan (drizzle/0406): what each kind of host has,
// what goes when one goes, and the bridge that keeps the previous release working while a deploy rolls.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/hosts.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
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

// ── The previous release, which knows one table called clans ─────────────────────────────────────────

test('the previous release: a clan it makes, edits and deletes', async () => {
  const { id } = await one(`insert into clans (slug, name, in_game_name, recruiting) values ('old', 'Old', 'Old CC', true) on conflict do nothing returning id`);
  let row = await hostRow(id);
  assert.deepEqual([row.inGameName, row.recruiting], ['Old CC', true]);
  assert.equal(await one(`insert into clans (slug, name) values ('old', 'Again') on conflict do nothing returning id`), undefined);
  await pool.query(`update clans set plan = 'gold', fund_plan = 'gold', ingame_name_verified_at = 'now' where id = $1`, [id]);
  row = await hostRow(id);
  assert.deepEqual([row.plan, row.fundPlan, row.ingameNameVerifiedAt], ['gold', 'gold', 'now']);
  // Either release sees what the other wrote.
  await setHost(id, { inGameName: 'New CC', joinQuestions: ['Why?'] });
  assert.deepEqual(await one(`select in_game_name, join_questions, fund_plan from clans where id = $1`, [id]), { in_game_name: 'New CC', join_questions: ['Why?'], fund_plan: 'gold' });
  await pool.query(`delete from clans where id = $1`, [id]);
  assert.equal(await db.query.clans.findFirst({ where: eq(s.clans.id, id) }), undefined);
});

test('the previous release: a goals host and a friends host it makes', async () => {
  const account = await character();
  const [user] = await db.insert(s.users).values({ displayName: 'F', discordId: '10000000000008881' }).returning();
  const goals = await one(`insert into clans (slug, name, kind, goals_account_id) values ('og', 'G', 'goals', $1) returning id`, [account.id]);
  const friends = await one(`insert into clans (slug, name, kind, friends_owner_user_id) values ('of', 'F', 'friends', $1) returning id`, [user.id]);
  await pool.query(`update clans set goals_default_event_id = 7 where id = $1`, [goals.id]);
  assert.deepEqual(await db.query.goalsHosts.findFirst({ where: eq(s.goalsHosts.hostId, goals.id) }), { hostId: goals.id, accountId: account.id, defaultEventId: 7 });
  await db.update(s.goalsHosts).set({ defaultEventId: 8 }).where(eq(s.goalsHosts.hostId, goals.id));
  assert.equal((await one(`select goals_default_event_id as e from clans where id = $1`, [goals.id])).e, 8);
  await db.delete(s.users).where(eq(s.users.id, user.id));
  assert.deepEqual(await one(`select friends_owner_user_id as o from clans where id = $1`, [friends.id]), { o: null });
});

test('a clan name left on a goals board does not stop the real clan claiming it; two clans still cannot share one', async () => {
  const account = await character();
  // How the old bug left it: the clan's name in the old column of a goals host.
  await pool.query(`insert into clans (slug, name, kind, goals_account_id, in_game_name, ingame_name_verified_at) values ('left', 'G', 'goals', $1, 'Taken CC', 'now')`, [account.id]);
  const [real] = await addHosts({ slug: 'real', name: 'Real', inGameName: 'Taken CC', ingameNameVerifiedAt: 'now' });
  assert.equal((await hostRow(real.id)).inGameName, 'Taken CC');
  await assert.rejects(addHosts({ slug: 'copy', name: 'Copy', inGameName: 'taken cc' }));
  // The previous release is refused too.
  await assert.rejects(pool.query(`insert into clans (slug, name, in_game_name) values ('copy2', 'Copy', 'Taken CC')`), /clan_details_ingame_name_unique/);
});
