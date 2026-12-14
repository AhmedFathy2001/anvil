// A recorded session's access, against a real database, through the routes (lib/recordingAccess,
// /api/replays/sessions/:id and its chunks, cut, visibility, versions and download, /api/replays/:id):
// Watch for whoever it is shared with, Edit for the owner and their creator-space mods, the original
// never changed and downloaded only by its owner.
//
// Run: TEST_DATABASE_URL=… npx tsx --test --test-concurrency=1 tests/recording-access-db.test.ts
import { writeTape } from '../src/lib/tapeCodec.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';

// Next's request scope (cookies(), headers()) needs this on the global, as in the server.
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const DB = useTestDatabase('recording-access-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let auth: typeof import('../src/lib/auth.ts');

let n = 0;
async function person(clips: Partial<typeof CLIP_DEFAULTS> = {}) {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `P${n}` }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: `Person${n}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, ...clips } }) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Rsn${n}`, rsnNormalized: `rsn${n}` }).returning();
  return { userId: user.id, accountId: a.id, playerId: pl.id };
}

const tick = (ms: number) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], []];
// A chunk as the recorder sends it: a v2 tape (lib/reelTape).
const gz = (frames: unknown[]) => writeTape({ v: 1, frames: frames as unknown[][], looks: {} });

/** Runs a route handler as a request from `userId` (null: signed out), from address `ip`. */
async function call<T>(userId: number | null, fn: (req: Request) => Promise<Response>, url: string, init: RequestInit = {}, ip = '10.0.0.1'): Promise<{ status: number; body: T; res: Response }> {
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookiesAdapter } = await import('next/dist/server/web/spec-extension/adapters/request-cookies.js');
  const { HeadersAdapter } = await import('next/dist/server/web/spec-extension/adapters/headers.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const headers = new Headers({ 'x-forwarded-for': ip, 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) });
  if (userId != null) headers.set('cookie', `admin_session=${auth.signUserToken(userId, `u${userId}`, 'member')}`);
  const req = new Request(`https://example.test${url}`, { ...init, headers });
  const store = { type: 'request', phase: 'render', headers: HeadersAdapter.seal(new Headers(headers)), cookies: RequestCookiesAdapter.seal(new RequestCookies(headers)) };
  const res = await workAsyncStorage.run({ route: '/test' } as never, () => workUnitAsyncStorage.run(store as never, () => fn(req)));
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, body: (ct.includes('json') ? await res.json() : null) as T, res };
}

const P = <T extends Record<string, string>>(o: T) => ({ params: Promise.resolve(o) });


let owner: Awaited<ReturnType<typeof person>>;
let mod: Awaited<ReturnType<typeof person>>;
let member: Awaited<ReturnType<typeof person>>;
let stranger: Awaited<ReturnType<typeof person>>;
let sid = 0;
let start = 0;
let ipN = 0;
const ip = () => `10.9.${Math.floor(++ipN / 200)}.${ipN % 200}`;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  auth = await import('../src/lib/auth.ts');
  (await import('../src/lib/replayTape.ts')).setTapeStoreForTests(null);
  owner = await person();
  mod = await person();
  member = await person();
  stranger = await person();
  const [space] = await db.insert(s.clans).values({ slug: 'tavi-rec', name: 'Tavi', kind: 'creator', plan: 'creator_free' }).returning();
  await db.insert(s.clanStaff).values([
    { clanId: space.id, userId: owner.userId, role: 'owner' },
    { clanId: space.id, userId: mod.userId, role: 'moderator' },
    { clanId: space.id, userId: member.userId, role: 'member' },
  ]);
  const rs = await import('../src/lib/replaySession.ts');
  start = Date.now() - 10 * 60_000;
  for (let seq = 0; seq < 3; seq++) {
    const frames = Array.from({ length: 50 }, (_, i) => tick(start + seq * 45_000 + i * 600));
    const r = await rs.storeSessionChunk({ startMs: start, seq, end: seq === 2, raid: null }, owner.userId, owner.accountId, gz(frames));
    assert.ok(r.ok, JSON.stringify(r));
    if (r.ok) sid = r.sessionId;
  }
});

after(async () => {
  (await import('../src/lib/replayTape.ts')).setTapeStoreForTests(undefined);
  await pool.end();
  await dropDatabase(DB);
});

const S = () => import('../src/app/api/replays/sessions/[id]/route.ts');
const CH = () => import('../src/app/api/replays/sessions/[id]/chunks/[seq]/route.ts');
const overview = async (uid: number | null, q = '') => (await call(uid, async (r) => (await S()).GET(r, P({ id: String(sid) })), `/api/replays/sessions/${sid}${q}`, {}, ip())).status;
const chunk0 = async (uid: number | null, q = '') => (await call(uid, async (r) => (await CH()).GET(r, P({ id: String(sid), seq: '0' })), `/api/replays/sessions/${sid}/chunks/0${q}`, {}, ip())).status;
const setVis = async (uid: number, visibility: string, extra: Record<string, unknown> = {}) => {
  const V = await import('../src/app/api/replays/sessions/[id]/visibility/route.ts');
  return call<{ path?: string; error?: string }>(uid, (r) => V.PATCH(r, P({ id: String(sid) })), `/api/replays/sessions/${sid}/visibility`, { method: 'PATCH', body: JSON.stringify({ visibility, ...extra }) }, ip());
};

test('private: the owner and their mods watch; a plain member of the space, strangers and the signed out do not', async () => {
  assert.equal(await overview(owner.userId), 200);
  assert.equal(await overview(mod.userId), 200);
  assert.equal(await chunk0(mod.userId), 200);
  for (const u of [member.userId, stranger.userId, null]) {
    assert.equal(await overview(u), 404, String(u));
    assert.equal(await chunk0(u), 404, String(u));
  }
});

test('only the owner sets who may watch; public opens to anyone; link only with its code; back to private closes it', async () => {
  assert.equal((await setVis(mod.userId, 'public')).status, 404);
  assert.equal((await setVis(stranger.userId, 'public')).status, 404);
  assert.equal((await setVis(owner.userId, 'everyone')).status, 400);
  assert.equal((await setVis(owner.userId, 'public')).status, 200);
  assert.equal(await overview(null), 200);
  assert.equal(await chunk0(stranger.userId), 200);
  // Watchers don't get the clips cut from it.
  const seen = await call<{ session: { cuts: unknown[] } }>(stranger.userId, async (r) => (await S()).GET(r, P({ id: String(sid) })), `/api/replays/sessions/${sid}`, {}, ip());
  assert.deepEqual(seen.body.session.cuts, []);

  const link = await setVis(owner.userId, 'link');
  assert.equal(link.status, 200);
  const code = new URL(`https://x${link.body.path}`).searchParams.get('k')!;
  assert.match(code, /^[a-km-np-z2-9]{16}$/);
  assert.equal(await overview(null), 404);
  assert.equal(await overview(null, `?k=${code}`), 200);
  assert.equal(await chunk0(stranger.userId, `?k=${code}`), 200);
  assert.equal(await overview(null, `?k=${'a'.repeat(16)}`), 404);
  // Turning the link off and on again makes a new code: the old link stops.
  await setVis(owner.userId, 'private');
  assert.equal(await overview(null, `?k=${code}`), 404);
  const again = await setVis(owner.userId, 'link');
  assert.notEqual(new URL(`https://x${again.body.path}`).searchParams.get('k'), code);
  // A clan share needs a clan the owner is in.
  const [other] = await db.insert(s.clans).values({ slug: 'not-mine', name: 'Not mine', kind: 'clan' }).returning();
  assert.equal((await setVis(owner.userId, 'clan', { clanId: other.id })).status, 400);
  await setVis(owner.userId, 'private');
});

test('download of the original: the owner only, every chunk in order', async () => {
  const D = await import('../src/app/api/replays/sessions/[id]/download/route.ts');
  const dl = (uid: number | null) => call(uid, (r) => D.GET(r, P({ id: String(sid) })), `/api/replays/sessions/${sid}/download`, {}, ip());
  assert.equal((await dl(mod.userId)).status, 404);
  assert.equal((await dl(stranger.userId)).status, 404);
  assert.equal((await dl(null)).status, 401);
  const got = await dl(owner.userId);
  assert.equal(got.status, 200);
  assert.match(got.res.headers.get('content-disposition') ?? '', /attachment/);
  const { gunzipSync } = await import('node:zlib');
  const file = JSON.parse(gunzipSync(Buffer.from(await got.res.arrayBuffer())).toString()) as { anvilRecording: number; chunks: unknown[] };
  assert.equal(file.anvilRecording, 1);
  assert.equal(file.chunks.length, 3);
  // Each chunk is the tape as stored (lib/reelTape v2).
  const { decodeTape, tapeVersion } = await import('../src/lib/reelTape.ts');
  assert.equal(decodeTape(tapeVersion(file.chunks[0]), file.chunks[0])?.frames[0][0], start);
});

test('edit: mods cut clips (the owner’s, credited to them) and save versions; the owner keeps the last word; the original never changes', async () => {
  const C = await import('../src/app/api/replays/sessions/[id]/cut/route.ts');
  const cut = (uid: number, from: number, to: number) => call<{ id?: number }>(uid, (r) => C.POST(r, P({ id: String(sid) })), `/api/replays/sessions/${sid}/cut`, { method: 'POST', body: JSON.stringify({ from, to }) }, ip());
  assert.equal((await cut(member.userId, 0, 20_000)).status, 404);
  const a = await cut(mod.userId, 0, 20_000);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const b = await cut(owner.userId, 30_000, 50_000);
  assert.equal(b.status, 200);
  const [clipA] = await db.select().from(s.clips).where(eq(s.clips.id, a.body.id!));
  assert.equal(clipA.userId, owner.userId);
  assert.equal(clipA.clippedBy, mod.userId);

  // The mod opens the cut in the studio (/api/replays/:id); a stranger can't.
  const R = await import('../src/app/api/replays/[id]/route.ts');
  const load = async (uid: number | null, id: number) => (await call(uid, (r) => R.GET(r, P({ id: String(id) })), `/api/replays/${id}`, {}, ip())).status;
  assert.equal(await load(mod.userId, a.body.id!), 200);
  assert.equal(await load(stranger.userId, a.body.id!), 404);
  assert.equal(await load(member.userId, a.body.id!), 404);

  const V = await import('../src/app/api/replays/sessions/[id]/versions/route.ts');
  const VV = await import('../src/app/api/replays/sessions/[id]/versions/[vid]/route.ts');
  const seg = (id: number) => ({ replayId: id, inMs: 0, outMs: 5_000, effects: [], camera: 'game', hud: true, transition: 'cut' });
  const post = (uid: number, segments: unknown[], title = 'Cut for YouTube') =>
    call<{ version?: { id: number; madeBy: number }; error?: string }>(uid, (r) => V.POST(r, P({ id: String(sid) })), `/api/replays/sessions/${sid}/versions`, { method: 'POST', body: JSON.stringify({ title, aspect: '16:9', segments }) }, ip());
  assert.equal((await post(stranger.userId, [seg(a.body.id!)])).status, 404);
  const mine = await post(mod.userId, [seg(a.body.id!), seg(b.body.id!)]);
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  assert.equal(mine.body.version!.madeBy, mod.userId);
  // A clip from elsewhere never goes in a version.
  const [foreign] = await db.insert(s.clips).values({ userId: owner.userId, accountId: owner.accountId, clanId: null, moments: [], saveAt: new Date(), status: 'session' }).returning();
  assert.equal((await post(owner.userId, [seg(foreign.id)])).status, 400);
  const ownerV = await post(owner.userId, [seg(b.body.id!)], 'Short');
  assert.equal(ownerV.status, 200);
  const [row] = await db.select().from(s.replaySequences).where(eq(s.replaySequences.id, ownerV.body.version!.id));
  assert.equal(row.userId, owner.userId);
  assert.equal(row.sessionId, sid);

  const put = (uid: number, vid: number) => call(uid, (r) => VV.PUT(r, P({ id: String(sid), vid: String(vid) })), `/api/replays/sessions/${sid}/versions/${vid}`, { method: 'PUT', body: JSON.stringify({ title: 'Mine now', aspect: '16:9', segments: [seg(b.body.id!)] }) }, ip());
  const del = (uid: number, vid: number) => call(uid, (r) => VV.DELETE(r, P({ id: String(sid), vid: String(vid) })), `/api/replays/sessions/${sid}/versions/${vid}`, { method: 'DELETE' }, ip());
  assert.equal((await put(mod.userId, ownerV.body.version!.id)).status, 403, 'a mod never saves over the owner’s version');
  assert.equal((await del(mod.userId, ownerV.body.version!.id)).status, 403);
  assert.equal((await put(mod.userId, mine.body.version!.id)).status, 200);
  assert.equal((await del(stranger.userId, mine.body.version!.id)).status, 404);
  assert.equal((await del(owner.userId, mine.body.version!.id)).status, 200, 'the owner deletes any version');

  const list = await call<{ versions: unknown[] }>(owner.userId, (r) => V.GET(r, P({ id: String(sid) })), `/api/replays/sessions/${sid}/versions`, {}, ip());
  assert.equal(list.body.versions.length, 1);
  assert.equal((await call(stranger.userId, (r) => V.GET(r, P({ id: String(sid) })), `/api/replays/sessions/${sid}/versions`, {}, ip())).status, 404);

  // Mods never delete the recording itself; its chunks are all still there.
  const delSession = (uid: number) => call(uid, async (r) => (await S()).DELETE(r, P({ id: String(sid) })), `/api/replays/sessions/${sid}`, { method: 'DELETE' }, ip());
  assert.equal((await delSession(mod.userId)).status, 404);
  const chunks = await db.select({ seq: s.replaySessionChunks.seq }).from(s.replaySessionChunks).where(eq(s.replaySessionChunks.sessionId, sid));
  assert.equal(chunks.length, 3);
});

test('a banned owner: their recording and its clips close to everyone else, mods included', async () => {
  await setVis(owner.userId, 'public');
  await db.update(s.players).set({ banned: true }).where(eq(s.players.id, owner.playerId));
  assert.equal(await overview(null), 404);
  assert.equal(await overview(mod.userId), 404);
  const [cut] = await db.select({ id: s.clips.id }).from(s.clips).where(eq(s.clips.clippedBy, mod.userId));
  const R = await import('../src/app/api/replays/[id]/route.ts');
  assert.equal((await call(mod.userId, (r) => R.GET(r, P({ id: String(cut.id) })), `/api/replays/${cut.id}`, {}, ip())).status, 404);
  await db.update(s.players).set({ banned: false }).where(eq(s.players.id, owner.playerId));
});
