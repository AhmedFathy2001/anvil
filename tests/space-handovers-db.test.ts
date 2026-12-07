// Prepared creator spaces against a real database (lib/spaceHandovers).
//
// What must hold: staff can prepare a space past the one-each cap; the claim link works once and only
// its hash is stored; the right verified channel moves the space at once, the preparer's seat goes;
// anyone else waits for an approve; a decline reopens it; a revoked link is dead.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/space-handovers-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('space-handovers');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let H: typeof import('../src/lib/spaceHandovers.ts');

async function person(name: string) {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const [u] = await db.insert(s.users).values({ playerId: p.id, displayName: name, discordId: `${name}-id` }).returning();
  return u.id;
}
const tokenOf = (path: string) => path.split('/').pop() as string;
async function role(clanId: number, userId: number) {
  return (await db.query.clanStaff.findFirst({ where: and(eq(s.clanStaff.clanId, clanId), eq(s.clanStaff.userId, userId)) }))?.role ?? null;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  H = await import('../src/lib/spaceHandovers.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a proven channel takes the space at once; the preparer leaves', async () => {
  const staff = await person('Staff');
  const oda = await person('Oda');
  const a = await H.prepareSpace({ staffUserId: staff, name: 'HCW goals', slug: 'hcw-goals', platform: 'twitch', channel: 'twitch.tv/Odablock', note: 'emailed' });
  assert.ok(a.ok);
  // Staff can prepare more than one: the creator's one-space cap is not theirs.
  const b = await H.prepareSpace({ staffUserId: staff, name: 'Second', slug: 'second-board', platform: null, channel: null, note: null });
  assert.ok(b.ok);
  if (!a.ok || !b.ok) return;

  const link = await H.issueClaimLink(a.id, staff);
  assert.ok(link.ok);
  if (!link.ok) return;
  const row = await db.query.spaceHandovers.findFirst({ where: eq(s.spaceHandovers.id, a.id) });
  assert.notEqual(row?.tokenHash, link.token, 'only the hash is stored');

  assert.equal((await H.claimHandover(link.token, staff)).ok, false, 'the preparer cannot claim');

  await db.insert(s.userTwitchLinks).values({ userId: oda, twitchUserId: '1', twitchLogin: 'Odablock' });
  const res = await H.claimHandover(link.token, oda);
  assert.deepEqual(res, { ok: true, moved: true, clanSlug: 'hcw-goals' });
  assert.equal(await role(a.clanId, oda), 'owner');
  assert.equal(await role(a.clanId, staff), null);
  assert.equal((await H.claimHandover(link.token, oda)).ok, false, 'the link is spent');
});

test('without proof it waits for staff; decline reopens, approve hands over', async () => {
  const staff = await person('Staff2');
  const who = await person('Someone');
  const other = await person('Other');
  const a = await H.prepareSpace({ staffUserId: staff, name: 'Kick board', slug: 'kick-board', platform: 'kick', channel: 'streamer', note: null });
  assert.ok(a.ok);
  if (!a.ok) return;
  const link = await H.issueClaimLink(a.id, staff);
  if (!link.ok) return assert.fail(link.error);

  assert.deepEqual(await H.claimHandover(link.token, who), { ok: true, moved: false, clanSlug: 'kick-board' });
  assert.equal((await H.claimHandover(link.token, other)).ok, false, 'a second claimant is turned away');
  assert.equal(await H.pendingHandoverCount() >= 1, true);

  // They made their own space meanwhile: approving would leave them two.
  const own = await H.prepareSpace({ staffUserId: who, name: 'Own', slug: 'own-space', platform: null, channel: null, note: null });
  assert.ok(own.ok);
  assert.equal((await H.staffDecide(a.id, 'approve', staff)).ok, false);
  assert.deepEqual(await H.staffDecide(a.id, 'decline', staff), { ok: true });
  assert.deepEqual(await H.claimHandover(link.token, other), { ok: true, moved: false, clanSlug: 'kick-board' });
  assert.deepEqual(await H.staffDecide(a.id, 'approve', staff), { ok: true });
  assert.equal(await role(a.clanId, other), 'owner');
  assert.equal(await role(a.clanId, staff), null);
  assert.equal((await H.staffDecide(a.id, 'revoke', staff)).ok, false, 'a handed-over space cannot be called off');
});

test('a revoked link is dead, and a new link replaces the old one', async () => {
  const staff = await person('Staff3');
  const who = await person('Late');
  const a = await H.prepareSpace({ staffUserId: staff, name: 'Old link', slug: 'old-link', platform: null, channel: null, note: null });
  if (!a.ok) return assert.fail(a.error);
  const first = await H.issueClaimLink(a.id, staff);
  const second = await H.issueClaimLink(a.id, staff);
  if (!first.ok || !second.ok) return assert.fail('no link');
  assert.equal((await H.claimHandover(tokenOf(first.token), who)).ok, false, 'the old link stopped working');
  assert.deepEqual(await H.staffDecide(a.id, 'revoke', staff), { ok: true });
  assert.equal((await H.claimHandover(second.token, who)).ok, false);
  assert.equal(await role(a.clanId, staff), 'owner', 'a called-off space stays with staff');
});

test('a bad channel is refused before any space is made', async () => {
  const staff = await person('Staff4');
  const res = await H.prepareSpace({ staffUserId: staff, name: 'Bad', slug: 'bad-channel', platform: 'twitch', channel: 'not a name!', note: null });
  assert.equal(res.ok, false);
  assert.equal(await db.query.clans.findFirst({ where: eq(s.clans.slug, 'bad-channel') }), undefined);
});
