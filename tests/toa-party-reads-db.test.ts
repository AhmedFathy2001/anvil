// The ToA read pool's storage (lib/toaPartyReadsDb): reads stored one row per character per raid
// entry, a later fact never wiping a read with none, the party's reads found by name, old ones pruned.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/toa-party-reads-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('toa-party-reads');
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];

before(async () => {
  await resetDatabase(DB);
  ({ pool } = await loadDb());
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

const E0 = Math.floor(Date.now() / 1000) - 600;
const PATH = ['Walk the Path', 'Insanity'];
const SWAP = ['Walk the Path', 'Pathmaster'];

test('the party pool: stored, found by name, newest fresh read wins, disagreement seen, pruned', async () => {
  const { db, schema: s } = await loadDb();
  const { storeToaReads, loadToaPool, accountsOnTeams, pruneToaReads } = await import('../src/lib/toaPartyReadsDb.ts');
  const { pickPartyRead, toPartyRead } = await import('../src/lib/toaPartyReads.ts');
  const account = async (rsn: string) => {
    const [p] = await db.insert(s.players).values({}).returning();
    const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase() }).returning();
    return a.id;
  };
  const ann = await account('Ann B');
  const bob = await account('Bob');

  const who = (accountId: number, rsn: string) => ({ accountId, rsn });
  // Bob's `toa` fact: he saw the swap 30s before entering. His party saw Ann.
  await storeToaReads(who(bob, 'Bob'), [{ i: SWAP, il: 100, l0: 100, ia: 30, e0: E0 + 2, pt: ['Ann_B', 'Bob'] }]);
  // A later fact of Bob's from the same raid, with no read, never wipes his read.
  await storeToaReads(who(bob, 'Bob'), [{ l0: 100, e0: E0 + 2, pt: ['Ann B'] }]);
  // A far-future entry time is never stored (it could never be pruned by e0).
  await storeToaReads(who(bob, 'Bob'), [{ i: SWAP, il: 100, l0: 100, ia: 30, e0: 3_999_999_999, pt: ['Ann B'] }]);
  const rows = await db.select().from(s.toaPartyReads);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ia, 30);

  // Ann's kill: her own read is stale (300s); Bob's 30s read is found by name.
  const mine = toPartyRead(who(ann, 'Ann B'), { i: PATH, il: 100, l0: 100, ia: 300, e0: E0, pt: ['Bob', 'Ann B'] })!;
  await storeToaReads(who(ann, 'Ann B'), [{ i: PATH, il: 100, l0: 100, ia: 300, e0: E0, pt: ['Bob', 'Ann B'] }]);
  const pool = await loadToaPool(ann, [mine]);
  assert.deepEqual(pool.map((r) => r.accountId), [ann, bob]); // own rows first
  const v = pickPartyRead(mine, pool);
  assert.equal(v.by, 'Bob');
  assert.equal(v.age, 30);
  assert.deepEqual(v.read?.i, SWAP);

  // Bob counts only when he is on the same team as Ann on a board being credited.
  const [clan] = await db.insert(s.clans).values({ slug: 'toa-clan', name: 'ToA clan', status: 'active' }).returning();
  const [event] = await db.insert(s.events).values({ clanId: clan.id, name: 'ToA bingo', boardSize: 3 }).returning();
  const [t1] = await db.insert(s.teams).values({ eventId: event.id, name: 'One', color: '#fff' }).returning();
  const [t2] = await db.insert(s.teams).values({ eventId: event.id, name: 'Two', color: '#000' }).returning();
  await db.insert(s.eventParticipants).values({ eventId: event.id, teamId: t2.id, accountId: bob, name: 'Bob' });
  assert.deepEqual([...await accountsOnTeams([{ eventId: event.id, teamId: t1.id }], [bob])], []);
  assert.deepEqual([...await accountsOnTeams([{ eventId: event.id, teamId: t2.id }], [bob])], [bob]);

  // Pruned two days after arriving, whatever the entry time says.
  await pruneToaReads(new Date(Date.now() + 2 * 86_400_000 - 60_000));
  assert.equal((await db.select().from(s.toaPartyReads)).length, 2);
  await pruneToaReads(new Date(Date.now() + 2 * 86_400_000 + 60_000));
  assert.equal((await db.select().from(s.toaPartyReads)).length, 0);
});
