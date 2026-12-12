// Clips cut from a live stream and the stream's chat, against a real database, through the routes
// (lib/liveClips, lib/streamChat, /api/live/:key/clip, /api/clips/code/:code, /api/live/:key/chat,
// /api/replays/:id): the streamer owns a viewer's clip and their creator-space mods edit it; the
// viewer who clipped it watches and downloads it but never edits it; a link clip opens only by its
// code; the delay holds; clipping is rate-limited; chat moderation is the streamer's and mods'.
//
// Run: TEST_DATABASE_URL=… npx tsx --test --test-concurrency=1 tests/live-clips-db.test.ts

import { writeTape } from '../src/lib/tapeCodec.ts';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';

// Next's request scope (cookies(), headers()) needs this on the global, as in the server.
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const DB = useTestDatabase('live-clips-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');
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

const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], hud, 1];
// A batch as the recorder sends it: a v2 tape (lib/reelTape).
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

let streamer: Awaited<ReturnType<typeof person>>;
let viewer: Awaited<ReturnType<typeof person>>;
let mod: Awaited<ReturnType<typeof person>>;
let stranger: Awaited<ReturnType<typeof person>>;
let key = '';
let start = 0;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  live = await import('../src/lib/liveStream.ts');
  auth = await import('../src/lib/auth.ts');
  streamer = await person({ liveVis: 'link', liveDelay: 30 });
  viewer = await person();
  mod = await person();
  stranger = await person();
  // The streamer's creator space, with a mod; the stranger is a plain member there.
  const [space] = await db.insert(s.clans).values({ slug: 'tavi', name: 'Tavi', kind: 'creator', plan: 'creator_free' }).returning();
  await db.insert(s.clanStaff).values([
    { clanId: space.id, userId: streamer.userId, role: 'owner' },
    { clanId: space.id, userId: mod.userId, role: 'moderator' },
    { clanId: space.id, userId: stranger.userId, role: 'member' },
  ]);
  // Two minutes of stream, a batch every 6 s, the newest 1 s ago.
  start = Date.now() - 121_000;
  for (let seq = 0; seq <= 20; seq++) {
    const frames = Array.from({ length: 10 }, (_, i) => tick(start + seq * 6_000 + i * 600, i === 0 ? { inv: [] } : null));
    const r = await live.storeLiveBatch({ startMs: start, seq, end: false, key: true }, streamer.userId, streamer.accountId, null, gz(frames));
    assert.ok(r.ok, JSON.stringify(r));
    if (r.ok) key = r.key;
  }
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

let code = '';
let clipId = 0;

test('Clip this: signed in only, cut at the delay, the streamer’s clip credited to the viewer', async () => {
  const { POST } = await import('../src/app/api/live/[key]/clip/route.ts');
  const body = JSON.stringify({ at: Date.now() + 60_000, length: 30 });
  const anon = await call(null, (r) => POST(r, P({ key })), `/api/live/${key}/clip`, { method: 'POST', body });
  assert.equal(anon.status, 401);
  const bad = await call(viewer.userId, (r) => POST(r, P({ key: 'x'.repeat(22) })), '/api/live/x/clip', { method: 'POST', body });
  assert.equal(bad.status, 404);
  const ok = await call<{ clip: { id: number; code: string; toMs: number; lengthS: number }; path: string }>(viewer.userId, (r) => POST(r, P({ key })), `/api/live/${key}/clip`, { method: 'POST', body });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  // Never newer than the 30 s delay lets anyone see, whatever was asked.
  assert.ok(ok.body.clip.toMs <= Date.now() - 30_000);
  assert.match(ok.body.clip.code, /^[a-km-np-z2-9]{16}$/);
  assert.equal(ok.body.path, `/clip/${ok.body.clip.code}`);
  code = ok.body.clip.code;
  clipId = ok.body.clip.id;
  const [row] = await db.select().from(s.clips).where(eq(s.clips.id, clipId));
  assert.equal(row.userId, streamer.userId);
  assert.equal(row.clippedBy, viewer.userId);
  assert.equal(row.visibility, 'link');
  assert.equal(row.status, 'live');
  // Too far back: never shown on the page.
  const old = await call(viewer.userId, (r) => POST(r, P({ key })), `/api/live/${key}/clip`, { method: 'POST', body: JSON.stringify({ at: start, length: 30 }) });
  assert.equal(old.status, 400);
});

test('rights by route: the clipper watches and downloads, never edits; mods edit, never delete; the streamer does all', async () => {
  const C = await import('../src/app/api/clips/code/[code]/route.ts');
  const D = await import('../src/app/api/clips/code/[code]/download/route.ts');
  const R = await import('../src/app/api/clips/code/[code]/replay/route.ts');
  const card = await call<{ rights: { edit: boolean; clipper: boolean } }>(viewer.userId, (r) => C.GET(r, P({ code })), `/api/clips/code/${code}`);
  assert.equal(card.status, 200);
  assert.deepEqual(card.body.rights, { watch: true, edit: false, remove: false, clipper: true });
  const dl = await call(viewer.userId, (r) => D.GET(r, P({ code })), `/api/clips/code/${code}/download`);
  assert.equal(dl.status, 200);
  assert.match(dl.res.headers.get('content-disposition') ?? '', /attachment/);
  const rp = await call<{ frames: unknown[] }>(viewer.userId, (r) => R.GET(r, P({ code })), `/api/clips/code/${code}/replay`);
  assert.ok(rp.body.frames.length > 0);
  // The clipper may not rename or delete.
  const rename = await call(viewer.userId, (r) => C.PATCH(r, P({ code })), `/api/clips/code/${code}`, { method: 'PATCH', body: JSON.stringify({ title: 'mine now' }) });
  assert.equal(rename.status, 403);
  const del = await call(viewer.userId, (r) => C.DELETE(r, P({ code })), `/api/clips/code/${code}`, { method: 'DELETE' });
  assert.equal(del.status, 403);
  // Right after, the clipper may widen it (the toast).
  const widen = await call<{ clip: { lengthS: number } }>(viewer.userId, (r) => C.PATCH(r, P({ code })), `/api/clips/code/${code}`, { method: 'PATCH', body: JSON.stringify({ length: 45 }) });
  assert.equal(widen.status, 200, JSON.stringify(widen.body));
  assert.ok(widen.body.clip.lengthS > 35);
  // A plain member of the space: no mod.
  const member = await call(stranger.userId, (r) => C.PATCH(r, P({ code })), `/api/clips/code/${code}`, { method: 'PATCH', body: JSON.stringify({ title: 'x' }) });
  assert.equal(member.status, 403);
  // The mod renames, can't delete.
  const modRename = await call(mod.userId, (r) => C.PATCH(r, P({ code })), `/api/clips/code/${code}`, { method: 'PATCH', body: JSON.stringify({ title: 'Verzik down' }) });
  assert.equal(modRename.status, 200);
  const modDel = await call(mod.userId, (r) => C.DELETE(r, P({ code })), `/api/clips/code/${code}`, { method: 'DELETE' });
  assert.equal(modDel.status, 403);
  const [row] = await db.select({ title: s.clips.title }).from(s.clips).where(eq(s.clips.id, clipId));
  assert.equal(row.title, 'Verzik down');
});

test('a link clip: its code opens it to anyone; its id does not', async () => {
  const C = await import('../src/app/api/clips/code/[code]/route.ts');
  const byCode = await call(null, (r) => C.GET(r, P({ code })), `/api/clips/code/${code}`, {}, '10.0.0.2');
  assert.equal(byCode.status, 200);
  const { GET } = await import('../src/app/api/replays/[id]/route.ts');
  const byIdAnon = await call(null, (r) => GET(r, P({ id: String(clipId) })), `/api/replays/${clipId}`, {}, '10.0.0.2');
  assert.equal(byIdAnon.status, 404);
  const byIdStranger = await call(stranger.userId, (r) => GET(r, P({ id: String(clipId) })), `/api/replays/${clipId}`, {}, '10.0.0.2');
  assert.equal(byIdStranger.status, 404);
  // The clipper and the mod reach it by id (the studio's load).
  for (const u of [viewer.userId, mod.userId, streamer.userId]) {
    const r = await call(u, (q) => GET(q, P({ id: String(clipId) })), `/api/replays/${clipId}`, {}, '10.0.0.2');
    assert.equal(r.status, 200, `user ${u}`);
  }
  // A malformed or unknown code: the same 404.
  const nope = await call(null, (r) => C.GET(r, P({ code: 'abcdefghjkmnpqrs' })), '/api/clips/code/x', {}, '10.0.0.2');
  assert.equal(nope.status, 404);
  const short = await call(null, (r) => C.GET(r, P({ code: code.slice(0, 8) })), '/api/clips/code/x', {}, '10.0.0.2');
  assert.equal(short.status, 404);
});

test('code lookups are rate-limited per address', async () => {
  const C = await import('../src/app/api/clips/code/[code]/route.ts');
  let limited = false;
  for (let i = 0; i < 40 && !limited; i++) {
    const r = await call(null, (q) => C.GET(q, P({ code: 'abcdefghjkmnpqrs' })), '/api/clips/code/x', {}, '10.9.9.9');
    limited = r.status === 429;
  }
  assert.ok(limited);
});

test('the clip board: the viewer’s clips are credited to them; the streamer deletes', async () => {
  const lc = await import('../src/lib/liveClips.ts');
  const mine = await lc.clipsIClipped(viewer.userId);
  assert.deepEqual(mine.map((c) => c.code), [code]);
  assert.equal((await lc.clipsIClipped(streamer.userId)).length, 0);
  const C = await import('../src/app/api/clips/code/[code]/route.ts');
  const del = await call(streamer.userId, (r) => C.DELETE(r, P({ code })), `/api/clips/code/${code}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  assert.equal((await lc.clipsIClipped(viewer.userId)).length, 0);
});

test('clipping is rate-limited per viewer on a stream', async () => {
  const lc = await import('../src/lib/liveClips.ts');
  const st = (await live.streamByKey(key))!;
  let last: Awaited<ReturnType<typeof lc.clipFromStream>> | null = null;
  for (let i = 0; i < 8; i++) {
    last = await lc.clipFromStream(st, stranger.userId, Date.now(), 30);
    if (!last.ok) break;
  }
  assert.ok(last && !last.ok && last.status === 429);
});

test('chat: watchers read, signed-in post; the streamer and mods moderate; a mod never over the streamer', async () => {
  const { GET, POST } = await import('../src/app/api/live/[key]/chat/route.ts');
  const send = (u: number | null, body: unknown) => call<{ error?: string }>(u, (r) => POST(r, P({ key })), `/api/live/${key}/chat`, { method: 'POST', body: JSON.stringify(body) }, `10.1.0.${u ?? 0}`);
  assert.equal((await send(null, { action: 'send', msg: 'hi' })).status, 401);
  assert.equal((await send(viewer.userId, { action: 'send', msg: 'gz on the hilt' })).status, 200);
  assert.equal((await send(stranger.userId, { action: 'send', msg: 'buy gold at www.example.com' })).status, 400);
  const state = await call<{ lines: { id: number; body: string; userId: number | null }[]; moderator: boolean }>(viewer.userId, (r) => GET(r, P({ key })), `/api/live/${key}/chat`);
  assert.equal(state.body.moderator, false);
  assert.equal(state.body.lines.at(-1)?.body, 'gz on the hilt');
  // Viewers don't see who is who.
  assert.equal(state.body.lines.at(-1)?.userId, null);
  const lineId = state.body.lines.at(-1)!.id;
  // Someone else can't delete it; a mod can.
  assert.equal((await send(stranger.userId, { action: 'delete', id: lineId })).status, 403);
  assert.equal((await send(mod.userId, { action: 'delete', id: lineId })).status, 200);
  // A mod times out a viewer; the viewer can't post.
  assert.equal((await send(mod.userId, { action: 'timeout', userId: viewer.userId, minutes: '5m' })).status, 200);
  assert.equal((await send(viewer.userId, { action: 'send', msg: 'hello?' })).status, 403);
  // A mod can't ban the streamer; nor a viewer a mod.
  assert.equal((await send(mod.userId, { action: 'ban', userId: streamer.userId })).status, 403);
  assert.equal((await send(stranger.userId, { action: 'ban', userId: mod.userId })).status, 403);
  // The streamer lifts it.
  assert.equal((await send(streamer.userId, { action: 'lift', userId: viewer.userId })).status, 200);
  // Their own pace still holds (the event chat's gap between lines).
  await new Promise((r) => setTimeout(r, 1_600));
  assert.equal((await send(viewer.userId, { action: 'send', msg: 'back' })).status, 200);
  const modView = await call<{ moderator: boolean; lines: { userId: number | null }[] }>(mod.userId, (r) => GET(r, P({ key })), `/api/live/${key}/chat`);
  assert.equal(modView.body.moderator, true);
  assert.equal(modView.body.lines.at(-1)?.userId, viewer.userId);
});

test('public stream: readable /live/<name>, short readable clip links; a short code never opens an unlisted clip', async () => {
  const pub = await person({ liveVis: 'public', liveDelay: 0 });
  const t0 = Date.now() - 61_000;
  let pubKey = '';
  for (let seq = 0; seq <= 10; seq++) {
    const frames = Array.from({ length: 10 }, (_, i) => tick(t0 + seq * 6_000 + i * 600, i === 0 ? { inv: [] } : null));
    const r = await live.storeLiveBatch({ startMs: t0, seq, end: false, key: true }, pub.userId, pub.accountId, null, gz(frames));
    if (r.ok) pubKey = r.key;
  }
  const [acct] = await db.select({ rsn: s.accounts.rsn }).from(s.accounts).where(eq(s.accounts.id, pub.accountId));
  const slug = acct.rsn.toLowerCase();
  // An unverified character answers to no name; verified, its public stream does.
  assert.equal(await live.streamByName(slug), null);
  await db.update(s.accounts).set({ verifiedAt: new Date().toISOString() }).where(eq(s.accounts.id, pub.accountId));
  assert.equal((await live.streamByName(slug))?.key, pubKey);
  // The link stream's streamer by name: nothing.
  const [linkAcct] = await db.select({ rsn: s.accounts.rsn }).from(s.accounts).where(eq(s.accounts.id, streamer.accountId));
  assert.equal(await live.streamByName(linkAcct.rsn.toLowerCase()), null);

  const { POST } = await import('../src/app/api/live/[key]/clip/route.ts');
  const made = await call<{ clip: { code: string; id: number }; path: string }>(viewer.userId, (r) => POST(r, P({ key: pubKey })), `/api/live/${pubKey}/clip`, { method: 'POST', body: JSON.stringify({ at: Date.now(), length: 30 }) }, '10.2.0.1');
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.match(made.body.clip.code, /^[a-km-np-z2-9]{6}$/);
  assert.equal(made.body.path, `/clip/${slug}/${made.body.clip.code}`);
  const C = await import('../src/app/api/clips/code/[code]/route.ts');
  const anon = await call(null, (r) => C.GET(r, P({ code: made.body.clip.code })), '/api/clips/code/x', {}, '10.2.0.2');
  assert.equal(anon.status, 200);

  // A link clip given a short code (never made so, but should a row ever hold one): the short code finds nothing.
  const lc = await import('../src/lib/liveClips.ts');
  const st = (await live.streamByKey(key))!;
  const linkClip = await lc.clipFromStream(st, mod.userId, Date.now(), 30);
  assert.ok(linkClip.ok);
  if (!linkClip.ok) return;
  assert.equal(linkClip.clip.code.length, 16);
  await db.update(s.clips).set({ shareCode: 'zzzzzz' }).where(eq(s.clips.id, linkClip.clip.id));
  assert.equal(await lc.clipByCode('zzzzzz'), null);
  const short = await call(null, (r) => C.GET(r, P({ code: 'zzzzzz' })), '/api/clips/code/x', {}, '10.2.0.3');
  assert.equal(short.status, 404);
});

test('names are one namespace: a creator space named after a streamer never takes their /live/<name>', async () => {
  const victim = await person({ liveVis: 'public', liveDelay: 0 });
  const squatter = await person({ liveVis: 'public', liveDelay: 0 });
  for (const p of [victim, squatter]) await db.update(s.accounts).set({ verifiedAt: new Date().toISOString() }).where(eq(s.accounts.id, p.accountId));
  const [va] = await db.select({ rsn: s.accounts.rsn }).from(s.accounts).where(eq(s.accounts.id, victim.accountId));
  const name = va.rsn.toLowerCase();
  const [space] = await db.insert(s.clans).values({ slug: name, name: 'Squat', kind: 'creator', plan: 'creator_free' }).returning();
  await db.insert(s.clanStaff).values({ clanId: space.id, userId: squatter.userId, role: 'owner' });
  const keys: Record<string, string> = {};
  // The victim streams first, the squatter after: newest-wins across names would hand the squatter the link.
  for (const [who, p] of [['victim', victim], ['squatter', squatter]] as const) {
    const t0 = Date.now() - 30_000;
    const r = await live.storeLiveBatch({ startMs: t0, seq: 0, end: false, key: true }, p.userId, p.accountId, null, gz([tick(t0, { inv: [] })]));
    assert.ok(r.ok);
    if (r.ok) keys[who] = r.key;
  }
  assert.equal((await live.streamByName(name))?.key, keys.victim);
  // A character held by someone else (the account not the streamer's own player) answers to nobody.
  const [sa] = await db.select({ playerId: s.accounts.playerId }).from(s.accounts).where(eq(s.accounts.id, squatter.accountId));
  await db.update(s.accounts).set({ playerId: sa.playerId }).where(eq(s.accounts.id, victim.accountId));
  assert.equal(await live.streamByName(name), null);
});

test('a banned or hidden streamer: their clips open for nobody else, by code or by id', async () => {
  const lc = await import('../src/lib/liveClips.ts');
  const st = (await live.streamByKey(key))!;
  const made = await lc.clipFromStream(st, viewer.userId, Date.now(), 30);
  assert.ok(made.ok);
  if (!made.ok) return;
  const C = await import('../src/app/api/clips/code/[code]/route.ts');
  const R = await import('../src/app/api/replays/[id]/route.ts');
  const open = async (uid: number | null, ip: string) => [
    (await call(uid, (r) => C.GET(r, P({ code: made.clip.code })), '/api/clips/code/x', {}, ip)).status,
    (await call(uid, (r) => R.GET(r, P({ id: String(made.clip.id) })), `/api/replays/${made.clip.id}`, {}, ip)).status,
  ];
  assert.deepEqual(await open(viewer.userId, '10.3.0.1'), [200, 200]);
  await db.update(s.clips).set({ hiddenAt: new Date() }).where(eq(s.clips.id, made.clip.id));
  assert.deepEqual(await open(viewer.userId, '10.3.0.2'), [404, 404]);
  assert.deepEqual(await open(mod.userId, '10.3.0.3'), [404, 404]);
  assert.deepEqual(await open(streamer.userId, '10.3.0.4'), [200, 200]);
  await db.update(s.clips).set({ hiddenAt: null }).where(eq(s.clips.id, made.clip.id));
  await db.update(s.players).set({ banned: true }).where(eq(s.players.id, streamer.playerId));
  assert.deepEqual(await open(viewer.userId, '10.3.0.5'), [404, 404]);
  assert.deepEqual(await open(null, '10.3.0.6'), [404, 404]);
  await db.update(s.players).set({ banned: false }).where(eq(s.players.id, streamer.playerId));
});
