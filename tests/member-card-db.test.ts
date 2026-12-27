// The side panel's card on the Members page (lib/memberCard): as public as the member's own page, and
// no more. A banned or unclaimed character is the clan's to see; another clan's member is nobody's here.
//
// Run: npx tsx --test tests/member-card-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('membercard');
const NOW = '2026-12-25T12:00:00Z';

let L: Awaited<ReturnType<typeof loadDb>>;
let clanId: number;

before(async () => {
  await resetDatabase(DB);
  L = await loadDb();
  const { db, schema: s } = L;
  clanId = (await db.insert(s.clans).values({ slug: 'here', name: 'Here' }).returning())[0].id;
  const other = (await db.insert(s.clans).values({ slug: 'there', name: 'There' }).returning())[0].id;
  const add = async (rsn: string, o: { at?: number; banned?: boolean; claimed?: boolean } = {}) => {
    const playerId = (await db.insert(s.players).values({ displayName: rsn, banned: o.banned ?? false }).returning())[0].id;
    const accountId = (await db.insert(s.accounts).values({ playerId, rsn, rsnNormalized: rsn.toLowerCase(), claimedAt: o.claimed === false ? null : NOW }).returning())[0].id;
    await db.insert(s.clanMemberships).values({ clanId: o.at ?? clanId, accountId, kind: 'member' });
  };
  await add('Ann');
  await add('Banned', { banned: true });
  await add('Unclaimed', { claimed: false });
  await add('Stranger', { at: other });
});

after(async () => {
  await L.pool.end();
  await dropDatabase(DB);
});

const card = async (rsn: string, insider: boolean) => (await import('../src/lib/memberCard.ts')).memberCard(clanId, rsn, null, insider);

test('a member has a tier and five sides, and it survives the trip as JSON', async () => {
  const c = await card('Ann', false);
  assert.ok(c);
  assert.deepEqual(c.sides.map((s) => s.key), ['skilling', 'bossing', 'collection', 'feats', 'wealth']);
  assert.deepEqual(JSON.parse(JSON.stringify(c)), c);
});

test('a banned or unclaimed character shows inside the clan only', async () => {
  for (const rsn of ['Banned', 'Unclaimed']) {
    assert.equal(await card(rsn, false), null, `${rsn}, to a stranger`);
    assert.ok(await card(rsn, true), `${rsn}, to the clan`);
  }
});

test('nobody from another clan, and nobody who does not exist', async () => {
  assert.equal(await card('Stranger', true), null);
  assert.equal(await card('Nobody', true), null);
});
