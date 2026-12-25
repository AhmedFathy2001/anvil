// A character's name is public. Knowing it links nobody else's character, whichever clan the plugin or
// the page is pointed at (lib/auth nameOnlyClaimRefused).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { tokenHash } from './helpers/tokenHash.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('name-only-claims');
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let A: typeof import('../src/lib/auth.ts');
let alpha: number;
let bravo: number;
let me: { id: number; playerId: number };

async function unlinked(rsn: string, seat: { kind: 'member' | 'guest'; left?: boolean; hash?: string }) {
  const [p] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase(), accountHash: seat.hash ?? null }).returning();
  await db.insert(s.clanMemberships).values({ clanId: bravo, accountId: a.id, kind: seat.kind, source: 'roster', leftAt: seat.left ? '2025-06-01T00:00:00.000Z' : null });
  return a.id;
}
const linked = async (id: number) => (await db.query.accounts.findFirst({ where: eq(s.accounts.id, id) }))?.claimedAt != null;
const play = (rsn: string, hash: string) =>
  A.resolvePluginMember(
    new Request('https://example.test/api/plugin/config', { headers: { Authorization: 'Bearer tok-name', 'X-RSN': rsn, 'X-Account-Hash': hash, ...clanHeaders('alpha') } }),
  );

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  A = await import('../src/lib/auth.ts');
  const clans = await db.insert(s.clans).values([{ slug: 'alpha', name: 'Alpha' }, { slug: 'bravo', name: 'Bravo' }]).returning();
  [alpha, bravo] = clans.map((c) => c.id);
  const [p] = await db.insert(s.players).values({ displayName: 'me' }).returning();
  const [u] = await db.insert(s.users).values({ displayName: 'me', discordId: 'disc-me', pluginTokenHash: tokenHash('tok-name'), playerId: p.id }).returning();
  me = { id: u.id, playerId: p.id };
});
after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('playing for one clan does not take another clan’s unlinked member by name', async () => {
  const id = await unlinked('Bravo Member', { kind: 'member' });
  await play('Bravo Member', '1111');
  assert.equal(await linked(id), false);
  assert.equal((await A.claimAccountForUser(alpha, me.id, 'Bravo Member', 'bravo member', '1111')).ok, false);
  assert.equal(await linked(id), false);
  // Offered to them instead, to prove by XP.
  assert.ok(await db.query.detectedAccounts.findFirst({ where: eq(s.detectedAccounts.rsnNormalized, 'bravo member') }));
});

test('a seat that has ended there is no obstacle, and the character’s own hash is proof', async () => {
  const old = await unlinked('Bravo Old', { kind: 'member', left: true });
  await play('Bravo Old', '2222');
  assert.equal(await linked(old), true);
  const mine = await unlinked('Bravo Hash', { kind: 'member', hash: '3333' });
  assert.equal((await A.claimAccountForUser(alpha, me.id, 'Bravo Hash', 'bravo hash', '3333')).ok, true);
  assert.equal(await linked(mine), true);
});

test('a staff role waiting on an ended seat, or a verified character, needs proof too', async () => {
  const role = await unlinked('Bravo Role', { kind: 'guest', left: true });
  await db.update(s.clanMemberships).set({ pendingRole: 'admin' }).where(eq(s.clanMemberships.accountId, role));
  const verified = await unlinked('Bravo Proven', { kind: 'guest', left: true });
  await db.update(s.accounts).set({ verifiedAt: '2025-01-01T00:00:00.000Z' }).where(eq(s.accounts.id, verified));
  for (const rsn of ['Bravo Role', 'Bravo Proven']) {
    await play(rsn, `9${rsn.length}`);
    for (const from of [alpha, bravo, null]) assert.equal((await A.claimAccountForUser(from, me.id, rsn, rsn.toLowerCase(), null)).ok, false, `${rsn} ${from}`);
  }
  assert.deepEqual([await linked(role), await linked(verified)], [false, false]);
});

test('one character’s hash proves nothing about another the name points to', async () => {
  await unlinked('Bravo Mine', { kind: 'guest', left: true, hash: '5555' });
  const [p] = await db.insert(s.players).values({ displayName: 'theirs' }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: 'Alpha Pal', rsnNormalized: 'alpha pal' }).returning();
  await db.insert(s.clanMemberships).values({ clanId: alpha, accountId: a.id, kind: 'guest', source: 'application', leftAt: '2025-06-01T00:00:00.000Z' });
  await play('Alpha Pal', '5555');
  assert.equal(await linked(a.id), false);
  assert.notEqual((await db.query.clanMemberships.findFirst({ where: eq(s.clanMemberships.accountId, a.id) }))?.leftAt, null);
});

test('a ban holds from every address: another clan, or none', async () => {
  const played = await unlinked('Bravo Guest', { kind: 'guest' });
  const added = await unlinked('Bravo Pal', { kind: 'guest' });
  await db.insert(s.clanBans).values({ clanId: bravo, playerId: me.playerId });
  await play('Bravo Guest', '4444');
  for (const from of [alpha, bravo, null]) assert.equal((await A.claimAccountForUser(from, me.id, 'Bravo Pal', 'bravo pal', null)).ok, false, String(from));
  assert.deepEqual([await linked(played), await linked(added)], [false, false]);
});
