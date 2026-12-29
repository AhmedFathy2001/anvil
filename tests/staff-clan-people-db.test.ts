// Anvil staff changing who runs a clan, barring someone, keeping notes and extending a trial, against a
// real database (lib/staffClanPeople, lib/staffRoster, lib/staffNotes, lib/ownerTrials).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('staff-clan-people');
type Loaded = Awaited<ReturnType<typeof loadDb>>;
let db: Loaded['db'];
let s: Loaded['schema'];
let pool: Loaded['pool'];
let L: typeof import('../src/lib/staffClanPeople.ts');
let R: typeof import('../src/lib/staffRoster.ts');
let N: typeof import('../src/lib/staffNotes.ts');
let T: typeof import('../src/lib/ownerTrials.ts');

let clan: number;
let other: number;
let n = 0;
const dms: { userId: number; description: string; clanId: number }[] = [];

async function person(name: string, extra: Record<string, unknown> = {}) {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const [u] = await db.insert(s.users).values({ displayName: name, discordId: String(BigInt("800000000000000000") + BigInt(++n)), playerId: p.id, ...extra } as never).returning();
  return { playerId: p.id, userId: u.id };
}
async function seat(clanId: number, playerId: number, rsn: string, opts: { kind?: string; leftAt?: string; playedAt?: string } = {}) {
  const [a] = await db.insert(s.accounts).values({ rsn, rsnNormalized: rsn.toLowerCase(), playerId, liveStatsAt: opts.playedAt ?? null } as never).returning();
  await db.insert(s.clanMemberships).values({ clanId, accountId: a.id, kind: opts.kind ?? 'member', leftAt: opts.leftAt ?? null } as never);
}
const roleOf = async (clanId: number, userId: number) => (await db.query.clanStaff.findFirst({ where: and(eq(s.clanStaff.clanId, clanId), eq(s.clanStaff.userId, userId)) }))?.role ?? null;
const logOf = (type: string) => db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.eventType, type));

let staff: { playerId: number; userId: number };
let owner: { playerId: number; userId: number };
let bob: { playerId: number; userId: number };

before(async () => {
  await resetDatabase(DB);
  ({ db, schema: s, pool } = await loadDb());
  L = await import('../src/lib/staffClanPeople.ts');
  R = await import('../src/lib/staffRoster.ts');
  N = await import('../src/lib/staffNotes.ts');
  T = await import('../src/lib/ownerTrials.ts');
  L.staffClanDeps.dm = async (userId, msg, _path, clanId) => {
    dms.push({ userId, description: msg.description, clanId });
    return true;
  };
});
after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

beforeEach(async () => {
  dms.length = 0;
  await db.delete(s.clanAuditLog);
  await db.delete(s.userNotices);
  for (const slug of ['one', 'two']) {
    const [h] = await db.insert(s.hosts).values({ slug: `${slug}-${++n}`, name: slug === 'one' ? 'Clan One' : 'Clan Two' }).returning();
    await db.insert(s.clans).values({ id: h.id } as never).onConflictDoNothing();
    if (slug === 'one') clan = h.id;
    else other = h.id;
  }
  staff = await person('Anvil Staff', { platformRole: 'staff' });
  owner = await person('Marrow');
  bob = await person('Bob');
  await db.insert(s.clanStaff).values([{ clanId: clan, userId: owner.userId, role: 'owner' }, { clanId: other, userId: bob.userId, role: 'moderator', canEditTiles: true }]);
  await seat(clan, bob.playerId, `Bob ${n}`);
});

test('a promotion needs a reason, lands in this clan only, is logged, and the owner is told why', async () => {
  const base = { clanId: clan, userId: bob.userId, role: 'admin', actorUserId: staff.userId };
  assert.deepEqual(await L.staffSetClanRole({ ...base, reason: '   ' }), { ok: false, error: 'Say why. The clan sees it.', status: 400 });
  assert.equal(await roleOf(clan, bob.userId), null, 'nothing changed without one');

  assert.deepEqual(await L.staffSetClanRole({ ...base, reason: 'Owner asked by email' }), { ok: true, ownerTold: true });
  assert.equal(await roleOf(clan, bob.userId), 'admin');
  assert.equal(await roleOf(other, bob.userId), 'moderator', 'another clan’s role is not touched');
  const [log] = await logOf('platform_clan_role_set');
  assert.equal(log.clanId, clan);
  assert.equal(log.actorUserId, staff.userId);
  assert.match(log.notes!, /Bob: member to admin\. Owner asked by email/);
  const notices = await db.select().from(s.userNotices);
  assert.deepEqual(notices.map((x) => x.userId), [owner.userId]);
  assert.match(notices[0].body, /Bob is now an admin of Clan One\. Reason: Owner asked by email/);
  assert.deepEqual(dms.map((d) => [d.userId, d.clanId]), [[owner.userId, clan]], 'and never by another clan’s bot');
});

test('what it refuses: the owner, yourself, strangers, unknown roles, someone banned', async () => {
  const set = (o: Partial<Parameters<typeof L.staffSetClanRole>[0]>) => L.staffSetClanRole({ clanId: clan, userId: bob.userId, role: 'admin', reason: 'because', actorUserId: staff.userId, ...o });
  const status = async (o: Parameters<typeof set>[0]) => {
    const r = await set(o);
    return r.ok ? 200 : r.status;
  };
  assert.equal(await status({ userId: owner.userId, role: 'member' }), 409);
  assert.equal(await roleOf(clan, owner.userId), 'owner');
  assert.equal(await status({ role: 'owner' }), 400);
  await seat(clan, staff.playerId, `Staff ${n}`);
  assert.equal(await status({ userId: staff.userId }), 403, 'staff cannot give themselves lasting access');
  const [second] = await db.insert(s.users).values({ displayName: 'Staff again', discordId: String(BigInt('910000000000000000') + BigInt(n)), playerId: staff.playerId }).returning();
  assert.equal(await status({ userId: second.id }), 403, 'nor through a second login of theirs');
  const stranger = await person('Stranger');
  assert.equal(await status({ userId: stranger.userId }), 404);
  await L.staffClanBan({ clanId: clan, playerId: bob.playerId, banned: true, reason: 'spam', actorUserId: staff.userId });
  assert.equal(await status({}), 409, 'banned here');
  assert.equal(await roleOf(clan, bob.userId), null);
});

test('down to member takes board, guide and plan permissions with it', async () => {
  await db.insert(s.clanStaff).values({ clanId: clan, userId: bob.userId, role: 'admin', canEditTiles: true, canEditGuides: true, canPayPlan: true });
  assert.equal((await L.staffSetClanRole({ clanId: clan, userId: bob.userId, role: 'member', reason: 'gone rogue', actorUserId: staff.userId })).ok, true);
  const row = await db.query.clanStaff.findFirst({ where: and(eq(s.clanStaff.clanId, clan), eq(s.clanStaff.userId, bob.userId)) });
  assert.deepEqual([row!.role, row!.canEditTiles, row!.canEditGuides, row!.canPayPlan], ['member', false, false, false]);
});

test('a clan with no owner: the change goes through and says nobody was told', async () => {
  await db.delete(s.clanStaff).where(eq(s.clanStaff.userId, owner.userId));
  assert.deepEqual(await L.staffSetClanRole({ clanId: clan, userId: bob.userId, role: 'admin', reason: 'no owner left', actorUserId: staff.userId }), { ok: true, ownerTold: false });
  assert.equal(dms.length, 0);
});

test('a staff ban is this clan only, and lifting it is recorded too', async () => {
  await seat(other, bob.playerId, `Bob Two ${n}`);
  const ban = (banned: boolean, playerId = bob.playerId) => L.staffClanBan({ clanId: clan, playerId, banned, reason: 'spam', actorUserId: staff.userId });
  assert.deepEqual(await ban(true), { ok: true, ownerTold: true });
  const seats = await db.select().from(s.clanMemberships).innerJoin(s.accounts, eq(s.accounts.id, s.clanMemberships.accountId)).where(eq(s.accounts.playerId, bob.playerId));
  assert.deepEqual(seats.map((x) => [x.clan_memberships.clanId === clan, x.clan_memberships.leftAt != null]).sort(), [[false, false], [true, true]]);
  assert.equal((await db.query.players.findFirst({ where: eq(s.players.id, bob.playerId) }))!.banned, false, 'not a platform ban');
  assert.equal((await ban(true)).ok, false, 'already banned');
  assert.equal((await ban(true, owner.playerId)).ok, false, 'never the owner');
  assert.equal((await ban(true, staff.playerId)).ok, false, 'never yourself');
  assert.deepEqual(await ban(false), { ok: true, ownerTold: true });
  assert.equal((await ban(false)).ok, false, 'nothing left to lift');
  assert.equal((await logOf('platform_clan_banned')).length, 1);
  assert.equal((await logOf('platform_clan_unbanned')).length, 1);
});

test('people: one row a person, with staff who have no character and bans who have left', async () => {
  const unclaimed = `Unclaimed ${n}`; // person() moves n on
  const now = Date.now();
  const at = (days: number) => new Date(now - days * 86_400_000).toISOString();
  await seat(clan, bob.playerId, `Bob Alt ${n}`, { kind: 'guest', playedAt: at(1) });
  // Somebody nobody has signed in as, known only by their character.
  const [nameless] = await db.insert(s.players).values({}).returning();
  await seat(clan, nameless.id, unclaimed, { playedAt: at(40) });
  const gone = await person('Gone');
  await seat(clan, gone.playerId, `Gone ${n}`, { leftAt: at(5), playedAt: at(5) });
  await db.insert(s.clanBans).values({ clanId: clan, playerId: gone.playerId, reason: 'spam' });
  // A second login of Bob's holds the role: the row must name it, or a change would miss it.
  const [second] = await db.insert(s.users).values({ displayName: 'Bob again', discordId: String(BigInt("900000000000000000") + BigInt(n)), playerId: bob.playerId }).returning();
  await db.insert(s.clanStaff).values({ clanId: clan, userId: second.id, role: 'moderator' });

  const names = async (filter: Parameters<typeof R.staffClanPeople>[1]['filter'], q?: string) => (await R.staffClanPeople(clan, { filter, q, now })).rows.map((r) => r.name);
  assert.deepEqual(await names('current'), ['Marrow', 'Bob', unclaimed]);
  assert.deepEqual(await names('staff'), ['Marrow', 'Bob']);
  assert.deepEqual(await names('away'), [unclaimed]);
  assert.deepEqual(await names('banned'), ['Gone']);
  assert.deepEqual(await names('current', 'bob alt'), ['Bob'], 'found by any of their characters');
  const all = await R.staffClanPeople(clan, { filter: 'all', now });
  assert.deepEqual([all.counts.current, all.counts.left, all.counts.all], [3, 1, 4]);
  const row = all.rows.find((r) => r.name === 'Bob')!;
  assert.deepEqual([row.role, row.userId, row.characters.length], ['moderator', second.id, 2]);
  assert.equal(await R.playedThisWeek(clan, now), 1);
});

test('last seen counts signing in and playing, and says nothing when nothing does', async () => {
  const at = new Date(Date.now() - 3 * 86_400_000).toISOString();
  await db.update(s.users).set({ lastLoginAt: at }).where(eq(s.users.id, owner.userId));
  const seen = await R.staffLastSeen(clan, [{ userId: owner.userId }, { userId: bob.userId }]);
  assert.equal(seen.get(owner.userId), Date.parse(at));
  assert.equal(seen.has(bob.userId), false);
});

test('staff notes stay out of the clan’s own log, and only the writer or root deletes one', async () => {
  const made = await N.addStaffNote({ clanId: clan }, staff.userId, '  Ask about Gold in January  ');
  assert.ok(made.ok);
  assert.deepEqual((await N.listStaffNotes({ clanId: clan })).map((x) => [x.body, x.author]), [['Ask about Gold in January', 'Anvil Staff']]);
  assert.deepEqual(await N.listStaffNotes({ clanId: other }), []);
  assert.equal((await db.select().from(s.clanAuditLog)).length, 0);
  assert.equal((await N.addStaffNote({ clanId: clan }, staff.userId, ' ')).ok, false);
  assert.equal((await N.addStaffNote({ playerId: 9_999_999 }, staff.userId, 'x')).ok, false);
  assert.equal(await N.deleteStaffNote(made.id, { userId: bob.userId, root: false }), 'not-yours');
  assert.equal(await N.deleteStaffNote(made.id, { userId: bob.userId, root: true }), 'ok');
  assert.equal(await N.deleteStaffNote(made.id, { userId: staff.userId, root: false }), 'missing');
});

test('extending a trial moves its end, and only while one is running', async () => {
  await assert.rejects(T.extendPlanTrial(clan, 14, staff.userId), /No plan trial is running/);
  const t = await T.grantTrial({ kind: 'plan', clanId: clan, tier: 'silver', days: 10, actorUserId: staff.userId });
  const { endsAt } = await T.extendPlanTrial(clan, 14, staff.userId);
  assert.equal(endsAt.getTime() - t.endsAt.getTime(), 14 * 86_400_000);
  await assert.rejects(T.extendPlanTrial(clan, 360, staff.userId), /at most/);
  await assert.rejects(T.extendPlanTrial(clan, 0, staff.userId));
  assert.equal((await logOf('owner_trial_extended')).length, 1);
  await T.revokeTrial(t.id, staff.userId);
  await assert.rejects(T.extendPlanTrial(clan, 14, staff.userId), /No plan trial is running/);
});
