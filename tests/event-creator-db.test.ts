// "Can create events" (Staff & roles): the real save route, the real create route and the grant behind
// them, called as each kind of person, against a real database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('event-creator');
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
const users: Record<string, number> = {};
let clanId = 0;

/** An admin_session cookie as the login would set it (lib/auth sign). */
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

const request = (as: string, path: string, method: string, body: unknown, slug = 'maker') =>
  new Request(`https://example.test${path}`, {
    method,
    headers: { cookie: session(users[as]), 'Content-Type': 'application/json', ...clanHeaders(slug) },
    body: JSON.stringify(body),
  });

async function create(as: string, extra: Record<string, unknown> = {}, slug = 'maker') {
  const { POST } = await import('../src/app/api/events/route.ts');
  const req = request(as, '/api/events', 'POST', { name: 'Test bingo', boardSize: 3, ...extra }, slug);
  return inRequest(req, () => POST(req));
}

async function save(as: string, target: string, body: Record<string, unknown>) {
  const { PUT } = await import('../src/app/api/admin/users/[userId]/route.ts');
  const req = request(as, `/api/admin/users/${users[target]}`, 'PUT', body);
  return inRequest(req, () => PUT(req, { params: Promise.resolve({ userId: String(users[target]) }) }));
}

async function hideTiles(as: string, eventId: number) {
  const { POST } = await import('../src/app/api/events/[eventId]/owner/route.ts');
  const req = request(as, `/api/events/${eventId}/owner`, 'POST', { ownerOnly: true });
  return inRequest(req, () => POST(req, { params: Promise.resolve({ eventId: String(eventId) }) }));
}

async function ticks(who: string) {
  const row = await db.query.clanStaff.findFirst({ where: eq(s.clanStaff.userId, users[who]) });
  return { tiles: row?.canEditTiles, create: row?.canCreateEvents };
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  const [clan] = await db.insert(s.hosts).values({ slug: 'maker', name: 'Maker', status: 'active' }).returning();
  await db.insert(s.hosts).values({ slug: 'elsewhere', name: 'Elsewhere', status: 'active' });
  clanId = clan.id;
  for (const role of ['admin', 'treasurer', 'member']) {
    const [p] = await db.insert(s.players).values({ displayName: role }).returning();
    const [u] = await db.insert(s.users).values({ displayName: role, discordId: `d-${role}`, playerId: p.id }).returning();
    await db.insert(s.clanStaff).values({ clanId, userId: u.id, role });
    users[role] = u.id;
  }
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('editing tiles alone does not make events; the new tick does, and brings tiles with it', async () => {
  assert.equal((await save('admin', 'treasurer', { canEditTiles: true })).status, 200);
  assert.equal((await create('treasurer')).status, 401);

  assert.equal((await save('admin', 'member', { canCreateEvents: true })).status, 200);
  assert.deepEqual(await ticks('member'), { tiles: true, create: true });
  assert.equal((await save('admin', 'treasurer', { canCreateEvents: true })).status, 200);
  for (const who of ['admin', 'treasurer', 'member']) {
    const res = await create(who);
    assert.equal(res.status, 201, who);
    const made = (await res.json()) as { id: number; clanId: number; ownerUserId: number | null };
    assert.equal(made.clanId, clanId);
    // Only an admin organizes what they make: the organizer can hide the tiles from other staff.
    assert.equal(made.ownerUserId, who === 'admin' ? users[who] : null);
    assert.equal((await hideTiles(who, made.id)).status, who === 'admin' ? 200 : 403, who);
  }
});

test('it holds in this clan only, and cannot be handed out by whoever holds it', async () => {
  assert.equal((await create('treasurer', {}, 'elsewhere')).status, 401);
  assert.notEqual((await save('treasurer', 'member', { canCreateEvents: true })).status, 200);
});

test('running with other clans, or past this one, stays with admins', async () => {
  assert.equal((await create('treasurer', { teamFormation: 'per_clan' })).status, 403);
  assert.equal((await create('treasurer', { visibility: 'public' })).status, 403);
  assert.equal((await create('admin', { visibility: 'public' })).status, 201);
});

test('unticking tiles takes creating away, and ticking tiles again does not bring it back', async () => {
  await save('admin', 'treasurer', { canEditTiles: false });
  assert.deepEqual(await ticks('treasurer'), { tiles: false, create: false });
  assert.equal((await create('treasurer')).status, 401);
  await save('admin', 'treasurer', { canEditTiles: true });
  assert.deepEqual(await ticks('treasurer'), { tiles: true, create: false });
  // A path that clears only the tile flag (rank rules) leaves nothing usable behind.
  await db.update(s.clanStaff).set({ canCreateEvents: true, canEditTiles: false }).where(eq(s.clanStaff.userId, users.treasurer));
  assert.equal((await create('treasurer')).status, 401);
});

test('changing the role keeps both ticks', async () => {
  await save('admin', 'member', { role: 'moderator' });
  assert.deepEqual(await ticks('member'), { tiles: true, create: true });
});
