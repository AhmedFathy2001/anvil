// Links that hand one board job to a helper from outside the clan (lib/eventStaffInvites): one use, one
// week, one event, and nothing left behind when the job is taken back.
//
// Run: TEST_DATABASE_URL=postgres://… npm run test:staffinvites

import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('event-staff-invites');

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let I: typeof import('../src/lib/eventStaffInvites.ts');
let E: typeof import('../src/lib/eventEditors.ts');
let clanId: number;
let event: { id: number; clanId: number };
let other: { id: number; clanId: number };
let userN = 0;
let maker: number;

const person = async () => {
  userN += 1;
  const [u] = await db.insert(s.users).values({ displayName: `u${userN}`, discordId: `d${userN}` }).returning();
  return u.id;
};
const link = async (role: 'editor' | 'treasurer' = 'editor') => {
  await I.createStaffInvite(event.id, role, maker);
  const [open] = await I.openStaffInvites(event.id, maker);
  return { id: open.id, token: open.path!.split('/').pop()! };
};
const grants = (userId: number) => db.select().from(s.eventEditors).where(eq(s.eventEditors.userId, userId));
const staffRow = async (userId: number) =>
  (await db.select().from(s.clanStaff).where(and(eq(s.clanStaff.clanId, clanId), eq(s.clanStaff.userId, userId))))[0];

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  I = await import('../src/lib/eventStaffInvites.ts');
  E = await import('../src/lib/eventEditors.ts');
  const [clan] = await db.insert(s.clans).values({ slug: 'host', name: 'Host Clan' }).returning();
  clanId = clan.id;
  [event, other] = await db
    .insert(s.events)
    .values([{ clanId, name: 'Bingo', boardSize: 5 }, { clanId, name: 'Other', boardSize: 5 }])
    .returning({ id: s.events.id, clanId: s.events.clanId });
});

// The admin who makes the links, back in standing before each test.
beforeEach(async () => {
  maker = await person();
  await db.insert(s.clanStaff).values({ clanId, userId: maker, role: 'admin' });
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a link gives the one job on the one event, and no clan-wide role', async () => {
  const user = await person();
  const { token } = await link('editor');
  assert.deepEqual(await I.acceptStaffInvite(event, token, user), { ok: true, role: 'editor' });
  const mine = await grants(user);
  assert.deepEqual(mine.map((g) => [g.eventId, g.role]), [[event.id, 'editor']]);
  const row = await staffRow(user);
  assert.equal(row?.role, 'editor');
  // The scope is what keeps it to the boards they were named on.
  assert.equal(row?.editorScope, 'assigned');
});

test('a link works once, even when two people open it together', async () => {
  const [a, b] = [await person(), await person()];
  const { token } = await link('treasurer');
  const out = await Promise.all([I.acceptStaffInvite(event, token, a), I.acceptStaffInvite(event, token, b)]);
  assert.equal(out.filter((o) => o.ok).length, 1);
  assert.equal((await grants(a)).length + (await grants(b)).length, 1);
});

test('turned off, out of date, wrong event and made-up links are all refused', async () => {
  const user = await person();
  const off = await link();
  assert.equal(await I.revokeStaffInvite(other.id, off.id), false);
  assert.equal(await I.revokeStaffInvite(event.id, off.id), true);
  assert.equal((await I.acceptStaffInvite(event, off.token, user)).ok, false);

  const old = await link();
  await db.update(s.eventStaffInvites).set({ expiresAt: '2020-01-01T00:00:00.000Z' }).where(eq(s.eventStaffInvites.id, old.id));
  assert.equal((await I.acceptStaffInvite(event, old.token, user)).ok, false);
  assert.ok(!(await I.openStaffInvites(event.id, maker)).some((i) => i.id === old.id));

  const elsewhere = await link();
  assert.equal((await I.acceptStaffInvite(other, elsewhere.token, user)).ok, false);
  assert.equal((await I.acceptStaffInvite(event, 'nope', user)).ok, false);
  assert.equal((await grants(user)).length, 0);
});

test('taking the job back leaves an outsider nothing in the clan', async () => {
  const user = await person();
  const { token } = await link('editor');
  await I.acceptStaffInvite(event, token, user);
  await E.revokeEventEditor(event.id, user, 'editor');
  assert.equal((await grants(user)).length, 0);
  assert.equal(await staffRow(user), undefined);
});

test('only the admin who made a link sees it; another admin sees that it exists', async () => {
  const { id } = await link();
  const seen = (await I.openStaffInvites(event.id, await person())).find((i) => i.id === id);
  assert.ok(seen);
  assert.equal(seen.path, null);
});

test('a link dies with its maker’s standing', async () => {
  const user = await person();
  const { token } = await link();
  await db.update(s.clanStaff).set({ role: 'moderator' }).where(eq(s.clanStaff.userId, maker));
  assert.equal((await I.acceptStaffInvite(event, token, user)).ok, false);
  await db.delete(s.clanStaff).where(eq(s.clanStaff.userId, maker));
  assert.equal((await I.acceptStaffInvite(event, token, user)).ok, false);
  assert.equal((await grants(user)).length, 0);
});

test('hiding a race from event staff stops tile links an admin made, not prize links', async () => {
  const [race] = await db.insert(s.events).values({ clanId, name: 'Race', boardSize: 5, format: 'tilerace' }).returning({ id: s.events.id, clanId: s.events.clanId });
  await I.createStaffInvite(race.id, 'treasurer', maker);
  await I.createStaffInvite(race.id, 'editor', maker);
  const open = await I.openStaffInvites(race.id, maker);
  const token = (role: string) => open.find((i) => i.role === role)!.path!.split('/').pop()!;
  await db.update(s.events).set({ rules: JSON.stringify({ raceHideAhead: 'staff' }) }).where(eq(s.events.id, race.id));
  assert.equal((await I.acceptStaffInvite(race, token('editor'), await person())).ok, false);
  assert.equal((await I.acceptStaffInvite(race, token('treasurer'), await person())).ok, true);
});

test('a link dies when Anvil bans its maker, by login or by person', async () => {
  const user = await person();
  const { token } = await link();
  const [p] = await db.insert(s.players).values({ displayName: 'Banned maker', banned: true }).returning();
  await db.update(s.users).set({ playerId: p.id }).where(eq(s.users.id, maker));
  assert.equal((await I.acceptStaffInvite(event, token, user)).ok, false);
  await db.update(s.users).set({ playerId: null, banned: true }).where(eq(s.users.id, maker));
  assert.equal((await I.acceptStaffInvite(event, token, user)).ok, false);
  await db.update(s.users).set({ banned: false }).where(eq(s.users.id, maker));
  assert.equal((await I.acceptStaffInvite(event, token, user)).ok, true);
});
