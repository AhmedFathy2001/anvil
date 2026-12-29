// Migration 0322: a change to one person's standing (clan seat, clan role, event sign-up, character
// link) announces {"k":"person","p":[user ids]} on 'anvil_push', so the push hub re-tickets that
// person's plugin at once. The roster sync's routine bumps (last seen, rank) must stay silent.
//
// Run: npx tsx --test tests/person-push-db.test.ts   (needs the test Postgres, see helpers/testDb)

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import pg from 'pg';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { addHosts } from './helpers/hosts.ts';

const DB = useTestDatabase('person-push');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let listener: pg.Client;
let heard: { k: string; p?: number[] }[] = [];
let ids: { clan: number; account: number; user: number; event: number; player: number; other: number };

const settle = () => new Promise((r) => setTimeout(r, 150));
const people = () => heard.filter((h) => h.k === 'person').map((h) => h.p);

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  listener = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await listener.connect();
  listener.on('notification', (n) => heard.push(JSON.parse(n.payload!)));
  await listener.query('LISTEN anvil_push');

  const [clan] = await addHosts({ slug: 'pp', name: 'Person Push', inGameName: 'PP' });
  const [player] = await db.insert(s.players).values({}).returning();
  const [other] = await db.insert(s.players).values({}).returning();
  const [account] = await db.insert(s.accounts).values({ playerId: player.id, rsn: 'Pusher', rsnNormalized: 'pusher' }).returning();
  const [user] = await db.insert(s.users).values({ discordId: 'pp-1', displayName: 'Pusher', playerId: player.id }).returning();
  const [event] = await db.insert(s.events).values({ clanId: clan.id, name: 'Signups', boardSize: 3 }).returning();
  ids = { clan: clan.id, account: account.id, user: user.id, event: event.id, player: player.id, other: other.id };
});

beforeEach(async () => {
  await settle();
  heard = [];
});

after(async () => {
  await listener?.end();
  await pool?.end();
  await dropDatabase(DB);
});

test('joining, leaving and changing seat kind tell the person; roster bumps do not', async () => {
  const [m] = await db.insert(s.clanMemberships).values({ clanId: ids.clan, accountId: ids.account, kind: 'member' }).returning();
  await settle();
  assert.deepEqual(people(), [[ids.user]], 'joined');

  heard = [];
  await db.update(s.clanMemberships).set({ lastSeenInClan: '2026-12-04 10:00:00', rank: 'General' }).where(eq(s.clanMemberships.id, m.id));
  await settle();
  assert.deepEqual(people(), [], 'roster sync bump stays silent');

  await db.update(s.clanMemberships).set({ leftAt: '2026-12-04 10:01:00' }).where(eq(s.clanMemberships.id, m.id));
  await db.update(s.clanMemberships).set({ leftAt: null, kind: 'guest' }).where(eq(s.clanMemberships.id, m.id));
  await settle();
  assert.deepEqual(people(), [[ids.user], [ids.user]], 'left, then back as a guest');
});

test('a clan role granted, changed or removed tells the person', async () => {
  const [st] = await db.insert(s.clanStaff).values({ clanId: ids.clan, userId: ids.user, role: 'moderator' }).returning();
  await db.update(s.clanStaff).set({ role: 'admin' }).where(eq(s.clanStaff.id, st.id));
  await db.delete(s.clanStaff).where(eq(s.clanStaff.id, st.id));
  await settle();
  assert.deepEqual(people(), [[ids.user], [ids.user], [ids.user]]);
});

test('a sign-up made, accepted and removed tells the person; an unrelated edit does not', async () => {
  const [m] = await db.select().from(s.clanMemberships).where(eq(s.clanMemberships.accountId, ids.account));
  heard = [];
  const [su] = await db.insert(s.eventSignups).values({ eventId: ids.event, userId: ids.user, clanMemberId: m.id }).returning();
  await db.update(s.eventSignups).set({ status: 'approved' }).where(eq(s.eventSignups.id, su.id));
  await db.update(s.eventSignups).set({ profileData: '{"x":1}' }).where(eq(s.eventSignups.id, su.id));
  await settle();
  assert.deepEqual(people(), [[ids.user], [ids.user]], 'made + accepted, profile edit silent');

  heard = [];
  await db.delete(s.eventSignups).where(eq(s.eventSignups.id, su.id));
  // A sign-up made on someone's behalf (no user on the row) still finds them through the seat.
  await db.insert(s.eventSignups).values({ eventId: ids.event, userId: null, clanMemberId: m.id });
  await settle();
  assert.deepEqual(people(), [[ids.user], [ids.user]]);
});

test('re-linking the character tells the person', async () => {
  await db.update(s.users).set({ playerId: ids.other }).where(eq(s.users.id, ids.user));
  await db.update(s.users).set({ displayName: 'Renamed' }).where(eq(s.users.id, ids.user));
  await settle();
  assert.deepEqual(people(), [[ids.user]], 'link moved; a rename is silent');
});

test('a notice written for someone tells their notice bells', async () => {
  heard = [];
  await db.insert(s.userNotices).values({ userId: ids.user, kind: 'test', title: 'Hi', body: 'There', createdAt: new Date().toISOString() });
  await settle();
  assert.deepEqual(heard.filter((h) => h.k === 'notice').map((h) => h.p), [[ids.user]]);
});
