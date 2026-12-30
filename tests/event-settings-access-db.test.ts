// "Can change event settings", given three ways (every event, one event, a co-host's staff): the real
// routes called as each kind of person, against a real database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('event-settings-access');
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
const users: Record<string, number> = {};
let host = 0;
let guestClan = 0;
let A = 0; // co-hosted, and where the one-event job is given
let B = 0;
let cohost = 0;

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

const patch = async (as: string, id: number, body: unknown) => call((await import('../src/app/api/events/[eventId]/route.ts')).PATCH, as, 'PATCH', { eventId: String(id) }, body);
const tick = async (target: string, body: unknown, as = 'admin') =>
  call((await import('../src/app/api/admin/users/[userId]/route.ts')).PUT, as, 'PUT', { userId: String(users[target]) }, body);
const staffRow = (who: string) => db.query.clanStaff.findFirst({ where: and(eq(s.clanStaff.clanId, host), eq(s.clanStaff.userId, users[who])) });

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  const [h] = await db.insert(s.hosts).values({ slug: 'host', name: 'Host', status: 'active' }).returning();
  const [g] = await db.insert(s.hosts).values({ slug: 'guests', name: 'Guests', status: 'active' }).returning();
  host = h.id;
  guestClan = g.id;
  const people: [string, number | null, string][] = [
    ['admin', host, 'admin'], ['boss', host, 'admin'], ['owner', host, 'owner'], ['mod', host, 'moderator'], ['every', host, 'member'], ['one', host, 'member'], ['tiler', host, 'member'], ['scoped', host, 'member'],
    ['coMod', guestClan, 'moderator'], ['coTreasurer', guestClan, 'treasurer'], ['coTiler', guestClan, 'member'], ['outsider', null, ''],
  ];
  for (const [name, clanId, role] of people) {
    const [p] = await db.insert(s.players).values({ displayName: name }).returning();
    const [u] = await db.insert(s.users).values({ displayName: name, discordId: `d-${name}`, playerId: p.id }).returning();
    if (clanId) await db.insert(s.clanStaff).values({ clanId, userId: u.id, role });
    users[name] = u.id;
  }
  await db.update(s.clanStaff).set({ canEditTiles: true }).where(eq(s.clanStaff.userId, users.coTiler));
  const start = new Date(Date.now() + 20 * 86400_000).toISOString();
  const ev = { clanId: host, boardSize: 3, startDate: start, endDate: null, tilesRevealed: 0 };
  [A, B] = (await db.insert(s.events).values([{ ...ev, name: 'A' }, { ...ev, name: 'B' }]).returning()).map((e) => e.id);
  await db.insert(s.tiles).values([0, 1].map((position) => ({ eventId: A, position, label: `Secret ${position}` })));
  const [c] = await db.insert(s.eventCohosts).values({ eventId: A, clanId: guestClan, status: 'accepted' }).returning();
  cohost = c.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('nobody has it until it is given', async () => {
  for (const who of ['mod', 'every', 'one', 'coMod', 'outsider']) assert.equal((await patch(who, A, { name: 'x' })).status, 401, who);
});

test('ticked on Staff & roles: every event, and only the settings', async () => {
  assert.equal((await tick('every', { canEditSettings: true })).status, 200);
  for (const id of [A, B]) {
    const res = await patch('every', id, { name: `Named ${id}`, rules: { teamChoice: true } });
    assert.equal(res.status, 200);
    const row = (await res.json()) as Record<string, unknown>;
    assert.equal(row.name, `Named ${id}`);
    assert.ok(!('friendsToken' in row));
  }
  for (const body of [{ signupFee: 5 }, { addedPrizePool: 5 }, { action: 'start' }, { action: 'force-end' }, { action: 'change-type', format: 'tilerace', boardSize: 9 }, { rules: { battleship: {} } }]) {
    assert.equal((await patch('every', A, body)).status, 403, JSON.stringify(body));
  }
  const { DELETE } = await import('../src/app/api/events/[eventId]/route.ts');
  assert.ok([401, 403].includes((await call(DELETE, 'every', 'DELETE', { eventId: String(A) })).status));
  const editors = await import('../src/app/api/events/[eventId]/editors/route.ts');
  assert.equal((await call(editors.POST, 'every', 'POST', { eventId: String(A) }, { userId: users.one, role: 'settings' })).status, 401);
  const cohosts = await import('../src/app/api/events/[eventId]/co-hosts/route.ts');
  assert.equal((await call(cohosts.GET, 'every', 'GET', { eventId: String(A) })).status, 401);
  assert.equal((await call(cohosts.PATCH, 'every', 'PATCH', { eventId: String(A) }, { cohostId: cohost, staffCanEditSettings: true })).status, 403);
  assert.ok([401, 403].includes((await tick('one', { canEditSettings: true }, 'every')).status));
});

test('the settings with their own routes follow the same say', async () => {
  const p = { eventId: String(A) };
  const rulebook = await import('../src/app/api/admin/events/[eventId]/rulebook/route.ts');
  const fields = await import('../src/app/api/admin/events/[eventId]/signup-fields/route.ts');
  const chat = await import('../src/app/api/admin/events/[eventId]/chat-feed/route.ts');
  const enroll = await import('../src/app/api/admin/events/[eventId]/auto-enroll/route.ts');
  const survey = await import('../src/app/api/events/[eventId]/survey/questions/route.ts');
  for (const [who, yes] of [['every', true], ['one', false]] as const) {
    const is = (status: number, what: string) => assert.equal(status === 200, yes, `${who} ${what} ${status}`);
    is((await call(rulebook.PATCH, who, 'PATCH', p, { rulebook: 'Be nice' })).status, 'rulebook');
    is((await call(fields.GET, who, 'GET', p)).status, 'fields');
    is((await call(chat.GET, who, 'GET', p)).status, 'chat');
    is((await call(enroll.GET, who, 'GET', p)).status, 'enrol');
    is((await call(survey.PUT, who, 'PUT', p, { stage: 'signup', questions: [] })).status, 'sign-up questions');
    // The survey after the event is not a setting.
    assert.equal((await call(survey.PUT, who, 'PUT', p, { stage: 'after', questions: [] })).status, 401);
  }
});

test('once it is over, the settings with their own routes are an admin\'s to save', async () => {
  const load = async (path: string) => (await import(`../src/app/api/${path}/route.ts`)) as Record<string, unknown>;
  const [C] = await db.insert(s.events).values({ clanId: host, name: 'Over', boardSize: 3, startDate: '2026-01-01T00:00:00.000Z', endDate: '2026-01-08T00:00:00.000Z' }).returning();
  const p = { eventId: String(C.id) };
  const saves: [string, string, unknown][] = [
    ['admin/events/[eventId]/rulebook', 'PATCH', { rulebook: 'x' }],
    ['admin/events/[eventId]/signup-fields', 'PATCH', { fields: { bosses: false } }],
    ['admin/events/[eventId]/chat-feed', 'PUT', { staffReadTeamChats: true }],
    ['admin/events/[eventId]/auto-enroll', 'POST', { late: true }],
    ['events/[eventId]/survey/questions', 'PUT', { stage: 'signup', questions: [] }],
  ];
  for (const [path, method, body] of saves) {
    const handler = (await load(path))[method];
    assert.ok([401, 403].includes((await call(handler, 'every', method, p, body)).status), path);
    if (!path.endsWith('auto-enroll')) assert.equal((await call(handler, 'admin', method, p, body)).status, 200, path);
  }
});

test('one event: that one and no other, beside tiles or without them', async () => {
  const editors = await import('../src/app/api/events/[eventId]/editors/route.ts');
  const give = (who: string, role: string) => call(editors.POST, 'admin', 'POST', { eventId: String(A) }, { userId: users[who], role });
  assert.equal((await give('one', 'settings')).status, 200);
  assert.equal((await staffRow('one'))?.role, 'member');
  assert.equal((await patch('one', A, { name: 'By one' })).status, 200);
  assert.equal((await patch('one', B, { name: 'By one' })).status, 401);

  assert.equal((await give('scoped', 'editor')).status, 200);
  assert.notEqual((await patch('scoped', A, { name: 'x' })).status, 200);
  assert.equal((await give('scoped', 'settings')).status, 200);
  assert.equal((await patch('scoped', A, { name: 'By scoped' })).status, 200);
  // Ticking every event's settings leaves their tiles on the one board they had.
  assert.equal((await tick('scoped', { canEditSettings: true })).status, 200);
  assert.equal((await staffRow('scoped'))?.editorScope, 'assigned');
  assert.equal((await staffRow('scoped'))?.canEditTiles, false);
  await tick('scoped', { canEditSettings: false });
  // An admin's reach comes from the role: ticking this does not leave them the tiles after a demotion.
  assert.equal((await tick('boss', { canEditSettings: true }, 'owner')).status, 200);
  const boss = await staffRow('boss');
  assert.deepEqual([boss?.role, boss?.canEditTiles, boss?.canEditSettings], ['admin', false, true]);

  // Taken back, it stops.
  const gone = await call(editors.DELETE, 'admin', 'DELETE', { eventId: String(A) }, undefined, `?userId=${users.one}&role=settings`);
  assert.equal(gone.status, 200);
  assert.equal((await patch('one', A, { name: 'x' })).status, 401);
});

test('an outside helper takes it by link, and loses their row with their last job', async () => {
  const { createStaffInvite, openStaffInvites, acceptStaffInvite } = await import('../src/lib/eventStaffInvites.ts');
  await createStaffInvite(B, 'settings', users.admin);
  const [inv] = await openStaffInvites(B, users.admin);
  assert.equal(inv.role, 'settings');
  const out = await acceptStaffInvite({ id: B, clanId: host }, inv.path!.split('/').pop()!, users.outsider);
  assert.deepEqual(out, { ok: true, role: 'settings' });
  assert.equal((await patch('outsider', B, { name: 'By helper' })).status, 200);
  assert.equal((await patch('outsider', A, { name: 'x' })).status, 401);
  const { revokeEventEditor } = await import('../src/lib/eventEditors.ts');
  await revokeEventEditor(B, users.outsider, 'settings');
  assert.equal(await staffRow('outsider'), undefined);
});

test('a co-host: its moderators and up, on that event, until switched off', async () => {
  const { PATCH } = await import('../src/app/api/events/[eventId]/co-hosts/route.ts');
  const set = (on: boolean) => call(PATCH, 'admin', 'PATCH', { eventId: String(A) }, { cohostId: cohost, staffCanEditSettings: on });
  assert.equal((await set(true)).status, 200);
  assert.equal((await patch('coMod', A, { name: 'By co-host' })).status, 200);
  assert.equal((await patch('coMod', B, { name: 'x' })).status, 401);
  for (const who of ['coTreasurer', 'coTiler']) assert.equal((await patch(who, A, { name: 'x' })).status, 401, who);
  assert.equal((await patch('coMod', A, { signupFee: 1 })).status, 403);
  assert.equal((await set(false)).status, 200);
  assert.equal((await patch('coMod', A, { name: 'x' })).status, 401);
});

test('settings alone does not show hidden tiles', async () => {
  const { settingsTiles } = await import('../src/app/admin/events/[eventId]/settings/load.ts');
  const event = (await db.query.events.findFirst({ where: eq(s.events.id, A) }))!;
  const seen = async (as: string) => {
    const req = new Request('https://example.test/x', { headers: { cookie: session(users[as]), ...clanHeaders('host') } });
    return (await inRequest(req, () => settingsTiles(event))).map((t) => t.label);
  };
  assert.deepEqual(await seen('every'), ['Tile 1', 'Tile 2']);
  assert.deepEqual(await seen('scoped'), ['Secret 0', 'Secret 1']);
});
