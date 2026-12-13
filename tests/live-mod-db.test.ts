// Running a live stream against a real database, through the routes: the Moderation tab
// (/api/live/:key/mod) for the streamer and their mods only, the streamer's chat settings held on the
// server in the chat route (slow mode, who may chat, blocked words), mods named from the chat, bans
// listed and lifted, the moderation log, End live (/api/live/:key/end) with word to Reel, viewers'
// reports (/api/live/:key/report), and platform staff's acts (/api/staff/live) by their two levels,
// in the operator log, with a suspension refusing a new stream.
//
// Run: npx tsx --test --test-concurrency=1 tests/live-mod-db.test.ts   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const DB = useTestDatabase('live-mod-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');
let chat: typeof import('../src/lib/streamChat.ts');
let auth: typeof import('../src/lib/auth.ts');

let n = 0;
async function person(platformRole: string | null = null) {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `M${n}` }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: `Mod${n}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, liveVis: 'public', liveDelay: 0 } }), ...(platformRole ? { platformRole } : {}) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Mrsn${n}`, rsnNormalized: `mrsn${n}` }).returning();
  return { userId: user.id, accountId: a.id, playerId: pl.id };
}

const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], hud, 1];
const gz = (frames: unknown[]) => writeTape({ v: 1, frames: frames as unknown[][], looks: {} });

const APEX = 'anvilosrs.com';
let ipN = 0;
const ip = () => `10.1.${Math.floor(++ipN / 250)}.${ipN % 250}`;

async function call<T>(userId: number | null, fn: (req: Request) => Promise<Response>, url: string, init: RequestInit = {}, host = 'example.test'): Promise<{ status: number; body: T }> {
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookiesAdapter } = await import('next/dist/server/web/spec-extension/adapters/request-cookies.js');
  const { HeadersAdapter } = await import('next/dist/server/web/spec-extension/adapters/headers.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const headers = new Headers({ 'x-forwarded-for': ip(), 'content-type': 'application/json', host });
  if (userId != null) headers.set('cookie', `admin_session=${auth.signUserToken(userId, `u${userId}`, 'member')}`);
  const req = new Request(`https://${host}${url}`, { ...init, headers });
  const store = { type: 'request', phase: 'render', headers: HeadersAdapter.seal(new Headers(headers)), cookies: RequestCookiesAdapter.seal(new RequestCookies(headers)) };
  const res = await workAsyncStorage.run({ route: '/test' } as never, () => workUnitAsyncStorage.run(store as never, () => fn(req)));
  return { status: res.status, body: (await res.json().catch(() => null)) as T };
}
const P = (key: string) => ({ params: Promise.resolve({ key }) });
const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

/** A running stream of `who`, its key. `startMs` names it (a new one opens a new stream). */
async function stream(who: { userId: number; accountId: number }, clanId: number | null = null, start = Date.now() - 30_000) {
  let r: Awaited<ReturnType<typeof live.storeLiveBatch>> | null = null;
  for (let seq = 0; seq <= 4; seq++) {
    const frames = Array.from({ length: 10 }, (_, i) => tick(start + seq * 6_000 + i * 600, i === 0 ? { inv: [] } : null));
    r = await live.storeLiveBatch({ startMs: start, seq, end: false, key: true }, who.userId, who.accountId, clanId, gz(frames));
    if (!r.ok) return r;
  }
  return r!;
}
async function keyOf(who: { userId: number; accountId: number }, clanId: number | null = null): Promise<string> {
  const r = await stream(who, clanId);
  assert.ok(r.ok, JSON.stringify(r));
  return r.ok ? r.key : '';
}

let mods: typeof import('../src/app/api/live/[key]/mod/route.ts');
let chats: typeof import('../src/app/api/live/[key]/chat/route.ts');
let streamer: Awaited<ReturnType<typeof person>>;
let spaceMod: Awaited<ReturnType<typeof person>>;
let viewer: Awaited<ReturnType<typeof person>>;
let other: Awaited<ReturnType<typeof person>>;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  live = await import('../src/lib/liveStream.ts');
  chat = await import('../src/lib/streamChat.ts');
  auth = await import('../src/lib/auth.ts');
  mods = await import('../src/app/api/live/[key]/mod/route.ts');
  chats = await import('../src/app/api/live/[key]/chat/route.ts');
  streamer = await person();
  spaceMod = await person();
  viewer = await person();
  other = await person();
  const [space] = await db.insert(s.clans).values({ slug: 'modspace', name: 'Mod space', kind: 'creator', plan: 'creator_free' }).returning();
  await db.insert(s.clanStaff).values([
    { clanId: space.id, userId: streamer.userId, role: 'owner' },
    { clanId: space.id, userId: spaceMod.userId, role: 'moderator' },
  ]);
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

const say = (who: number | null, key: string, msg: string) => call<{ error?: string }>(who, (r) => chats.POST(r, P(key)), `/api/live/${key}/chat`, post({ action: 'send', msg }));
const modPost = (who: number | null, key: string, body: unknown) => call<{ error?: string }>(who, (r) => mods.POST(r, P(key)), `/api/live/${key}/mod`, post(body));
const modGet = <T = Record<string, unknown>>(who: number | null, key: string) => call<T>(who, (r) => mods.GET(r, P(key)), `/api/live/${key}/mod`, { method: 'GET' });

test('the Moderation tab: the streamer and their mods only; mods set slow mode and chat mode, not words or mods', async () => {
  const key = await keyOf(streamer);
  assert.equal((await modGet(null, key)).status, 401);
  assert.equal((await modGet(viewer.userId, key)).status, 403);
  const own = await modGet<{ role: string; mods: unknown[] | null }>(streamer.userId, key);
  assert.equal(own.status, 200);
  assert.equal(own.body.role, 'owner');
  assert.ok(Array.isArray(own.body.mods));
  const m = await modGet<{ role: string; mods: unknown[] | null }>(spaceMod.userId, key);
  assert.equal(m.body.role, 'mod');
  assert.equal(m.body.mods, null);

  assert.equal((await modPost(viewer.userId, key, { action: 'slow', slowS: 10 })).status, 403);
  assert.equal((await modPost(spaceMod.userId, key, { action: 'slow', slowS: 3 })).status, 200);
  assert.equal((await modPost(spaceMod.userId, key, { action: 'words', words: ['x1'] })).status, 403);
  assert.equal((await modPost(spaceMod.userId, key, { action: 'addMod', userId: viewer.userId })).status, 403);
  assert.equal((await modPost(streamer.userId, key, { action: 'slow', slowS: 7 })).status, 400);
  assert.equal((await modPost(streamer.userId, key, { action: 'slow', slowS: 0 })).status, 200);
});

test('slow mode holds a viewer on the server with how long to wait; the streamer and mods aren’t held', async () => {
  const key = await keyOf(streamer);
  const row = (await live.streamByKey(key))!;
  assert.equal((await modPost(streamer.userId, key, { action: 'slow', slowS: 10 })).status, 200);
  const t0 = Date.now();
  assert.deepEqual(await chat.sendLine(row, viewer.userId, 'first', t0), { ok: true });
  assert.deepEqual(await chat.sendLine(row, viewer.userId, 'second', t0 + 3_000), { ok: false, status: 429, error: 'Slow mode: wait 7 s.' });
  assert.deepEqual(await chat.sendLine(row, viewer.userId, 'third', t0 + 11_000), { ok: true });
  assert.deepEqual(await chat.sendLine(row, spaceMod.userId, 'mod one', t0), { ok: true });
  assert.deepEqual(await chat.sendLine(row, spaceMod.userId, 'mod two', t0 + 1_000), { ok: true });
  // The viewer is told in the chat state.
  const st = await chat.chatState(row, viewer.userId, null);
  assert.equal(st.slowS, 10);
  assert.equal(st.role, null);
  assert.equal((await chat.chatState(row, streamer.userId, null)).role, 'owner');
  await modPost(streamer.userId, key, { action: 'slow', slowS: 0 });
});

test('who may chat: off holds viewers, signed in hides the lines from signed-out viewers, clan only needs a clan stream', async () => {
  const key = await keyOf(streamer);
  const row = (await live.streamByKey(key))!;
  assert.equal((await modPost(streamer.userId, key, { action: 'mode', mode: 'off' })).status, 200);
  const off = await chat.sendLine(row, other.userId, 'hello?');
  assert.equal(off.ok, false);
  assert.match(!off.ok ? off.error : '', /Chat is off/);
  assert.match((await chat.chatState(row, other.userId, null)).lock ?? '', /Chat is off/);
  assert.deepEqual(await chat.sendLine(row, spaceMod.userId, 'mods still talk'), { ok: true });

  assert.equal((await modPost(streamer.userId, key, { action: 'mode', mode: 'signed_in' })).status, 200);
  const anon = await call<{ lines: unknown[]; hidden: boolean }>(null, (r) => chats.GET(r, P(key)), `/api/live/${key}/chat`, { method: 'GET' });
  assert.equal(anon.status, 200);
  assert.equal(anon.body.hidden, true);
  assert.equal(anon.body.lines.length, 0);
  const signed = await call<{ lines: unknown[]; hidden: boolean }>(other.userId, (r) => chats.GET(r, P(key)), `/api/live/${key}/chat`, { method: 'GET' });
  assert.equal(signed.body.hidden, false);
  assert.ok(signed.body.lines.length > 0);

  // Not started in a clan: clan only can't be picked.
  assert.equal((await modPost(streamer.userId, key, { action: 'mode', mode: 'clan' })).status, 409);
  assert.equal((await modPost(streamer.userId, key, { action: 'mode', mode: 'everyone' })).status, 200);
});

test('blocked words: the streamer’s list, capped, stops a viewer’s line anywhere in it, case aside', async () => {
  const key = await keyOf(streamer);
  assert.equal((await modPost(streamer.userId, key, { action: 'words', words: Array.from({ length: 51 }, (_, i) => `word${i}`) })).status, 400);
  assert.equal((await modPost(streamer.userId, key, { action: 'words', words: ['free gp', 'scam'] })).status, 200);
  const r = await say(other.userId, key, 'get FREE   GP here');
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'Your message has a word the streamer blocked.');
  assert.equal((await say(other.userId, key, 'a fine line')).status, 200);
  // The streamer isn't held by their own list.
  assert.equal((await say(streamer.userId, key, 'no scam here')).status, 200);
  const panel = await modGet<{ settings: { words: string[] } }>(spaceMod.userId, key);
  assert.deepEqual(panel.body.settings.words, ['free gp', 'scam']);
  await modPost(streamer.userId, key, { action: 'words', words: [] });
});

test('mods: only someone who chatted can be named; then they moderate; removing them ends it; space staff can’t be removed here', async () => {
  const fresh = await person();
  const key = await keyOf(streamer);
  assert.equal((await modPost(streamer.userId, key, { action: 'addMod', userId: fresh.userId })).status, 400);
  assert.equal((await say(fresh.userId, key, 'hi streamer')).status, 200);
  const before = await modGet<{ chatters: { userId: number }[] }>(streamer.userId, key);
  assert.ok(before.body.chatters.some((c) => c.userId === fresh.userId));
  assert.equal((await modPost(streamer.userId, key, { action: 'addMod', userId: fresh.userId })).status, 200);
  const got = await modGet<{ role: string }>(fresh.userId, key);
  assert.equal(got.status, 200);
  assert.equal(got.body.role, 'mod');
  const list = await modGet<{ mods: { userId: number; source: string }[] }>(streamer.userId, key);
  assert.deepEqual(
    list.body.mods.map((m) => [m.userId, m.source]).sort(),
    [
      [fresh.userId, 'stream'],
      [spaceMod.userId, 'space'],
    ].sort(),
  );
  assert.equal((await modPost(streamer.userId, key, { action: 'removeMod', userId: spaceMod.userId })).status, 404);
  assert.equal((await modPost(streamer.userId, key, { action: 'removeMod', userId: fresh.userId })).status, 200);
  assert.equal((await modGet(fresh.userId, key)).status, 403);
  const log = await modGet<{ log: { text: string }[] }>(streamer.userId, key);
  assert.ok(log.body.log.some((l) => /made Mod\d+ a mod/.test(l.text)));
  assert.ok(log.body.log.some((l) => /removed Mod\d+ as a mod/.test(l.text)));
});

test('held back: a timeout and a ban show with time left, a mod lifts the timeout, the log says who did what', async () => {
  const a = await person();
  const b = await person();
  const key = await keyOf(streamer);
  await say(a.userId, key, 'line a');
  await say(b.userId, key, 'line b');
  assert.equal((await call(spaceMod.userId, (r) => chats.POST(r, P(key)), `/api/live/${key}/chat`, post({ action: 'timeout', userId: a.userId, minutes: '1h' }))).status, 200);
  assert.equal((await call(streamer.userId, (r) => chats.POST(r, P(key)), `/api/live/${key}/chat`, post({ action: 'ban', userId: b.userId }))).status, 200);
  const p = await modGet<{ bans: { userId: number; kind: string; until: number | null }[]; log: { text: string }[] }>(spaceMod.userId, key);
  const ta = p.body.bans.find((x) => x.userId === a.userId)!;
  assert.equal(ta.kind, 'timeout');
  assert.ok(ta.until! > Date.now() + 59 * 60_000);
  assert.equal(p.body.bans.find((x) => x.userId === b.userId)!.kind, 'ban');
  assert.equal((await modPost(spaceMod.userId, key, { action: 'lift', userId: a.userId })).status, 200);
  assert.deepEqual(await chat.sendLine((await live.streamByKey(key))!, a.userId, 'back again', Date.now() + 60_000), { ok: true });
  const after = await modGet<{ bans: { userId: number }[]; log: { text: string }[] }>(streamer.userId, key);
  assert.equal(after.body.bans.some((x) => x.userId === a.userId), false);
  const texts = after.body.log.map((l) => l.text);
  assert.ok(texts.some((t) => /timed out Mod\d+ for 1 h/.test(t)), texts.join(' | '));
  assert.ok(texts.some((t) => /banned Mod\d+/.test(t)));
  assert.ok(texts.some((t) => /let Mod\d+ chat again/.test(t)));
});

test('End live: the streamer only; it ends now, says who, and tells their Reel to stop', async () => {
  const { POST } = await import('../src/app/api/live/[key]/end/route.ts');
  const key = await keyOf(streamer);
  const listen = await pool.connect();
  const heard: string[] = [];
  listen.on('notification', (m) => m.payload && heard.push(m.payload));
  await listen.query('LISTEN anvil_push');
  try {
    assert.equal((await call(spaceMod.userId, (r) => POST(r, P(key)), `/api/live/${key}/end`, { method: 'POST' })).status, 403);
    assert.equal((await call(viewer.userId, (r) => POST(r, P(key)), `/api/live/${key}/end`, { method: 'POST' })).status, 403);
    assert.equal((await call(streamer.userId, (r) => POST(r, P(key)), `/api/live/${key}/end`, { method: 'POST' })).status, 200);
    const row = (await live.streamByKey(key))!;
    assert.ok(row.endedAt);
    assert.equal(row.endedBy, 'streamer');
    assert.equal((await call(streamer.userId, (r) => POST(r, P(key)), `/api/live/${key}/end`, { method: 'POST' })).status, 409);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(heard.includes(JSON.stringify({ k: 'reel', a: streamer.accountId, m: { t: 'endLive', by: 'streamer' } })), heard.join('\n'));
  } finally {
    await listen.query('UNLISTEN anvil_push');
    listen.release();
  }
});

test('reports: signed in only; the stream or someone else’s line; the same report twice is one', async () => {
  const { POST } = await import('../src/app/api/live/[key]/report/route.ts');
  const key = await keyOf(streamer);
  const row = (await live.streamByKey(key))!;
  await say(other.userId, key, 'something rude');
  const [line] = await db.select().from(s.replayStreamChat).where(and(eq(s.replayStreamChat.streamId, row.id), eq(s.replayStreamChat.userId, other.userId)));
  const rep = (who: number | null, body: unknown) => call<{ error?: string }>(who, (r) => POST(r, P(key)), `/api/live/${key}/report`, post(body));
  assert.equal((await rep(null, { reason: 'spam' })).status, 401);
  assert.equal((await rep(viewer.userId, { reason: 'nope' })).status, 400);
  assert.equal((await rep(viewer.userId, { reason: 'harassment' })).status, 200);
  assert.equal((await rep(viewer.userId, { reason: 'harassment' })).status, 200);
  assert.equal((await rep(viewer.userId, { reason: 'hate', lineId: line.id, note: 'slur' })).status, 200);
  assert.equal((await rep(other.userId, { reason: 'spam', lineId: line.id })).status, 400);
  const rows = await db.select().from(s.replayStreamReports).where(eq(s.replayStreamReports.streamId, row.id));
  assert.equal(rows.length, 2);
  const lineRep = rows.find((r) => r.lineId === line.id)!;
  assert.equal(lineRep.lineBody, 'something rude');
  assert.equal(lineRep.lineUserId, other.userId);
  assert.equal(lineRep.reporterId, viewer.userId);
});

test('staff: support only dismisses; staff end, hide and suspend with a reason, each in the operator log; a suspension refuses a new stream', async () => {
  const { POST } = await import('../src/app/api/staff/live/route.ts');
  const staffLib = await import('../src/lib/liveStaff.ts');
  const support = await person('support');
  const staff = await person('staff');
  const target = await person();
  const key = await keyOf(target);
  const row = (await live.streamByKey(key))!;
  const act = (who: number, body: unknown, host = APEX) => call<{ error?: string }>(who, (r) => POST(r), '/api/staff/live', post(body), host);

  // Not staff, or staff off the apex: the same 404.
  assert.equal((await act(viewer.userId, { action: 'dismiss', reportId: 1 })).status, 404);
  assert.equal((await act(staff.userId, { action: 'end', streamId: row.id, reason: 'test' }, 'example.test')).status, 404);

  assert.equal((await act(support.userId, { action: 'end', streamId: row.id, reason: 'bad stream' })).status, 403);
  assert.equal((await act(staff.userId, { action: 'end', streamId: row.id })).status, 400);

  // The staff list shows it with its open report.
  await call(viewer.userId, (r) => import('../src/app/api/live/[key]/report/route.ts').then((m) => m.POST(r, P(key))), `/api/live/${key}/report`, post({ reason: 'cheating' }));
  const listed = (await staffLib.liveStreamsForStaff()).find((x) => x.id === row.id)!;
  assert.equal(listed.openReports, 1);
  const [report] = await db.select().from(s.replayStreamReports).where(eq(s.replayStreamReports.streamId, row.id));

  // Hide: out of Live now, still running.
  assert.equal((await act(staff.userId, { action: 'hide', streamId: row.id, reason: 'off-topic' })).status, 200);
  assert.equal((await live.liveNow({ accountIds: [target.accountId] }, { clanId: null, insider: false })).length, 0);
  assert.equal((await act(staff.userId, { action: 'unhide', streamId: row.id })).status, 200);
  assert.equal((await live.liveNow({ accountIds: [target.accountId] }, { clanId: null, insider: false })).length, 1);

  // Support dismisses a report; a second hand is refused.
  assert.equal((await act(support.userId, { action: 'dismiss', reportId: report.id })).status, 200);
  assert.equal((await act(staff.userId, { action: 'resolve', reportId: report.id, reason: 'again' })).status, 409);

  // Suspend: what they run ends, a new stream is refused until it is lifted.
  assert.equal((await act(support.userId, { action: 'suspend', userId: target.userId, period: '7d', reason: 'cheating on stream' })).status, 403);
  assert.equal((await act(staff.userId, { action: 'suspend', userId: target.userId, period: '7d', reason: 'cheating on stream' })).status, 200);
  const ended = (await live.streamByKey(key))!;
  assert.ok(ended.endedAt);
  assert.equal(ended.endedBy, 'staff');
  const refused = await stream(target, null, Date.now() - 5_000);
  assert.equal(refused.ok, false);
  assert.equal(!refused.ok && refused.status, 403);
  assert.match(!refused.ok ? refused.error : '', /Live is turned off on your account/);
  assert.equal((await staffLib.liveSuspensions()).some((h) => h.userId === target.userId), true);
  assert.equal((await act(staff.userId, { action: 'unsuspend', userId: target.userId })).status, 200);
  assert.equal((await stream(target, null, Date.now() - 4_000)).ok, true);

  // Staff end of a running stream.
  const key2 = (await live.myLiveStream(target.userId))!.key;
  const row2 = (await live.streamByKey(key2))!;
  assert.equal((await act(staff.userId, { action: 'end', streamId: row2.id, reason: 'reported' })).status, 200);
  assert.equal((await act(staff.userId, { action: 'end', streamId: row2.id, reason: 'reported' })).status, 409);

  // Every act is in the operator log as a change, with the streamer as its person.
  const logged = await db.select().from(s.staffAccessLog).where(eq(s.staffAccessLog.playerId, target.playerId));
  const kinds = logged.map((l) => l.kind).sort();
  assert.deepEqual(kinds, ['live_end', 'live_hide', 'live_hide', 'live_report', 'live_suspend', 'live_suspend'].sort());
  assert.ok(logged.some((l) => l.kind === 'live_suspend' && /cheating on stream/.test(l.term ?? '')));
  assert.equal(logged.find((l) => l.kind === 'live_report')!.actorUserId, support.userId);
});
