// Splits against a real database (lib/clanSplitsDb): a split without a screenshot waits for a
// moderator before it counts at all, a moderator can't check a split they're in, and gp counts only
// for a value the site priced.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/clan-splits-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('clan-splits');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let S: typeof import('../src/lib/clanSplitsDb.ts');

const ids = {} as Record<string, number>;
const LINK = 'https://discord.com/channels/111111111111111111/222222222222222222/333333333333333333';

async function member(clanId: number, name: string) {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const [u] = await db.insert(s.users).values({ playerId: p.id, displayName: name, discordId: `${name}-id` }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: name, rsnNormalized: name.toLowerCase() }).returning();
  const [m] = await db.insert(s.clanMemberships).values({ clanId, accountId: a.id, kind: 'member' }).returning();
  return { playerId: p.id, userId: u.id, seatId: m.id };
}

/** A plugin drop as recordPluginDrop leaves it (that one prices from the live feed, so it's seeded here). */
async function pluginDrop(clanId: number, seatId: number, value: number, source: string, proofUrl: string | null, staffCheck: string | null) {
  const [row] = await db.insert(s.clanSplits).values({ clanId, seatId, item: 'Twisted bow', itemId: 20997, value, source, status: 'open', proofUrl, staffCheck }).returning();
  return row.id;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  S = await import('../src/lib/clanSplitsDb.ts');
  const [clan] = await db.insert(s.clans).values({ slug: 'alpha', name: 'Alpha' }).returning();
  ids.clan = clan.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a typed /split waits for staff: nothing counts until a moderator approves it', async () => {
  const dropper = await member(ids.clan, 'Dropper');
  const friend = await member(ids.clan, 'Friend');
  const mod = await member(ids.clan, 'Mod');
  Object.assign(ids, { dropperSeat: dropper.seatId, friendSeat: friend.seatId, dropperPlayer: dropper.playerId, dropperUser: dropper.userId, friendPlayer: friend.playerId, friendUser: friend.userId, modUser: mod.userId, modPlayer: mod.playerId });

  const r = await S.recordManualSplit(ids.clan, dropper.seatId, 'Twisted bow', 1_000_000_000, [friend.seatId], [dropper.seatId]);
  assert.ok(r.ok);
  ids.manual = r.id;
  const [row] = await db.select().from(s.clanSplits).where(eq(s.clanSplits.id, r.id));
  assert.equal(row.staffCheck, 'waiting');

  assert.equal(await S.confirmShare(ids.clan, r.id, [friend.seatId]), true);
  const before = await S.splitTotals(ids.clan, [dropper.seatId, friend.seatId], 0);
  assert.equal(before.get(dropper.seatId)?.given ?? 0, 0);
  assert.equal(before.get(friend.seatId)?.got ?? 0, 0);

  // Both people in it see it waiting.
  assert.deepEqual((await S.splitsWaitingForStaff(ids.clan, [friend.seatId])).map((w) => w.splitId), [r.id]);
  assert.deepEqual((await S.splitsWaitingForStaff(ids.clan, [dropper.seatId])).map((w) => w.splitId), [r.id]);
});

test('a moderator in the split can\'t check it; another one can, and is recorded', async () => {
  assert.deepEqual(await S.decideSplit(ids.clan, ids.manual, 'approved', { userId: ids.dropperUser, playerId: ids.dropperPlayer }), { ok: false, why: 'own' });
  assert.deepEqual(await S.decideSplit(ids.clan, ids.manual, 'approved', { userId: ids.friendUser, playerId: ids.friendPlayer }), { ok: false, why: 'own' });
  assert.deepEqual(await S.decideSplit(ids.clan, ids.manual, 'approved', { userId: ids.modUser, playerId: ids.modPlayer }), { ok: true });
  // Once only.
  assert.deepEqual(await S.decideSplit(ids.clan, ids.manual, 'rejected', { userId: ids.modUser, playerId: ids.modPlayer }), { ok: false, why: 'gone' });

  const t = await S.splitTotals(ids.clan, [ids.dropperSeat, ids.friendSeat], 0);
  assert.equal(t.get(ids.dropperSeat)?.given, 1);
  assert.equal(t.get(ids.friendSeat)?.got, 1);
  // A typed value is the dropper's word: never gp, approved or not.
  assert.equal(t.get(ids.dropperSeat)?.givenGp, 0);

  const [listed] = (await S.recentSplits(ids.clan)).filter((x) => x.id === ids.manual);
  assert.equal(listed.staffCheck, 'approved');
  assert.equal(listed.staffBy, 'Mod');
  assert.ok(listed.staffAt);
  assert.equal((await S.splitsWaitingForStaff(ids.clan, [ids.friendSeat])).length, 0);
});

test('a checked plugin drop with its screenshot counts once confirmed, gp included', async () => {
  const id = await pluginDrop(ids.clan, ids.dropperSeat, 300_000_000, 'plugin', LINK, null);
  const r = await S.splitOpenDrop(ids.clan, id, [ids.dropperSeat], [ids.friendSeat]);
  assert.ok(r.ok);
  const [c] = await S.sharesToConfirm(ids.clan, [ids.friendSeat]);
  assert.equal(c.proofUrl, LINK);
  await S.confirmShare(ids.clan, id, [ids.friendSeat]);
  const t = await S.splitTotals(ids.clan, [ids.dropperSeat], 0);
  assert.equal(t.get(ids.dropperSeat)?.givenGp, 150_000_000);
});

test('a plugin drop with no screenshot waits; rejected it never counts', async () => {
  const id = await pluginDrop(ids.clan, ids.dropperSeat, 200_000_000, 'plugin_unchecked', null, 'waiting');
  await S.splitOpenDrop(ids.clan, id, [ids.dropperSeat], [ids.friendSeat]);
  await S.confirmShare(ids.clan, id, [ids.friendSeat]);
  const gp = async () => (await S.splitTotals(ids.clan, [ids.dropperSeat], 0)).get(ids.dropperSeat)?.givenGp;
  assert.equal(await gp(), 150_000_000);
  assert.deepEqual(await S.decideSplit(ids.clan, id, 'rejected', { userId: ids.modUser, playerId: ids.modPlayer }), { ok: true });
  assert.equal(await gp(), 150_000_000);

  // Approved, its site-priced gp counts.
  const id2 = await pluginDrop(ids.clan, ids.dropperSeat, 200_000_000, 'plugin', null, 'waiting');
  await S.splitOpenDrop(ids.clan, id2, [ids.dropperSeat], [ids.friendSeat]);
  await S.confirmShare(ids.clan, id2, [ids.friendSeat]);
  assert.equal(await gp(), 150_000_000);
  await S.decideSplit(ids.clan, id2, 'approved', { userId: ids.modUser, playerId: ids.modPlayer });
  assert.equal(await gp(), 250_000_000);
});
