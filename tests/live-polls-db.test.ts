// Polls in a live stream's chat against a real database, through the routes (/api/live/:key/poll and the
// chat route's "!N"): the streamer and their mods start, end and delete; one open poll per stream; one vote
// per signed-in account; bans, timeouts and who-may-chat hold a vote back like a line; each act in the
// moderation log; every change told to the push room (NOTIFY live-poll); the result kept for the catch-up;
// and the whole of it behind the "Recording and live (beta)" switch.
//
// Run: npx tsx --test --test-concurrency=1 tests/live-polls-db.test.ts   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const DB = useTestDatabase('live-polls-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');
let polls: typeof import('../src/lib/livePolls.ts');
let auth: typeof import('../src/lib/auth.ts');
let sw: typeof import('../src/lib/recordingSwitch.ts');
let ps: typeof import('../src/lib/platformSettings.ts');
let pollRoute: typeof import('../src/app/api/live/[key]/poll/route.ts');
let chatRoute: typeof import('../src/app/api/live/[key]/chat/route.ts');
let modRoute: typeof import('../src/app/api/live/[key]/mod/route.ts');

let n = 0;
async function person(platformRole: string | null = null) {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `P${n}` }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: `Poller${n}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, liveVis: 'public', liveDelay: 0 } }), ...(platformRole ? { platformRole } : {}) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Prsn${n}`, rsnNormalized: `prsn${n}` }).returning();
  return { userId: user.id, accountId: a.id, playerId: pl.id };
}

const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], hud, 1];
const gz = (frames: unknown[]) => writeTape({ v: 1, frames: frames as unknown[][], looks: {} });

let ipN = 0;
const ip = () => `10.7.${Math.floor(++ipN / 250)}.${ipN % 250}`;

async function call<T>(userId: number | null, fn: (req: Request) => Promise<Response>, url: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookiesAdapter } = await import('next/dist/server/web/spec-extension/adapters/request-cookies.js');
  const { HeadersAdapter } = await import('next/dist/server/web/spec-extension/adapters/headers.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const headers = new Headers({ 'x-forwarded-for': ip(), 'content-type': 'application/json', host: 'example.test' });
  if (userId != null) headers.set('cookie', `admin_session=${auth.signUserToken(userId, `u${userId}`, 'member')}`);
  const req = new Request(`https://example.test${url}`, { ...init, headers });
  const store = { type: 'request', phase: 'render', headers: HeadersAdapter.seal(new Headers(headers)), cookies: RequestCookiesAdapter.seal(new RequestCookies(headers)) };
  const res = await workAsyncStorage.run({ route: '/test' } as never, () => workUnitAsyncStorage.run(store as never, () => fn(req)));
  return { status: res.status, body: (await res.json().catch(() => null)) as T };
}
const P = (key: string) => ({ params: Promise.resolve({ key }) });
const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) });

async function keyOf(who: { userId: number; accountId: number }, start = Date.now() - 30_000): Promise<string> {
  let r: Awaited<ReturnType<typeof live.storeLiveBatch>> | null = null;
  for (let seq = 0; seq <= 4; seq++) {
    const frames = Array.from({ length: 10 }, (_, i) => tick(start + seq * 6_000 + i * 600, i === 0 ? { inv: [] } : null));
    r = await live.storeLiveBatch({ startMs: start, seq, end: false, key: true }, who.userId, who.accountId, null, gz(frames));
  }
  assert.ok(r?.ok, JSON.stringify(r));
  return r!.ok ? r!.key : '';
}

type State = { poll: { id: number; question: string; answers: string[]; counts: number[]; total: number; open: boolean; mine: number | null; by: string | null; overlay: boolean } | null; lock: string | null; role: string | null };
const pollPost = (who: number | null, key: string, body: unknown) => call<{ error?: string; pollId?: number }>(who, (r) => pollRoute.POST(r, P(key)), `/api/live/${key}/poll`, post(body));
const pollGet = (who: number | null, key: string) => call<State>(who, (r) => pollRoute.GET(r, P(key)), `/api/live/${key}/poll`, { method: 'GET' });
const say = (who: number | null, key: string, msg: string) => call<{ error?: string; voted?: boolean }>(who, (r) => chatRoute.POST(r, P(key)), `/api/live/${key}/chat`, post({ action: 'send', msg }));
const START = { action: 'start', question: 'Which boss next?', answers: ['Vorkath', 'Zulrah', 'Corp'], duration: '2m', overlay: true };

let streamer: Awaited<ReturnType<typeof person>>;
let mod: Awaited<ReturnType<typeof person>>;
let viewer: Awaited<ReturnType<typeof person>>;
let other: Awaited<ReturnType<typeof person>>;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  live = await import('../src/lib/liveStream.ts');
  polls = await import('../src/lib/livePolls.ts');
  auth = await import('../src/lib/auth.ts');
  sw = await import('../src/lib/recordingSwitch.ts');
  ps = await import('../src/lib/platformSettings.ts');
  pollRoute = await import('../src/app/api/live/[key]/poll/route.ts');
  chatRoute = await import('../src/app/api/live/[key]/chat/route.ts');
  modRoute = await import('../src/app/api/live/[key]/mod/route.ts');
  await ps.setPlatformSetting('recording_enabled', 'true');
  sw.forgetRecordingCache();
  streamer = await person();
  mod = await person();
  viewer = await person();
  other = await person();
  await db.insert(s.replayStreamMods).values({ streamerId: streamer.userId, userId: mod.userId, addedBy: streamer.userId });
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('start: the streamer and their mods only, checked, one open poll per stream', async () => {
  const key = await keyOf(streamer);
  assert.equal((await pollPost(null, key, START)).status, 401);
  assert.equal((await pollPost(viewer.userId, key, START)).status, 403);
  assert.equal((await pollPost(mod.userId, key, { ...START, answers: ['Only one'] })).status, 400);
  assert.equal((await pollPost(mod.userId, key, { ...START, answers: ['Same', 'same'] })).status, 400);
  assert.equal((await pollPost(mod.userId, key, { ...START, answers: ['1', '2', '3', '4', '5', '6'] })).status, 400);
  assert.equal((await pollPost(mod.userId, key, { ...START, duration: '1h' })).status, 400);
  const made = await pollPost(mod.userId, key, START);
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.equal((await pollPost(streamer.userId, key, START)).body.error, 'End the open poll first.');
  const st = await pollGet(viewer.userId, key);
  assert.equal(st.status, 200);
  assert.equal(st.body.poll?.question, 'Which boss next?');
  assert.deepEqual(st.body.poll?.answers, ['Vorkath', 'Zulrah', 'Corp']);
  assert.equal(st.body.poll?.open, true);
  assert.equal(st.body.poll?.overlay, true);
  const [asker] = await db.select({ name: s.users.displayName }).from(s.users).where(eq(s.users.id, mod.userId));
  assert.equal(st.body.poll?.by, asker.name);
  assert.equal(st.body.role, null);
  assert.equal((await pollGet(mod.userId, key)).body.role, 'mod');
  // The moderation log has it.
  const log = await call<{ log: { text: string }[] }>(streamer.userId, (r) => modRoute.GET(r, P(key)), `/api/live/${key}/mod`, { method: 'GET' });
  assert.ok(log.body.log.some((l) => /started a poll: Which boss next\?/.test(l.text)), JSON.stringify(log.body.log));
});

test('votes: one per signed-in account, by the card or "!N" in chat (a vote, not a line); "!N" with no poll is chat', async () => {
  const key = await keyOf(streamer);
  const row = (await live.streamByKey(key))!;
  // No poll open: "!2" is a plain line.
  assert.equal((await say(viewer.userId, key, '!2')).status, 200);
  const lines = await db.select().from(s.replayStreamChat).where(and(eq(s.replayStreamChat.streamId, row.id), eq(s.replayStreamChat.body, '!2')));
  assert.equal(lines.length, 1);

  const made = await pollPost(streamer.userId, key, START);
  const pollId = made.body.pollId!;
  assert.equal((await pollPost(null, key, { action: 'vote', pollId, answer: 0 })).status, 401);
  assert.equal((await pollPost(viewer.userId, key, { action: 'vote', pollId, answer: 7 })).status, 400);
  assert.equal((await pollPost(viewer.userId, key, { action: 'vote', pollId, answer: 0 })).status, 200);
  assert.equal((await pollPost(viewer.userId, key, { action: 'vote', pollId, answer: 1 })).body.error, 'You already voted in this poll.');
  // "!2" from chat: counted, no line kept.
  const v = await say(other.userId, key, ' !2 ');
  assert.equal(v.status, 200);
  assert.equal(v.body.voted, true);
  assert.equal((await db.select().from(s.replayStreamChat).where(and(eq(s.replayStreamChat.streamId, row.id), eq(s.replayStreamChat.body, '!2')))).length, 1);
  assert.equal((await say(other.userId, key, '!3')).status, 409);
  assert.equal((await say(other.userId, key, '!9')).status, 400);

  const st = await pollGet(viewer.userId, key);
  assert.deepEqual(st.body.poll?.counts, [1, 1, 0]);
  assert.equal(st.body.poll?.total, 2);
  assert.equal(st.body.poll?.mine, 0);
  assert.equal((await pollGet(streamer.userId, key)).body.poll?.mine, null);
});

test('bans, timeouts and who-may-chat hold a vote back; mods are not held', async () => {
  const key = await keyOf(streamer);
  const row = (await live.streamByKey(key))!;
  const banned = await person();
  const timed = await person();
  await db.insert(s.replayStreamChatBans).values([
    { streamerId: streamer.userId, userId: banned.userId, kind: 'ban', byUserId: streamer.userId },
    { streamerId: streamer.userId, userId: timed.userId, kind: 'timeout', until: new Date(Date.now() + 5 * 60_000), byUserId: mod.userId },
  ]);
  const made = await pollPost(streamer.userId, key, START);
  const pollId = made.body.pollId!;
  const b = await pollPost(banned.userId, key, { action: 'vote', pollId, answer: 0 });
  assert.equal(b.status, 403);
  assert.match(b.body.error ?? '', /banned/);
  assert.equal((await say(banned.userId, key, '!1')).status, 403);
  assert.equal((await pollPost(timed.userId, key, { action: 'vote', pollId, answer: 0 })).status, 403);
  assert.match((await pollGet(banned.userId, key)).body.lock ?? '', /banned/);

  await db.insert(s.replayStreamChatSettings).values({ streamerId: streamer.userId, slowS: 0, mode: 'off', words: [] }).onConflictDoUpdate({ target: s.replayStreamChatSettings.streamerId, set: { mode: 'off' } });
  assert.match((await pollPost(other.userId, key, { action: 'vote', pollId, answer: 2 })).body.error ?? '', /Chat is off/);
  assert.equal((await pollPost(mod.userId, key, { action: 'vote', pollId, answer: 2 })).status, 200);
  await db.update(s.replayStreamChatSettings).set({ mode: 'everyone' }).where(eq(s.replayStreamChatSettings.streamerId, streamer.userId));
  assert.ok(row.id > 0);
});

test('end and delete: mods only, logged; the result stays for the catch-up, a deleted poll is gone', async () => {
  const key = await keyOf(streamer);
  const row = (await live.streamByKey(key))!;
  const first = (await pollPost(streamer.userId, key, START)).body.pollId!;
  await pollPost(viewer.userId, key, { action: 'vote', pollId: first, answer: 0 });
  await pollPost(other.userId, key, { action: 'vote', pollId: first, answer: 0 });
  await pollPost(mod.userId, key, { action: 'vote', pollId: first, answer: 1 });
  assert.equal((await pollPost(viewer.userId, key, { action: 'end', pollId: first })).status, 403);
  assert.equal((await pollPost(mod.userId, key, { action: 'end', pollId: first })).status, 200);
  assert.equal((await pollPost(mod.userId, key, { action: 'end', pollId: first })).status, 409);
  // Ended: no more votes, the card shows the result.
  assert.equal((await pollPost(streamer.userId, key, { action: 'vote', pollId: first, answer: 1 })).status, 409);
  const st = await pollGet(viewer.userId, key);
  assert.equal(st.body.poll?.open, false);
  assert.deepEqual(st.body.poll?.counts, [2, 1, 0]);
  const results = await polls.pollResults(row.id);
  assert.deepEqual(
    results.map((r) => r.line),
    ['Anvil poll: Vorkath won, 67% of 3 votes'],
  );

  // A new one may start now; deleting it takes it and its votes away.
  const second = (await pollPost(streamer.userId, key, { ...START, question: 'Pet this trip?', answers: ['Yes', 'No'], duration: 'open' })).body.pollId!;
  await pollPost(viewer.userId, key, { action: 'vote', pollId: second, answer: 0 });
  assert.equal((await pollPost(viewer.userId, key, { action: 'delete', pollId: second })).status, 403);
  assert.equal((await pollPost(streamer.userId, key, { action: 'delete', pollId: second })).status, 200);
  assert.equal((await db.select().from(s.livePolls).where(eq(s.livePolls.id, second))).length, 0);
  assert.equal((await db.select().from(s.livePollVotes).where(eq(s.livePollVotes.pollId, second))).length, 0);
  assert.equal((await polls.pollResults(row.id)).length, 1);
  const log = await call<{ log: { text: string }[] }>(streamer.userId, (r) => modRoute.GET(r, P(key)), `/api/live/${key}/mod`, { method: 'GET' });
  const texts = log.body.log.map((l) => l.text).join('\n');
  assert.match(texts, /ended the poll: Which boss next\? \(Vorkath won, 67% of 3 votes\)/);
  assert.match(texts, /deleted the poll: Pet this trip\?/);
});

test('a timed poll closes itself at its end (a new one may start); a stream that ended closes its poll', async () => {
  const key = await keyOf(streamer);
  const row = (await live.streamByKey(key))!;
  const t0 = Date.now();
  const made = await polls.startPoll(row, streamer.userId, START, t0);
  assert.equal(made.ok, true);
  const late = t0 + 2 * 60_000 + 1;
  assert.equal((await polls.votePoll(row, viewer.userId, 0, null, late)).ok, false);
  const st = await polls.pollState(row, viewer.userId, late);
  assert.equal(st.poll?.open, false);
  assert.equal((await polls.startPoll(row, streamer.userId, START, late)).ok, true);
  // The stream ends: its poll closes with it.
  await db.update(s.replayStreams).set({ endedAt: new Date(late + 1_000), endedBy: 'streamer' }).where(eq(s.replayStreams.id, row.id));
  const ended = (await live.streamByKey(key))!;
  const after = await polls.pollState(ended, viewer.userId, late + 2_000);
  assert.equal(after.poll?.open, false);
  assert.equal((await polls.startPoll(ended, streamer.userId, START, late + 2_000)).ok, false);
});

test('every change is told to the push room (NOTIFY live-poll with the tallies)', async () => {
  const key = await keyOf(streamer);
  const row = (await live.streamByKey(key))!;
  const client = await pool.connect();
  const heard: string[] = [];
  client.on('notification', (m) => {
    if (m.payload?.startsWith('{"k":"live-poll"')) heard.push(m.payload);
  });
  await client.query('LISTEN anvil_push');
  try {
    const pollId = (await pollPost(streamer.userId, key, START)).body.pollId!;
    await pollPost(viewer.userId, key, { action: 'vote', pollId, answer: 2 });
    await pollPost(streamer.userId, key, { action: 'end', pollId });
    await new Promise((r) => setTimeout(r, 200));
    const wire = await import('../src/lib/push/liveWire.ts');
    const got = heard.map((p) => wire.parseLivePoll(p)!).filter((p) => p.streamId === row.id);
    assert.deepEqual(
      got.map((g) => [g.pollId, g.counts, g.open]),
      [
        [pollId, [0, 0, 0], true],
        [pollId, [0, 0, 1], true],
        [pollId, [0, 0, 1], false],
      ],
    );
  } finally {
    await client.query('UNLISTEN anvil_push');
    client.release();
  }
});

test('the recording switch: off, 403 recording_off for players (and "!N" never reaches a poll); staff get through', async () => {
  const key = await keyOf(streamer);
  const staff = await person('staff');
  await ps.setPlatformSetting('recording_enabled', 'false');
  sw.forgetRecordingCache();
  try {
    for (const [name, r] of [
      ['GET', await pollGet(viewer.userId, key)],
      ['POST start', await pollPost(streamer.userId, key, START)],
      ['POST vote', await pollPost(viewer.userId, key, { action: 'vote', pollId: 1, answer: 0 })],
      ['chat !1', await say(viewer.userId, key, '!1')],
    ] as const) {
      assert.equal(r.status, 403, name);
      assert.equal((r.body as { error?: string }).error, 'recording_off', name);
    }
    const ok = await pollGet(staff.userId, key);
    assert.notEqual((ok.body as unknown as { error?: string }).error, 'recording_off');
  } finally {
    await ps.setPlatformSetting('recording_enabled', 'true');
    sw.forgetRecordingCache();
  }
});
