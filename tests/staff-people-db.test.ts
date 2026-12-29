// The staff People pages against a real database: the search with past names, the views, one person's
// extras, signing out, and a message (lib/platformView, staffPersonView, staffPeopleActions, staffMessage).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('staff-people');
type Loaded = Awaited<ReturnType<typeof loadDb>>;
let db: Loaded['db'];
let s: Loaded['schema'];
let pool: Loaded['pool'];
let V: typeof import('../src/lib/platformView.ts');
let X: typeof import('../src/lib/staffPersonView.ts');
let A: typeof import('../src/lib/staffPeopleActions.ts');
let M: typeof import('../src/lib/staffMessage.ts');
let D: typeof import('../src/lib/duplicatePeople.ts');

let clan: number;
let vesper: number;
let vesperLogin: number;
let synced: number;
let operator: { playerId: number; userId: number };
const sent: { userId: number; description: string; onlyClanId: number }[] = [];

before(async () => {
  await resetDatabase(DB);
  ({ db, schema: s, pool } = await loadDb());
  V = await import('../src/lib/platformView.ts');
  X = await import('../src/lib/staffPersonView.ts');
  A = await import('../src/lib/staffPeopleActions.ts');
  M = await import('../src/lib/staffMessage.ts');
  D = await import('../src/lib/duplicatePeople.ts');
  M.staffMessageDeps.dm = async (userId, msg, _path, onlyClanId) => {
    sent.push({ userId, description: msg.description, onlyClanId });
    return true;
  };

  const [h] = await db.insert(s.hosts).values({ slug: 'regs', name: 'Falador Regulars' }).returning();
  await db.insert(s.clans).values({ id: h.id } as never).onConflictDoNothing();
  clan = h.id;
  const person = async (name: string | null, createdAt?: string) => (await db.insert(s.players).values({ displayName: name, ...(createdAt ? { createdAt } : {}) } as never).returning())[0].id;
  vesper = await person('Vesper', '2026-01-01 00:00:00');
  synced = await person(null);
  const op = await person('Operator');
  const login = async (name: string, discordId: string, playerId: number, extra = {}) => (await db.insert(s.users).values({ displayName: name, discordUsername: name.toLowerCase(), discordId, playerId, ...extra } as never).returning())[0].id;
  vesperLogin = await login('Vesper', '800000000000000001', vesper);
  operator = { playerId: op, userId: await login('Operator', '800000000000000002', op, { platformRole: 'staff' }) };
  const acct = async (rsn: string, playerId: number, extra = {}) => (await db.insert(s.accounts).values({ rsn, rsnNormalized: rsn.toLowerCase().replace(/_/g, ' '), playerId, ...extra } as never).returning())[0].id;
  const main = await acct('Vesper Two', vesper, { previousRsns: JSON.stringify(['Grey Heron']) });
  await acct('Grey_Heron', synced);
  await db.insert(s.clanMemberships).values({ clanId: clan, accountId: main, kind: 'member' } as never);
  await db.insert(s.clanStaff).values({ clanId: clan, userId: vesperLogin, role: 'moderator' });
});
after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('one search finds a person by a past name and says which', async () => {
  const { rows } = await V.browsePeople({ q: 'grey heron' });
  const v = rows.find((r) => r.playerId === vesper)!;
  assert.deepEqual([v.wasCalled, v.characters, v.clanNames, v.login?.userId], [['Grey Heron'], ['Vesper Two'], ['Falador Regulars'], vesperLogin]);
  assert.deepEqual(rows.find((r) => r.playerId === synced)!.wasCalled, [], 'a current name is not a past one');
});

test('a LIKE wildcard in a search is only a character', async () => {
  assert.equal((await V.browsePeople({ q: 'grey%heron' })).rows.some((r) => r.playerId === vesper), false);
});

test('new this week, and an exact list, keep the pager honest', async () => {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const fresh = await V.browsePeople({ createdSince: since });
  assert.equal(fresh.rows.some((r) => r.playerId === vesper), false);
  assert.equal(fresh.total, 2);
  assert.equal((await V.browsePeople({ onlyIds: [] })).total, 0);
  assert.deepEqual((await V.browsePeople({ onlyIds: [synced] })).rows.map((r) => r.playerId), [synced]);
});

test('possible duplicates from the database: the past name is the sign', async () => {
  const maybe = await D.possibleDuplicates();
  assert.equal(maybe.get(vesper)?.playerId, synced);
  assert.equal(maybe.get(synced)?.playerId, vesper);
  assert.equal(maybe.has(operator.playerId), false);
});

test('signing somebody out ends their sessions, is logged on them, and needs a reason', async () => {
  const actor = { userId: operator.userId, role: 'staff' as const };
  assert.equal((await A.signOutEverywhere({ playerId: vesper, reason: ' ', actor })).ok, false);
  assert.deepEqual(await A.signOutEverywhere({ playerId: vesper, reason: 'shared a login', actor }), { ok: true, logins: 1 });
  assert.equal((await db.query.users.findFirst({ where: eq(s.users.id, vesperLogin) }))!.sessionVersion, 1);
  assert.equal((await A.signOutEverywhere({ playerId: synced, reason: 'x', actor })).ok, false, 'no login');
  const extras = await X.staffPersonExtras(vesper, vesperLogin);
  assert.deepEqual(extras.actions.map((a) => [a.eventType, a.notes]), [['platform_signed_out', 'shared a login']]);
});

test('only root signs out another operator', async () => {
  const other = { userId: vesperLogin, role: 'staff' as const };
  const res = await A.signOutEverywhere({ playerId: operator.playerId, reason: 'x', actor: other });
  assert.equal(res.ok ? 200 : res.status, 403);
  assert.equal((await A.signOutEverywhere({ playerId: operator.playerId, reason: 'x', actor: { ...other, role: 'root' } })).ok, true);
});

test('a message goes to their login by Anvil’s bot only, and no clan’s log has it', async () => {
  assert.deepEqual(await M.messagePerson(vesper, operator.userId, ' Hello '), { ok: true, via: 'discord' });
  assert.deepEqual(sent, [{ userId: vesperLogin, description: 'Hello', onlyClanId: 0 }]);
  const [log] = await db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.eventType, 'platform_person_messaged'));
  assert.deepEqual([log.clanId, log.notes], [null, 'Hello']);
  assert.equal((await M.messagePerson(synced, operator.userId, 'Hello')).ok, false, 'nowhere to write');
});

test('a person’s extras: roles name the login that holds them, characters their past names', async () => {
  const x = await X.staffPersonExtras(vesper, vesperLogin);
  assert.deepEqual(x.roles, [{ clanId: clan, userId: vesperLogin, role: 'moderator' }]);
  assert.deepEqual(x.characters.map((c) => [c.rsn, c.past, c.claimed]), [['Vesper Two', ['Grey Heron'], false]]);
  assert.equal(x.logins[0].discordUsername, 'vesper');
});
