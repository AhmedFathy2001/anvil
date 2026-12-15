// Following, the go-live alert and "keep a public replay" against a real database, through the routes
// (lib/liveFollow, lib/liveReplay, /api/live/:key/follow, /api/live/:key/host): a follow is signed in and
// never of yourself; a stream opening tells followers once (the bell notice), clan streams only those in
// the clan, link streams nobody; the replay shares the streamer's recording with the stream's audience
// and turning it off takes back only that share.
//
// Run: npx tsx --test --test-concurrency=1 tests/live-follow-db.test.ts   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq, inArray } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const DB = useTestDatabase('live-follow-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');
let follow: typeof import('../src/lib/liveFollow.ts');
let auth: typeof import('../src/lib/auth.ts');

let n = 0;
async function person(clips: Partial<typeof CLIP_DEFAULTS> = {}) {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `F${n}` }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: `Fol${n}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, ...clips } }) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Frsn${n}`, rsnNormalized: `frsn${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], hud, 1];
const gz = (frames: unknown[]) => writeTape({ v: 1, frames: frames as unknown[][], looks: {} });

async function call<T>(userId: number | null, fn: (req: Request) => Promise<Response>, url: string, init: RequestInit = {}, ip = '10.0.1.9'): Promise<{ status: number; body: T }> {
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
const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

/** A running stream of `who`, its key. Opening it starts the alert in the background; `settle` waits it out. */
async function stream(who: { userId: number; accountId: number }, clanId: number | null, startMs = Date.now() - 30_000): Promise<string> {
  let key = '';
  for (let seq = 0; seq <= 2; seq++) {
    const frames = Array.from({ length: 10 }, (_, i) => tick(startMs + seq * 6_000 + i * 600, i === 0 ? { inv: [] } : null));
    const r = await live.storeLiveBatch({ startMs, seq, end: false, key: true }, who.userId, who.accountId, clanId, gz(frames));
    assert.ok(r.ok, JSON.stringify(r));
    if (r.ok) key = r.key;
  }
  return key;
}
const settle = () => new Promise((r) => setTimeout(r, 400));
const noticesOf = async (userId: number) => db.select().from(s.userNotices).where(and(eq(s.userNotices.userId, userId), eq(s.userNotices.kind, 'live-follow')));

let clanId = 0;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  live = await import('../src/lib/liveStream.ts');
  follow = await import('../src/lib/liveFollow.ts');
  auth = await import('../src/lib/auth.ts');
  const [c] = await db.insert(s.clans).values({ slug: 'folclan', name: 'Fol Clan', kind: 'clan', plan: 'free' }).returning();
  clanId = c.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('POST /follow: signed in only, never yourself; follow, bell off, unfollow', async () => {
  const { POST } = await import('../src/app/api/live/[key]/follow/route.ts');
  const streamer = await person({ liveVis: 'public', liveDelay: 0 });
  const fan = await person();
  const key = await stream(streamer, null);
  await settle();
  assert.equal((await call(null, (r) => POST(r, P(key)), `/api/live/${key}/follow`, post({ follow: true }))).status, 401);
  assert.equal((await call(streamer.userId, (r) => POST(r, P(key)), `/api/live/${key}/follow`, post({ follow: true }), '10.0.1.10')).status, 400);
  const on = await call<{ following: boolean; alerts: boolean; followers: number }>(fan.userId, (r) => POST(r, P(key)), `/api/live/${key}/follow`, post({ follow: true }), '10.0.1.11');
  assert.equal(on.status, 200);
  assert.deepEqual(on.body, { following: true, alerts: true, followers: 1 });
  const bell = await call<{ alerts: boolean }>(fan.userId, (r) => POST(r, P(key)), `/api/live/${key}/follow`, post({ alerts: false }), '10.0.1.11');
  assert.equal(bell.body.alerts, false);
  const off = await call<{ following: boolean; followers: number }>(fan.userId, (r) => POST(r, P(key)), `/api/live/${key}/follow`, post({ follow: false }), '10.0.1.11');
  assert.deepEqual([off.body.following, off.body.followers], [false, 0]);
  assert.deepEqual(await follow.followedStreamerIds(fan.userId), []);
});

test('going live tells each follower once, on the bell; a restart inside the cooldown tells nobody again', async () => {
  const streamer = await person({ liveVis: 'public', liveDelay: 30 });
  const fan = await person();
  const quiet = await person();
  const allOff = await person();
  await follow.setFollow(fan.userId, streamer.userId, true);
  await follow.setFollow(quiet.userId, streamer.userId, true);
  await follow.setFollowAlerts(quiet.userId, streamer.userId, false);
  await follow.setFollow(allOff.userId, streamer.userId, true);
  await follow.setLiveAlerts(allOff.userId, false);
  const key = await stream(streamer, null);
  await settle();
  const got = await noticesOf(fan.userId);
  assert.equal(got.length, 1);
  assert.equal(got[0].title, `Frsn${n - 3} is live`);
  assert.equal((await noticesOf(quiet.userId)).length, 0, 'the bell off for this streamer');
  assert.equal((await noticesOf(allOff.userId)).length, 0, 'alerts off in settings');
  assert.equal(await follow.alertFollowers(key), 0, 'inside the cooldown');
  assert.deepEqual(await follow.followedStreamerIds(fan.userId), [streamer.userId]);
});

test('a clan stream tells only followers in the clan; a link stream nobody', async () => {
  const streamer = await person({ liveVis: 'clan', liveDelay: 0 });
  const inside = await person();
  const outside = await person();
  await db.insert(s.clanMemberships).values({ clanId, accountId: inside.accountId, kind: 'member' });
  await follow.setFollow(inside.userId, streamer.userId, true);
  await follow.setFollow(outside.userId, streamer.userId, true);
  await stream(streamer, clanId);
  await settle();
  assert.equal((await noticesOf(inside.userId)).length, 1);
  assert.equal((await noticesOf(outside.userId)).length, 0);

  const linker = await person({ liveVis: 'link', liveDelay: 0 });
  const fan = await person();
  await follow.setFollow(fan.userId, linker.userId, true);
  await stream(linker, null);
  await settle();
  assert.equal((await noticesOf(fan.userId)).length, 0);
});

test('keep a replay: only the streamer; live, the stream saves itself into the streamer’s running Reel recording (one recording), private till the end, then shared', async () => {
  const { POST } = await import('../src/app/api/live/[key]/host/route.ts');
  const { replayFor } = await import('../src/lib/liveReplay.ts');
  const { flushKeep } = await import('../src/lib/liveKeep.ts');
  const streamer = await person({ liveVis: 'clan', liveDelay: 0 });
  const other = await person();
  // The streamer sits in the clan, so a clan share is allowed.
  await db.insert(s.clanMemberships).values({ clanId, accountId: streamer.accountId, kind: 'member' });
  const start = Date.now() - 30_000;
  const key = await stream(streamer, clanId, start);
  await db.insert(s.clanMemberships).values({ clanId, accountId: other.accountId, kind: 'member' });
  const url = `/api/live/${key}/host`;
  // A Reel recording running when the stream starts: the stream writes into it.
  const [rec] = await db
    .insert(s.replaySessions)
    .values({ userId: streamer.userId, accountId: streamer.accountId, clientKey: start, startedAt: new Date(start - 5_000), lastMs: Date.now(), updatedAt: new Date() })
    .returning();
  assert.equal((await call(other.userId, (r) => POST(r, P(key)), url, post({ publicReplay: true }), '10.0.1.21')).status, 403);
  const on = await call<{ publicReplay: boolean }>(streamer.userId, (r) => POST(r, P(key)), url, post({ publicReplay: true }), '10.0.1.20');
  assert.equal(on.status, 200, 'live: no recording needed, it saves itself');
  let st = (await live.streamByKey(key))!;
  await flushKeep(st.id);
  st = (await live.streamByKey(key))!;
  assert.equal(st.keepSessionId, rec.id, 'saved what the ring held, into the Reel recording: one recording');
  const recRow = async (id: number) => (await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, id)))[0];
  assert.equal((await db.select().from(s.replaySessions).where(eq(s.replaySessions.userId, streamer.userId))).length, 1);
  assert.equal((await recRow(st.keepSessionId!)).visibility, null, 'private while live');
  assert.equal(await replayFor(st, other.userId, async (id) => id === clanId), null, 'nothing offered while live');
  // The stream ends: the recording is shared with the clan.
  await db.update(s.replayStreams).set({ endedAt: new Date(Date.now() - 60_000) }).where(eq(s.replayStreams.id, st.id));
  st = (await live.streamByKey(key))!;
  const kept = st.keepSessionId!;
  assert.equal(await replayFor(st, other.userId, async (id) => id === clanId), `/replay/session/${kept}`);
  assert.equal(await replayFor((await live.streamByKey(key))!, null, async () => false), null, 'outside the clan: no replay');
  assert.deepEqual([(await recRow(kept)).visibility, (await recRow(kept)).clanId], ['clan', clanId], 'a clan stream gives a clan replay');
  await call(streamer.userId, (r) => POST(r, P(key)), url, post({ publicReplay: false }), '10.0.1.20');
  assert.equal((await recRow(kept)).visibility, null, 'back to private');

  // On again after the end shares it again; made public by hand, off leaves the hand-made share alone.
  assert.equal((await call(streamer.userId, (r) => POST(r, P(key)), url, post({ publicReplay: true }), '10.0.1.20')).status, 200);
  assert.equal((await recRow(kept)).visibility, 'clan');
  await db.update(s.replaySessions).set({ visibility: 'public', clanId: null }).where(eq(s.replaySessions.id, kept));
  await call(streamer.userId, (r) => POST(r, P(key)), url, post({ publicReplay: false }), '10.0.1.20');
  assert.equal((await recRow(kept)).visibility, 'public');
});

test('a stream that saved nothing: after the end the switch shares the streamer’s own recording, or says it wasn’t saved', async () => {
  const { POST } = await import('../src/app/api/live/[key]/host/route.ts');
  const streamer = await person({ liveVis: 'public', liveDelay: 0 });
  const start = Date.now() - 600_000;
  const key = await stream(streamer, null, start);
  const st = (await live.streamByKey(key))!;
  await db.update(s.replayStreams).set({ endedAt: new Date(Date.now() - 60_000) }).where(eq(s.replayStreams.id, st.id));
  await db.delete(s.replayStreamBatches).where(eq(s.replayStreamBatches.streamId, st.id));
  const url = `/api/live/${key}/host`;
  const none = await call<{ error: string }>(streamer.userId, (r) => POST(r, P(key)), url, post({ publicReplay: true }), '10.0.1.30');
  assert.equal(none.status, 409);
  assert.match(none.body.error, /wasn’t saved/);
  assert.equal((await live.streamByKey(key))!.publicReplay, false);
  const [rec] = await db
    .insert(s.replaySessions)
    .values({ userId: streamer.userId, accountId: streamer.accountId, clientKey: start, startedAt: new Date(start - 5_000), lastMs: Date.now(), updatedAt: new Date() })
    .returning();
  assert.equal((await call(streamer.userId, (r) => POST(r, P(key)), url, post({ publicReplay: true }), '10.0.1.30')).status, 200);
  assert.equal((await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, rec.id)))[0].visibility, 'public');
});

test('POST /follow by name: only a streamer this viewer may watch; clan-only and link-only streamers are the same 404', async () => {
  const { POST } = await import('../src/app/api/live/follow/route.ts');
  const pub = await person({ liveVis: 'public', liveDelay: 0 });
  const clanOnly = await person({ liveVis: 'clan', liveDelay: 0 });
  const linkOnly = await person({ liveVis: 'link', liveDelay: 0 });
  const inside = await person();
  const outsider = await person();
  await db.update(s.accounts).set({ verifiedAt: new Date().toISOString() }).where(inArray(s.accounts.id, [pub.accountId, clanOnly.accountId, linkOnly.accountId]));
  await db.insert(s.clanMemberships).values({ clanId, accountId: inside.accountId, kind: 'member' });
  await stream(pub, null);
  await stream(clanOnly, clanId);
  await stream(linkOnly, null);
  await settle();
  const rsn = async (a: { accountId: number }) => (await db.select({ r: s.accounts.rsn }).from(s.accounts).where(eq(s.accounts.id, a.accountId)))[0].r;
  const by = (who: number | null, name: string, ip: string) => call<{ followers?: number; error?: string }>(who, POST, '/api/live/follow', post({ name, follow: true }), ip);
  const ok = await by(outsider.userId, await rsn(pub), '10.0.2.1');
  assert.equal(ok.status, 200);
  assert.equal(ok.body.followers, 1);
  const hidden = await by(outsider.userId, await rsn(clanOnly), '10.0.2.2');
  assert.deepEqual([hidden.status, hidden.body.followers], [404, undefined], 'outside the clan: no streamer, no count');
  assert.equal((await by(inside.userId, await rsn(clanOnly), '10.0.2.3')).status, 200, 'inside the clan');
  assert.equal((await by(inside.userId, await rsn(linkOnly), '10.0.2.4')).status, 404, 'link streams are never found by name');
  assert.equal((await by(outsider.userId, 'nobody-here', '10.0.2.5')).status, 404);
});

test('a kept replay is shared with the audience the stream ends with, and a link replay’s code reaches only those who came by the key', async () => {
  const { POST } = await import('../src/app/api/live/[key]/host/route.ts');
  const { replayFor } = await import('../src/lib/liveReplay.ts');
  const streamer = await person({ liveVis: 'public', liveDelay: 0 });
  const member = await person();
  await db.insert(s.clanMemberships).values([
    { clanId, accountId: streamer.accountId, kind: 'member' },
    { clanId, accountId: member.accountId, kind: 'member' },
  ]);
  const start = Date.now() - 30_000;
  const key = await stream(streamer, clanId, start);
  const url = `/api/live/${key}/host`;
  const ip = '10.0.2.20';
  assert.equal((await call(streamer.userId, (r) => POST(r, P(key)), url, post({ publicReplay: true }), ip)).status, 200);
  const insider = async (id: number) => id === clanId;
  const end = async () => db.update(s.replayStreams).set({ endedAt: new Date(Date.now() - 60_000) }).where(eq(s.replayStreams.key, key));
  const recRow = async () => {
    const id = (await live.streamByKey(key))!.keepSessionId!;
    return (await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, id)))[0];
  };

  // Narrowed to the clan while live, then to a link: the replay goes to whoever the stream ends with.
  assert.equal((await call(streamer.userId, (r) => POST(r, P(key)), url, post({ visibility: 'clan' }), ip)).status, 200);
  assert.equal((await call(streamer.userId, (r) => POST(r, P(key)), url, post({ visibility: 'link' }), ip)).status, 200);
  await end();
  const st = (await live.streamByKey(key))!;
  assert.equal(await replayFor(st, member.userId, insider, false), null, 'not by key: no code, no replay');
  const linked = await recRow();
  assert.equal(linked.visibility, 'link');
  assert.equal(await replayFor((await live.streamByKey(key))!, null, async () => false), null);
  const viaKey = await replayFor((await live.streamByKey(key))!, null, async () => false, true);
  assert.ok(viaKey?.includes(linked.shareCode!), `by key: the link replay with its code (${viaKey})`);

  // Second guard: the recording made wider by hand is never offered from the narrower stream.
  await db.update(s.replaySessions).set({ visibility: 'public', shareCode: null }).where(eq(s.replaySessions.id, linked.id));
  assert.equal(await replayFor((await live.streamByKey(key))!, null, async () => false, true), null);
});

test('chat lines carry their look: a fixed colour per person, the rank icon only for the stream’s own clan', async () => {
  const { chatState, sendLine } = await import('../src/lib/streamChat.ts');
  const { nameColour } = await import('../src/lib/liveChatLook.ts');
  const streamer = await person({ liveVis: 'clan', liveDelay: 0 });
  const captain = await person();
  const guest = await person();
  await db.insert(s.clanMemberships).values({ clanId, accountId: captain.accountId, kind: 'member', rank: 'Captain' });
  const key = await stream(streamer, clanId);
  await settle();
  const st = (await live.streamByKey(key))!;
  assert.deepEqual(await sendLine(st, captain.userId, 'gz'), { ok: true });
  assert.deepEqual(await sendLine(st, guest.userId, 'hi @Fol1'), { ok: true });
  const lines = (await chatState(st, null, null)).lines;
  const [a, b] = lines.slice(-2);
  assert.equal(a.look.rankIcon, 'Clan_icon_-_Captain.png');
  assert.equal(a.look.colour, nameColour(captain.userId));
  assert.equal(b.look.rankIcon, null);
  assert.equal(b.look.tier, null);
  assert.equal(a.userId, null, 'the look never hands out who it is');
});
