// Two clanmates' plugins push the same roster in the same second, both listing somebody new. Each
// looked, found nobody, and inserted: the slower one failed the whole sync on the unique name.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/roster-race-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { addHosts } from './helpers/hosts.ts';
import { tokenHash } from './helpers/tokenHash.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('roster-race');
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
const now = () => new Date().toISOString();

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
});
after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('the same new name from several requests at once is one account, with no blank person left over', async () => {
  const { findOrCreateAccount } = await import('../src/lib/roster.ts');
  for (let i = 0; i < 10; i++) {
    const rsn = `New Name ${i}`;
    const got = await Promise.all(Array.from({ length: 5 }, () => findOrCreateAccount({ rsn, rsnNormalized: rsn.toLowerCase() })));
    assert.equal(new Set(got.map((a) => a.id)).size, 1);
    const people = await db.select().from(s.players).where(eq(s.players.displayName, rsn));
    assert.deepEqual(people.map((p) => p.id), [got[0].playerId]);
  }
});

test('the same seat asked for at once is one seat, but a second clan still cannot take a member', async () => {
  const { findOrCreateAccount, findOrCreateSeat } = await import('../src/lib/roster.ts');
  const [a, b] = await addHosts([{ slug: 'race-a', name: 'Race A' }, { slug: 'race-b', name: 'Race B' }]);
  const account = await findOrCreateAccount({ rsn: 'Seat Taker', rsnNormalized: 'seat taker' });
  const ids = await Promise.all(Array.from({ length: 5 }, () => findOrCreateSeat(a.id, account.id, { kind: 'member', source: 'roster' })));
  assert.equal(new Set(ids).size, 1);
  await assert.rejects(findOrCreateSeat(b.id, account.id, { kind: 'member', source: 'roster' }));
});

test('two syncs at once both succeed, and a new member joins once', async () => {
  const [clan] = await addHosts({ slug: 'race-c', name: 'Race C', inGameName: 'Race C', ingameNameVerifiedAt: now() });
  const tokens = ['tok-race-1', 'tok-race-2'];
  for (const [i, token] of tokens.entries()) {
    const rsn = `Officer ${i}`;
    const [person] = await db.insert(s.players).values({ displayName: rsn }).returning();
    const [user] = await db.insert(s.users).values({ displayName: rsn, discordId: `1000000000000880${i}`, pluginTokenHash: tokenHash(token), playerId: person.id }).returning();
    const [acct] = await db.insert(s.accounts).values({ playerId: person.id, rsn, rsnNormalized: rsn.toLowerCase(), claimedAt: now(), verifiedAt: now(), verificationMethod: 'plugin' }).returning();
    await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: acct.id, kind: 'member', source: 'roster' });
    await db.insert(s.clanStaff).values({ clanId: clan.id, userId: user.id, role: i ? 'admin' : 'owner' });
  }
  const { POST } = await import('../src/app/api/plugin/clan-sync/route.ts');
  const members = ['Officer 0', 'Officer 1', ...Array.from({ length: 8 }, (_, i) => `Fresh ${i}`)].map((rsn) => ({ rsn, rank: 'Recruit' }));
  const push = (token: string) =>
    POST(new Request('https://example.test/api/plugin/clan-sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...clanHeaders(clan.slug) },
      body: JSON.stringify({ clanName: 'Race C', members }),
    }));
  const res = await Promise.all(tokens.map(push));
  for (const r of res) assert.equal(r.status, 200, await r.text());
  const seats = await db.select().from(s.clanMemberships).where(eq(s.clanMemberships.clanId, clan.id));
  assert.equal(seats.length, 10);
  const joins = (await db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.clanId, clan.id))).filter((l) => l.eventType === 'joined');
  assert.equal(joins.length, 8, 'one join each, not one per sync');
});
