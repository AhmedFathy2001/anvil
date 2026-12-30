// Taking somebody off a board takes their sign-up with them, and adding them back brings it back: the
// real routes, against a real database. A player and their sign-up are two rows, and removing only the
// player left somebody listed as in and owing the fee with nothing left to press.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('remove-player');
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
const users: Record<string, number> = {};
const seats: Record<string, number> = {};
let host = 0;
let E = 0;
let running = 0;
let team = 0;
let runningTeam = 0;

function session(userId: number): string {
  const payload = JSON.stringify({ userId, iat: Date.now(), sessionVersion: 0 });
  const sig = crypto.createHmac('sha256', process.env.ADMIN_SESSION_SECRET || 'dev-admin-secret').update(payload).digest('hex');
  return `admin_session=${Buffer.from(payload).toString('base64')}.${sig}`;
}

async function inRequest<T>(req: Request, fn: () => Promise<T>): Promise<T> {
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookiesAdapter } = await import('next/dist/server/web/spec-extension/adapters/request-cookies.js');
  const { HeadersAdapter } = await import('next/dist/server/web/spec-extension/adapters/headers.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const store = {
    type: 'request',
    phase: 'render',
    headers: HeadersAdapter.seal(new Headers(req.headers)),
    cookies: RequestCookiesAdapter.seal(new RequestCookies(new Headers({ cookie: req.headers.get('cookie') ?? '' }))),
  };
  return workAsyncStorage.run({ route: '/test' } as never, () => workUnitAsyncStorage.run(store as never, fn));
}

type Handler = (req: Request, ctx: { params: Promise<never> }) => Promise<Response>;
async function call(handler: unknown, as: string, method: string, params: Record<string, string>, body?: unknown, query = '') {
  const req = new Request(`https://example.test/api/x${query}`, {
    method,
    headers: { cookie: session(users[as]), 'Content-Type': 'application/json', ...clanHeaders('host') },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return inRequest(req, () => (handler as Handler)(req, { params: Promise.resolve(params) as Promise<never> }));
}


const players = () => import('../src/app/api/events/[eventId]/players/route.ts');
const add = async (rows: unknown[], ev = E, t: number | null = null) =>
  call((await players()).POST, 'admin', 'POST', { eventId: String(ev) }, rows, t ? `?teamId=${t}` : '');
const remove = async (id: number, as = 'admin', ev = E) => call((await players()).DELETE, as, 'DELETE', { eventId: String(ev) }, undefined, `?playerId=${id}`);
const signupOf = async (seat: number, ev = E) => {
  const row = await db.query.eventSignups.findFirst({ where: and(eq(s.eventSignups.eventId, ev), eq(s.eventSignups.clanMemberId, seat)) });
  const fee = row ? await db.query.signupFees.findFirst({ where: eq(s.signupFees.signupId, row.id) }) : undefined;
  return { id: row?.id, status: row?.status, fee: fee?.status ?? null };
};
const playerOf = (seat: number, ev = E) => db.query.eventParticipants.findFirst({ where: and(eq(s.eventParticipants.eventId, ev), eq(s.eventParticipants.clanMemberId, seat)) });

async function character(name: string, playerId: number, claimed: boolean) {
  const [a] = await db.insert(s.accounts).values({ playerId, rsn: name, rsnNormalized: name.toLowerCase(), claimedAt: claimed ? new Date().toISOString() : null }).returning();
  const [m] = await db.insert(s.clanMemberships).values({ clanId: host, accountId: a.id, kind: 'member' }).returning();
  seats[name] = m.id;
  return a.id;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  const [h] = await db.insert(s.hosts).values({ slug: 'host', name: 'Host', status: 'active' }).returning();
  host = h.id;
  for (const [name, role] of [['admin', 'admin'], ['mod', 'moderator'], ['Drenvox', 'member'], ['Cap', 'member'], ['Swapper', 'member']] as const) {
    const [p] = await db.insert(s.players).values({ displayName: name }).returning();
    const [u] = await db.insert(s.users).values({ displayName: name, discordId: `d-${name}`, playerId: p.id }).returning();
    await db.insert(s.clanStaff).values({ clanId: host, userId: u.id, role });
    users[name] = u.id;
    if (role === 'member') await character(name, p.id, true);
    if (name === 'Swapper') await character('Swap Alt', p.id, true);
  }
  const at = (days: number) => new Date(Date.now() + days * 86400_000).toISOString();
  const ev = { clanId: host, boardSize: 3, signupFee: 15_000_000 };
  [E, running] = (await db.insert(s.events).values([{ ...ev, name: 'Soon', startDate: at(20) }, { ...ev, name: 'On now', startDate: at(-1), endDate: at(5) }]).returning()).map((e) => e.id);
  [team, runningTeam] = (await db.insert(s.teams).values([{ eventId: E, name: 'Red', color: '#c00' }, { eventId: running, name: 'Blue', color: '#00c' }]).returning()).map((t) => t.id);
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a name added by mistake and removed is gone from the board and the sign-ups, fee and all', async () => {
  assert.equal((await add([{ clanMemberId: seats.Drenvox }, { name: 'Dre' }], E, team)).status, 201);
  const dre = await db.query.eventParticipants.findFirst({ where: and(eq(s.eventParticipants.eventId, E), eq(s.eventParticipants.name, 'Dre')) });
  assert.ok(dre?.clanMemberId);
  assert.deepEqual({ ...(await signupOf(dre.clanMemberId)), id: 0 }, { id: 0, status: 'approved', fee: 'pending' });

  // On a team, before the start: removed in one go.
  assert.equal((await remove(dre.id, 'mod')).status, 401);
  assert.equal((await remove(dre.id)).status, 200);
  assert.equal(await playerOf(dre.clanMemberId), undefined);
  assert.deepEqual({ ...(await signupOf(dre.clanMemberId)), id: 0 }, { id: 0, status: 'withdrawn', fee: null });
  // Nobody else is touched.
  assert.ok(await playerOf(seats.Drenvox));
  assert.equal((await signupOf(seats.Drenvox)).status, 'approved');
});

test('added again by hand, they are in again and owe the fee again', async () => {
  const p = await playerOf(seats.Drenvox);
  assert.equal((await remove(p!.id)).status, 200);
  const closed = await signupOf(seats.Drenvox);
  assert.equal(closed.status, 'withdrawn');
  assert.equal((await add([{ clanMemberId: seats.Drenvox }])).status, 201);
  assert.deepEqual(await signupOf(seats.Drenvox), { id: closed.id, status: 'approved', fee: 'pending' });
});

test('a fee already paid is kept for the refund, and still counts if they come back', async () => {
  const su = await signupOf(seats.Drenvox);
  await db.update(s.signupFees).set({ status: 'confirmed' }).where(eq(s.signupFees.signupId, su.id!));
  await remove((await playerOf(seats.Drenvox))!.id);
  assert.deepEqual(await signupOf(seats.Drenvox), { id: su.id, status: 'withdrawn', fee: 'confirmed' });
  await add([{ clanMemberId: seats.Drenvox }]);
  assert.deepEqual(await signupOf(seats.Drenvox), { id: su.id, status: 'approved', fee: 'confirmed' });
});

test('filling the board automatically never reopens a closed sign-up', async () => {
  const { backfillApprovedSignups } = await import('../src/lib/enroll.ts');
  await remove((await playerOf(seats.Drenvox))!.id);
  await backfillApprovedSignups(E, [seats.Drenvox]);
  assert.equal((await signupOf(seats.Drenvox)).status, 'withdrawn');
});

test('a captain is not removed from under their team', async () => {
  await add([{ clanMemberId: seats.Cap }], E, team);
  await db.update(s.teams).set({ captainUserId: users.Cap }).where(eq(s.teams.id, team));
  const cap = await playerOf(seats.Cap);
  const res = await remove(cap!.id);
  assert.equal(res.status, 409);
  assert.match(((await res.json()) as { error: string }).error, /captain of Red/);
  assert.equal((await signupOf(seats.Cap)).status, 'approved');
});

test('mid-draft, nobody comes off a team', async () => {
  await db.update(s.teams).set({ captainUserId: null }).where(eq(s.teams.id, team));
  await db.update(s.events).set({ draftStatus: 'active' }).where(eq(s.events.id, E));
  assert.equal((await remove((await playerOf(seats.Cap))!.id)).status, 409);
  await db.update(s.events).set({ draftStatus: 'none' }).where(eq(s.events.id, E));
  assert.equal((await remove((await playerOf(seats.Cap))!.id)).status, 200);
});

test('a player tracked on another character closes the sign-up they made', async () => {
  await add([{ clanMemberId: seats.Swapper }]);
  const p = await playerOf(seats.Swapper);
  const alt = await db.query.clanMemberships.findFirst({ where: eq(s.clanMemberships.id, seats['Swap Alt']) });
  await db.update(s.eventParticipants).set({ clanMemberId: alt!.id, accountId: alt!.accountId, name: 'Swap Alt' }).where(eq(s.eventParticipants.id, p!.id));
  await remove(p!.id);
  assert.equal((await signupOf(seats.Swapper)).status, 'withdrawn');
});

test('once it is running, removing goes through the reset and closes the sign-up too', async () => {
  await add([{ clanMemberId: seats.Cap }], running, runningTeam);
  const p = await playerOf(seats.Cap, running);
  assert.equal((await remove(p!.id, 'admin', running)).status, 409);
  const { POST } = await import('../src/app/api/events/[eventId]/players/reset/route.ts');
  assert.equal((await call(POST, 'admin', 'POST', { eventId: String(running) }, { playerId: p!.id, drop: true })).status, 200);
  assert.equal(await playerOf(seats.Cap, running), undefined);
  assert.equal((await signupOf(seats.Cap, running)).status, 'withdrawn');
});
