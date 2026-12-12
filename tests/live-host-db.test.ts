// The live host view against a real database, through the route (lib/liveHost, /api/live/:key/host,
// /api/live/:key/chat): only the streamer changes their stream's delay and who may watch, their mods
// and everyone else are refused on the server; a stream started for the clan can't be turned public;
// the change lands on what viewers get; the streamer's own chat lines carry the host flag.
//
// Run: npx tsx --test --test-concurrency=1 tests/live-host-db.test.ts   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const DB = useTestDatabase('live-host-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');
let host: typeof import('../src/lib/liveHost.ts');
let auth: typeof import('../src/lib/auth.ts');

let n = 0;
async function person(clips: Partial<typeof CLIP_DEFAULTS> = {}) {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `H${n}` }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: `Host${n}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, ...clips } }) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Hrsn${n}`, rsnNormalized: `hrsn${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], hud, 1];
const gz = (frames: unknown[]) => writeTape({ v: 1, frames: frames as unknown[][], looks: {} });

async function call<T>(userId: number | null, fn: (req: Request) => Promise<Response>, url: string, init: RequestInit = {}, ip = '10.0.0.9'): Promise<{ status: number; body: T }> {
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookiesAdapter } = await import('next/dist/server/web/spec-extension/adapters/request-cookies.js');
  const { HeadersAdapter } = await import('next/dist/server/web/spec-extension/adapters/headers.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const headers = new Headers({ 'x-forwarded-for': ip, 'content-type': 'application/json' });
  if (userId != null) headers.set('cookie', `admin_session=${auth.signUserToken(userId, `u${userId}`, 'member')}`);
  const req = new Request(`https://example.test${url}`, { ...init, headers });
  const store = { type: 'request', phase: 'render', headers: HeadersAdapter.seal(new Headers(headers)), cookies: RequestCookiesAdapter.seal(new RequestCookies(headers)) };
  const res = await workAsyncStorage.run({ route: '/test' } as never, () => workUnitAsyncStorage.run(store as never, () => fn(req)));
  return { status: res.status, body: (await res.json().catch(() => null)) as T };
}
const P = (key: string) => ({ params: Promise.resolve({ key }) });

/** A running stream of `who` (opened with their settings), its key. */
async function stream(who: { userId: number; accountId: number }, clanId: number | null): Promise<string> {
  const start = Date.now() - 30_000;
  let key = '';
  for (let seq = 0; seq <= 4; seq++) {
    const frames = Array.from({ length: 10 }, (_, i) => tick(start + seq * 6_000 + i * 600, i === 0 ? { inv: [] } : null));
    const r = await live.storeLiveBatch({ startMs: start, seq, end: false, key: true }, who.userId, who.accountId, clanId, gz(frames));
    assert.ok(r.ok, JSON.stringify(r));
    if (r.ok) key = r.key;
  }
  return key;
}

let streamer: Awaited<ReturnType<typeof person>>;
let mod: Awaited<ReturnType<typeof person>>;
let member: Awaited<ReturnType<typeof person>>;
let stranger: Awaited<ReturnType<typeof person>>;
let clanStreamer: Awaited<ReturnType<typeof person>>;
let clanId = 0;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  live = await import('../src/lib/liveStream.ts');
  host = await import('../src/lib/liveHost.ts');
  auth = await import('../src/lib/auth.ts');
  streamer = await person({ liveVis: 'public', liveDelay: 30 });
  mod = await person();
  member = await person();
  stranger = await person();
  clanStreamer = await person({ liveVis: 'clan', liveDelay: 60 });
  const [space] = await db.insert(s.clans).values({ slug: 'hosty', name: 'Hosty', kind: 'creator', plan: 'creator_free' }).returning();
  clanId = space.id;
  await db.insert(s.clanStaff).values([
    { clanId: space.id, userId: streamer.userId, role: 'owner' },
    { clanId: space.id, userId: mod.userId, role: 'moderator' },
    { clanId: space.id, userId: member.userId, role: 'member' },
  ]);
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('the page’s host view: the streamer is the owner, their mod a mod, a member, a stranger and signed out get none', async () => {
  const key = await stream(streamer, null);
  const row = (await live.streamByKey(key))!;
  const own = await host.hostView(row, streamer.userId);
  assert.equal(own?.role, 'owner');
  assert.equal(own?.delayS, 30);
  assert.equal(own?.visibility, 'public');
  assert.equal(own?.path, '/live/hrsn1');
  assert.equal((await host.hostView(row, mod.userId))?.role, 'mod');
  assert.equal(await host.hostView(row, member.userId), null);
  assert.equal(await host.hostView(row, stranger.userId), null);
  assert.equal(await host.hostView(row, null), null);
});

test('POST /host: only the streamer; the mod, a member, a stranger and signed out are refused and nothing moves', async () => {
  const { POST } = await import('../src/app/api/live/[key]/host/route.ts');
  const key = (await live.streamByKey((await stream(streamer, null))))!.key;
  const body = JSON.stringify({ delayS: 0, visibility: 'link' });
  assert.equal((await call(null, (r) => POST(r, P(key)), `/api/live/${key}/host`, { method: 'POST', body })).status, 401);
  assert.equal((await call(mod.userId, (r) => POST(r, P(key)), `/api/live/${key}/host`, { method: 'POST', body })).status, 403);
  assert.equal((await call(member.userId, (r) => POST(r, P(key)), `/api/live/${key}/host`, { method: 'POST', body })).status, 403);
  assert.equal((await call(stranger.userId, (r) => POST(r, P(key)), `/api/live/${key}/host`, { method: 'POST', body })).status, 403);
  let row = (await live.streamByKey(key))!;
  assert.equal(row.delayMs, 30_000);
  assert.equal(row.visibility, 'public');

  const ok = await call<{ visibility: string; delayS: number; path: string; raised: boolean }>(streamer.userId, (r) => POST(r, P(key)), `/api/live/${key}/host`, { method: 'POST', body: JSON.stringify({ delayS: 45 }) });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { visibility: 'public', delayS: 45, path: '/live/hrsn1', raised: true });
  row = (await live.streamByKey(key))!;
  assert.equal(row.delayMs, 45_000);
  // Viewers get the new delay.
  assert.equal((await live.streamState(row, { viewer: null, own: false })).delayMs, 45_000);

  const narrow = await call<{ visibility: string; path: string }>(streamer.userId, (r) => POST(r, P(key)), `/api/live/${key}/host`, { method: 'POST', body: JSON.stringify({ visibility: 'link' }) });
  assert.equal(narrow.status, 200);
  assert.equal(narrow.body.visibility, 'link');
  assert.equal(narrow.body.path, `/live/${key}`);
  // Now a link stream: a stranger still watches by key, but has no host rights.
  assert.equal((await call(stranger.userId, (r) => POST(r, P(key)), `/api/live/${key}/host`, { method: 'POST', body })).status, 403);
  // Bad values.
  assert.equal((await call(streamer.userId, (r) => POST(r, P(key)), `/api/live/${key}/host`, { method: 'POST', body: JSON.stringify({ delayS: 900 }) })).status, 400);
});

test('POST /host: a stream started for the clan can’t be turned public; a stream outside a clan can’t go clan-only; an ended one can’t change', async () => {
  const { POST } = await import('../src/app/api/live/[key]/host/route.ts');
  const ck = await stream(clanStreamer, clanId);
  const pub = await call<{ error: string }>(clanStreamer.userId, (r) => POST(r, P(ck)), `/api/live/${ck}/host`, { method: 'POST', body: JSON.stringify({ visibility: 'public' }) });
  assert.equal(pub.status, 409);
  assert.equal((await live.streamByKey(ck))!.visibility, 'clan');

  const other = await person({ liveVis: 'public' });
  const ok = await stream(other, null);
  assert.equal((await call(other.userId, (r) => POST(r, P(ok)), `/api/live/${ok}/host`, { method: 'POST', body: JSON.stringify({ visibility: 'clan' }) })).status, 409);

  await db.update(s.replayStreams).set({ endedAt: new Date() }).where(eq(s.replayStreams.key, ok));
  assert.equal((await call(other.userId, (r) => POST(r, P(ok)), `/api/live/${ok}/host`, { method: 'POST', body: JSON.stringify({ delayS: 0 }) })).status, 409);
});

test('chat: the streamer’s lines carry the host flag, a mod’s only the mod flag', async () => {
  const { POST, GET } = await import('../src/app/api/live/[key]/chat/route.ts');
  const own = await person({ liveVis: 'public' });
  const key = await stream(own, null);
  assert.equal((await call(own.userId, (r) => POST(r, P(key)), `/api/live/${key}/chat`, { method: 'POST', body: JSON.stringify({ action: 'send', msg: 'hello chat' }) })).status, 200);
  assert.equal((await call(stranger.userId, (r) => POST(r, P(key)), `/api/live/${key}/chat`, { method: 'POST', body: JSON.stringify({ action: 'send', msg: 'hi' }) }, '10.0.0.10')).status, 200);
  const got = await call<{ lines: { body: string; host: boolean; mod: boolean }[] }>(stranger.userId, (r) => GET(r, P(key)), `/api/live/${key}/chat`, { method: 'GET' }, '10.0.0.11');
  const byBody = Object.fromEntries(got.body.lines.map((l) => [l.body, l]));
  assert.equal(byBody['hello chat'].host, true);
  assert.equal(byBody['hi'].host, false);
  assert.equal(byBody['hi'].mod, false);
});
