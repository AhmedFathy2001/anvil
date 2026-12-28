// /staff/boards splits clan boards from characters' goals boards, a goals host's "clan page" is its
// board, and staff can settle a disputed in-game name from Today.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/staff-goal-boards.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { addHosts } from './helpers/hosts.ts';

const DB = useTestDatabase('staff-goal-boards');
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let userId: number;
let claimed: { eventId: number; host: { id: number } };
let prepared: { eventId: number; host: { id: number } };
let clanEvent: number;

const now = () => new Date().toISOString();

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  const [person] = await db.insert(s.players).values({ displayName: 'Owner' }).returning();
  const [user] = await db.insert(s.users).values({ displayName: 'Owner', discordId: '10000000000009992', playerId: person.id }).returning();
  userId = user.id;
  const [mine] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Claimed One', rsnNormalized: 'claimed one', claimedAt: now() }).returning();
  const [creator] = await db.insert(s.players).values({ displayName: 'Creator One' }).returning();
  const [theirs] = await db.insert(s.accounts).values({ playerId: creator.id, rsn: 'Creator One', rsnNormalized: 'creator one' }).returning();
  const { createGoalBoard } = await import('../src/lib/goalBoards.ts');
  const make = async (accountId: number, name: string) => {
    const made = await createGoalBoard({ accountId, name, endDate: null, worldModes: [], mainGameOff: false, byUserId: userId, byPlatformStaff: true });
    assert.ok(made.ok);
    return made;
  };
  claimed = await make(mine.id, 'My goals');
  prepared = await make(theirs.id, 'Creator goals');
  const [clan] = await db.insert(s.hosts).values({ slug: 'real', name: 'Real' }).returning();
  const [e] = await db.insert(s.events).values({ clanId: clan.id, name: 'Clan bingo', boardSize: 25 }).returning();
  clanEvent = e.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('each board is in one tab', async () => {
  const { staffBoards, clansWithBoards, clanBoardCount } = await import('../src/lib/staffBoards.ts');
  const { staffGoalBoards, staffGoalBoardCounts } = await import('../src/lib/staffGoalBoards.ts');
  assert.deepEqual((await staffBoards({})).rows.map((r) => r.id), [clanEvent]);
  assert.deepEqual((await clansWithBoards()).map((c) => c.name), ['Real']);
  assert.equal(await clanBoardCount(), 1);
  assert.deepEqual((await staffGoalBoards({ prepared: false })).rows.map((r) => [r.id, r.rsn]), [[claimed.eventId, 'Claimed One']]);
  assert.deepEqual((await staffGoalBoards({ prepared: true })).rows.map((r) => [r.id, r.rsn]), [[prepared.eventId, 'Creator One']]);
  assert.deepEqual(await staffGoalBoardCounts(), { goals: 1, prepared: 1 });
  assert.equal((await staffGoalBoards({ prepared: true, q: 'nobody' })).total, 0);
});

test('a goals host opens its board, a clan stays a clan', async () => {
  const { goalsHostHref } = await import('../src/lib/staffGoalBoards.ts');
  assert.equal(await goalsHostHref({ id: claimed.host.id, kind: 'goals' }), `/goals/${claimed.eventId}`);
  assert.equal(await goalsHostHref({ id: 1, kind: 'clan' }), null);
});

test('a prepared board moves to Goal boards once its character is claimed', async () => {
  const { staffGoalBoardCounts } = await import('../src/lib/staffGoalBoards.ts');
  await db.update(s.accounts).set({ claimedAt: now() }).where(eq(s.accounts.rsnNormalized, 'creator one'));
  assert.deepEqual(await staffGoalBoardCounts(), { goals: 2, prepared: 0 });
});

test('a disputed name moves to the other clan, and only from the clan that holds it', async () => {
  const { giveDisputedName } = await import('../src/lib/clanVerification.ts');
  const [a] = await addHosts({ slug: 'holder', name: 'Holder', inGameName: 'Iron Vale', ingameNameVerifiedAt: now() });
  const [b] = await db.insert(s.hosts).values({ slug: 'asker', name: 'Asker' }).returning();
  assert.equal((await giveDisputedName(b.id, a.id, 'Iron Vale', userId)).ok, false);
  assert.equal((await giveDisputedName(a.id, claimed.host.id, 'Iron Vale', userId)).ok, false, 'a goals host can never hold one');
  assert.deepEqual(await giveDisputedName(a.id, b.id, 'Iron Vale', userId), { ok: true });
  const rows = await db.select({ id: s.clans.id, name: s.clans.inGameName, at: s.clans.ingameNameVerifiedAt }).from(s.clans);
  assert.equal(rows.find((r) => r.id === a.id)!.at, null);
  assert.equal(rows.find((r) => r.id === b.id)!.name, 'Iron Vale');
  assert.ok(rows.find((r) => r.id === b.id)!.at);
});

test('Today counts what its list holds', async () => {
  const { staffToday, todayCount } = await import('../src/lib/staffToday.ts');
  assert.equal(await todayCount(), (await staffToday()).needs.length);
});
