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
  const { poolToaReads, pruneToaReads } = await import('../src/lib/toaPartyReadsDb.ts');
  const account = async (rsn: string) => {
    const [p] = await db.insert(s.players).values({}).returning();
    const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase() }).returning();
    return a.id;
  };
  const ann = await account('Ann B');
  const bob = await account('Bob');

  // Bob's `toa` fact: he saw the swap 30s before entering. His party saw Ann.
  await poolToaReads(bob, [{ i: SWAP, il: 100, l0: 100, ia: 30, e0: E0 + 2, pt: ['Ann_B', 'Bob'] }]);
  // A later fact of Bob's from the same raid, with no read, never wipes his read.
  await poolToaReads(bob, [{ l0: 100, e0: E0 + 2, pt: ['Ann B'] }]);
  const rows = await db.select().from(s.toaPartyReads);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ia, 30);

  // Ann's kill: her own read is 90s old, Bob's 30s: Bob's wins, and they disagree.
  const mine = { i: PATH, il: 100, l0: 100, ia: 90, e0: E0, pt: ['Bob', 'Ann B'] };
  const v = (await poolToaReads(ann, [mine])).get(mine)!;
  assert.equal(v.by, 'Bob');
  assert.equal(v.age, 30);
  assert.equal(v.disagree, true);
  assert.deepEqual(v.read?.i, SWAP);

  // An older plugin's read (no e0) is neither stored nor pooled.
  const old = { i: PATH, il: 100, l0: 100 };
  assert.equal((await poolToaReads(ann, [old])).size, 0);
  assert.equal((await db.select().from(s.toaPartyReads)).length, 2);

  // Two days on, both are pruned.
  await pruneToaReads(E0 + 2 * 86_400 + 61);
  assert.equal((await db.select().from(s.toaPartyReads)).length, 0);
});
