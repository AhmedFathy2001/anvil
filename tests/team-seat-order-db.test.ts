// Several accounts on a players board: the one doing best is "yours" (lib/teamSeats).
// Run: npx tsx --test tests/team-seat-order-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('seatorder');
let L: Awaited<ReturnType<typeof loadDb>>;

before(async () => {
  await resetDatabase(DB);
  L = await loadDb();
});
after(async () => {
  await L.pool.end();
  await dropDatabase(DB);
});

async function board(scoringMode: 'tiles' | 'points') {
  const { db, schema: s } = L;
  const clanId = (await db.insert(s.clans).values({ slug: `c-${scoringMode}`, name: 'C' }).returning())[0].id;
  const eventId = (await db.insert(s.events).values({ clanId, name: 'Race', boardSize: 3, teamPlacement: 'solo', scoringMode }).returning())[0].id;
  const playerId = (await db.insert(s.players).values({ displayName: 'P' }).returning())[0].id;
  const userId = (await db.insert(s.users).values({ playerId, displayName: 'P', discordId: `u-${scoringMode}` }).returning())[0].id;
  const tiles = await db.insert(s.tiles).values([1, 2, 10].map((points, position) => ({ eventId, position, label: `T${position}`, points }))).returning();
  const teams: Record<string, number> = {};
  for (const [name, done] of [['None', []], ['Two', [0, 1]], ['Big', [2]]] as [string, number[]][]) {
    const rsn = `${name} ${scoringMode}`;
    const accountId = (await db.insert(s.accounts).values({ playerId, rsn, rsnNormalized: rsn }).returning())[0].id;
    const clanMemberId = (await db.insert(s.clanMemberships).values({ clanId, accountId, kind: 'member' }).returning())[0].id;
    const teamId = (await db.insert(s.teams).values({ eventId, name, color: '#fff' }).returning())[0].id;
    await db.insert(s.eventParticipants).values({ eventId, clanMemberId, accountId, name, teamId });
    if (done.length) await db.insert(s.completions).values(done.map((i) => ({ teamId, tileId: tiles[i].id })));
    teams[name] = teamId;
  }
  const { eventSeatsFor } = await import('../src/lib/teamSeats.ts');
  return (await eventSeatsFor(eventId, { userId, playerId })).map((x) => x.name);
}

test('most tiles first', async () => assert.deepEqual(await board('tiles'), ['Two', 'Big', 'None']));
test('most points first on a points board', async () => assert.deepEqual(await board('points'), ['Big', 'Two', 'None']));
