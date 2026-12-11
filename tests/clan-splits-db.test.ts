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
  assert.deepEqual(await S.decideSplit(ids.clan, ids.manual, 'approved', { userId: ids.dropperUser }), { ok: false, why: 'own' });
  assert.deepEqual(await S.decideSplit(ids.clan, ids.manual, 'approved', { userId: ids.friendUser }), { ok: false, why: 'own' });
  assert.deepEqual(await S.decideSplit(ids.clan, ids.manual, 'approved', { userId: ids.modUser }), { ok: true });
  // Once only.
  assert.deepEqual(await S.decideSplit(ids.clan, ids.manual, 'rejected', { userId: ids.modUser }), { ok: false, why: 'gone' });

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
  assert.deepEqual(await S.decideSplit(ids.clan, id, 'rejected', { userId: ids.modUser }), { ok: true });
  assert.equal(await gp(), 150_000_000);

  // Approved, its site-priced gp counts.
  const id2 = await pluginDrop(ids.clan, ids.dropperSeat, 200_000_000, 'plugin', null, 'waiting');
  await S.splitOpenDrop(ids.clan, id2, [ids.dropperSeat], [ids.friendSeat]);
  await S.confirmShare(ids.clan, id2, [ids.friendSeat]);
  assert.equal(await gp(), 150_000_000);
  await S.decideSplit(ids.clan, id2, 'approved', { userId: ids.modUser });
  assert.equal(await gp(), 250_000_000);
});

// ── Security review (#1001) ──────────────────────────────────────────────────────────────────────

/** A manual split by Dropper with `withSeat`, confirmed: waiting for staff. */
async function waitingSplit(withSeat: number) {
  const r = await S.recordManualSplit(ids.clan, ids.dropperSeat, 'Elder maul', 50_000_000, [withSeat], [ids.dropperSeat]);
  assert.ok(r.ok);
  return r.id;
}

test('self-approval fails closed: no person and no seat is refused, a seat on their Discord id is theirs', async () => {
  // A login with no person behind it and no seat here: nothing to tell it apart from the people in the split.
  const [ghost] = await db.insert(s.users).values({ displayName: 'Ghost', discordId: 'ghost-id' }).returning();
  const id = await waitingSplit(ids.friendSeat);
  assert.deepEqual(await S.decideSplit(ids.clan, id, 'approved', { userId: ghost.id }), { ok: false, why: 'own' });

  // A moderator with no person, but a seat carrying their Discord id is named in the split.
  const [p] = await db.insert(s.players).values({ displayName: 'Alt owner' }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: 'Discordalt', rsnNormalized: 'discordalt', discordId: 'ghost-id' }).returning();
  const [altSeat] = await db.insert(s.clanMemberships).values({ clanId: ids.clan, accountId: a.id, kind: 'member' }).returning();
  const id2 = await waitingSplit(altSeat.id);
  assert.deepEqual(await S.decideSplit(ids.clan, id2, 'approved', { userId: ghost.id }), { ok: false, why: 'own' });

  // Discord: the seats resolveInvoker found count as theirs too.
  const id3 = await waitingSplit(ids.friendSeat);
  assert.deepEqual(await S.decideSplit(ids.clan, id3, 'approved', { userId: ids.modUser, seatIds: [ids.friendSeat] }), { ok: false, why: 'own' });
  assert.deepEqual(await S.decideSplit(ids.clan, id3, 'approved', { userId: ids.modUser, seatIds: [] }), { ok: true });
});

test('only a settled split can be checked, and naming people after a decision resets it', async () => {
  const open = await pluginDrop(ids.clan, ids.dropperSeat, 100_000_000, 'plugin', null, 'waiting');
  assert.deepEqual(await S.decideSplit(ids.clan, open, 'approved', { userId: ids.modUser }), { ok: false, why: 'gone' });

  // A row approved while still open (before this check existed): naming people sends it back to waiting.
  const legacy = await pluginDrop(ids.clan, ids.dropperSeat, 100_000_000, 'plugin', null, 'approved');
  assert.ok((await S.splitOpenDrop(ids.clan, legacy, [ids.dropperSeat], [ids.friendSeat])).ok);
  const [row] = await db.select().from(s.clanSplits).where(eq(s.clanSplits.id, legacy));
  assert.equal(row.staffCheck, 'waiting');
});

test('an unchecked plugin drop with no check recorded never counts', async () => {
  const seat = (await member(ids.clan, 'Loner')).seatId;
  const id = await pluginDrop(ids.clan, seat, 100_000_000, 'plugin_unchecked', LINK, null);
  await S.splitOpenDrop(ids.clan, id, [seat], [ids.friendSeat]);
  await S.confirmShare(ids.clan, id, [ids.friendSeat]);
  const t = await S.splitTotals(ids.clan, [seat], 0);
  assert.equal(t.get(seat)?.given ?? 0, 0);
  assert.equal(t.get(seat)?.givenGp ?? 0, 0);
});

test('a typed /split with its screenshot needs only the confirmation; still no gp', async () => {
  const r = await S.recordManualSplit(ids.clan, ids.dropperSeat, 'Dragon claws', 80_000_000, [ids.friendSeat], [ids.dropperSeat]);
  assert.ok(r.ok);
  // Anything but a Discord message link is refused.
  assert.equal(await S.attachSplitProof(ids.clan, r.id, 'https://evil.example/x.png'), false);
  assert.equal(await S.attachSplitProof(ids.clan, r.id, LINK), true);
  // Once only.
  assert.equal(await S.attachSplitProof(ids.clan, r.id, LINK), false);
  const [row] = await db.select().from(s.clanSplits).where(eq(s.clanSplits.id, r.id));
  assert.equal(row.staffCheck, null);
  assert.equal(row.proofUrl, LINK);

  const seat = ids.dropperSeat;
  const before = (await S.splitTotals(ids.clan, [seat], 0)).get(seat)!;
  await S.confirmShare(ids.clan, r.id, [ids.friendSeat]);
  const after = (await S.splitTotals(ids.clan, [seat], 0)).get(seat)!;
  assert.equal(after.given, before.given + 1);
  assert.equal(after.givenGp, before.givenGp);

  // A plugin drop's row never takes a /split proof.
  const plugin = await pluginDrop(ids.clan, seat, 100_000_000, 'plugin', null, 'waiting');
  assert.equal(await S.attachSplitProof(ids.clan, plugin, LINK), false);
});
