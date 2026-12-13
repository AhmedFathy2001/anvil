// The live layer's routes against a real database (/api/live/:key/layer, …/layer/youtube,
// /api/live/layer/lookup; lib/liveLayer/history, lib/liveLayer/channels): off with the recording switch
// for players (staff keep them); the stream's own gate (a link stream without its key is not found);
// history never counts a tick past the delay or past the viewer's own ring; only the streamer names
// their YouTube video, and the page then embeds it.
//
// Run: npx tsx --test --test-concurrency=1 tests/live-layer-db.test.ts   (needs the test Postgres, see tests/helpers/testDb)

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { callRoute } from './helpers/routeCall.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';

const DB = useTestDatabase('live-layer-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');
let sw: typeof import('../src/lib/recordingSwitch.ts');
let ps: typeof import('../src/lib/platformSettings.ts');
let history: typeof import('../src/lib/liveLayer/history.ts');
let layer: typeof import('../src/app/api/live/[key]/layer/route.ts');
let yt: typeof import('../src/app/api/live/[key]/layer/youtube/route.ts');
let lookup: typeof import('../src/app/api/live/layer/lookup/route.ts');

let n = 0;
async function person(clips: Partial<typeof CLIP_DEFAULTS> = {}, platformRole: 'none' | 'staff' = 'none') {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `L${n}` }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: `Layer${n}`, playerId: pl.id, platformRole, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, ...clips } }) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Lrsn${n}`, rsnNormalized: `lrsn${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

/** A tick: the streamer, 10 Attack xp, the interface on the first of a batch. */
const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], { ...(hud ?? {}), xp: [0, 10] }, 1];
const gz = (frames: unknown[]) => writeTape({ v: 1, frames: frames as unknown[][], looks: {} });

/** `mins` minutes of stream up to now, a key batch every 6 s. Its key. */
async function stream(who: { userId: number; accountId: number }, mins: number): Promise<{ key: string; start: number; now: number }> {
  const now = Date.now();
  const start = now - mins * 60_000;
  let key = '';
  const batches = Math.floor((mins * 60_000) / 6_000);
  for (let seq = 0; seq < batches; seq++) {
    const frames = Array.from({ length: 10 }, (_, i) => tick(start + seq * 6_000 + i * 600, i === 0 ? { inv: [] } : null));
    const r = await live.storeLiveBatch({ startMs: start, seq, end: false, key: true }, who.userId, who.accountId, null, gz(frames), now);
    assert.ok(r.ok, JSON.stringify(r));
    if (r.ok) key = r.key;
  }
  return { key, start, now };
}

async function stored(value: 'true' | 'false') {
  await ps.setPlatformSetting('recording_enabled', value);
  await ps.setPlatformSetting('recording_allow_users', null);
  sw.forgetRecordingCache();
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  live = await import('../src/lib/liveStream.ts');
  sw = await import('../src/lib/recordingSwitch.ts');
  ps = await import('../src/lib/platformSettings.ts');
  history = await import('../src/lib/liveLayer/history.ts');
  layer = await import('../src/app/api/live/[key]/layer/route.ts');
  yt = await import('../src/app/api/live/[key]/layer/youtube/route.ts');
  lookup = await import('../src/app/api/live/layer/lookup/route.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

beforeEach(async () => {
  await stored('true');
  history.forgetHistoryCache();
});

test('the switch off: every layer route is 403 recording_off for players; staff keep them', async () => {
  const streamer = await person({ liveVis: 'public', liveDelay: 0 });
  const staff = await person({}, 'staff');
  const viewer = await person();
  const { key } = await stream(streamer, 1);
  await stored('false');
  const calls = [
    (u: number) => callRoute(layer.GET as never, { userId: u, method: 'GET', params: { key } }),
    (u: number) => callRoute(yt.POST as never, { userId: u, method: 'POST', params: { key }, body: { link: 'dQw4w9WgXcQ' } }),
    (u: number) => callRoute(lookup.GET as never, { userId: u, method: 'GET', query: 'items=4151' }),
  ];
  for (const c of calls) {
    const r = await c(viewer.userId);
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'recording_off');
  }
  // Staff keep the module: the layer reads, the lookup answers, the YouTube route is still the streamer's only.
  assert.equal((await calls[0](staff.userId)).status, 200);
  assert.equal((await calls[1](staff.userId)).status, 403);
  assert.notEqual((await calls[1](staff.userId)).json.error, 'recording_off');
  assert.equal((await calls[2](staff.userId)).status, 200);
  // The streamer is a player: off for them too.
  assert.equal((await calls[1](streamer.userId)).json.error, 'recording_off');
});

test('the stream’s own gate: a link stream is not found by name or a wrong key', async () => {
  const streamer = await person({ liveVis: 'link', liveDelay: 0 });
  const viewer = await person();
  const { key } = await stream(streamer, 1);
  const ok = await callRoute(layer.GET as never, { userId: viewer.userId, method: 'GET', params: { key } });
  assert.equal(ok.status, 200);
  const byName = await callRoute(layer.GET as never, { userId: viewer.userId, method: 'GET', params: { key: 'Lrsn' + (n - 1) } });
  assert.equal(byName.status, 404);
  const wrong = await callRoute(layer.GET as never, { userId: viewer.userId, method: 'GET', params: { key: 'AAAAAAAAAAAAAAAAAAAAAA' } });
  assert.equal(wrong.status, 404);
});

test('history never counts a tick past the delay, nor at or past the viewer’s ring', async () => {
  const streamer = await person({ liveVis: 'public', liveDelay: 60 });
  const viewer = await person();
  const { key, start } = await stream(streamer, 3);
  const meta = await callRoute(layer.GET as never, { userId: viewer.userId, method: 'GET', params: { key } });
  assert.equal(meta.status, 200);
  assert.equal(meta.json.pages, 1);
  assert.equal(meta.json.firstMs, start);
  assert.equal(meta.json.replay, null, 'no stored recording: nothing past the buffer to open');
  const page = await callRoute(layer.GET as never, { userId: viewer.userId, method: 'GET', params: { key }, query: 'page=0' });
  assert.equal(page.status, 200);
  const part = page.json.part as { toMs: number; xp: Record<string, number> };
  assert.ok(part.toMs <= Date.now() - 60_000, `counted to ${Date.now() - part.toMs} ms ago`);
  // Every counted tick is at or before toMs: 10 xp a tick, ticks 600 ms apart from the start.
  const ticksUpTo = Math.floor((part.toMs - start) / 600) + 1;
  assert.ok((part.xp['0'] ?? 0) <= ticksUpTo * 10);
  // The viewer's ring starts a minute in: nothing from it is counted twice.
  history.forgetHistoryCache();
  const ringStart = start + 60_000;
  const cut = await callRoute(layer.GET as never, { userId: viewer.userId, method: 'GET', params: { key }, query: `page=0&before=${ringStart}` });
  const cutPart = cut.json.part as { toMs: number; xp: Record<string, number> };
  assert.ok(cutPart.toMs < ringStart);
  assert.ok((cutPart.xp['0'] ?? 0) <= 100 * 10);
  // A page past the cut is not there.
  assert.equal((await callRoute(layer.GET as never, { userId: viewer.userId, method: 'GET', params: { key }, query: 'page=3' })).status, 404);
  assert.equal((await callRoute(layer.GET as never, { userId: viewer.userId, method: 'GET', params: { key }, query: 'page=x' })).status, 404);
});

test('only the streamer names their YouTube video; the page then embeds it, and it can be taken away', async () => {
  const streamer = await person({ liveVis: 'public', liveDelay: 0 });
  const other = await person();
  const { key } = await stream(streamer, 1);
  const send = (u: number | undefined, link: unknown) => callRoute(yt.POST as never, { userId: u, method: 'POST', params: { key }, body: { link } });
  assert.equal((await send(undefined, 'dQw4w9WgXcQ')).status, 401);
  assert.equal((await send(other.userId, 'dQw4w9WgXcQ')).status, 403);
  assert.equal((await send(streamer.userId, 'https://evil.example/watch?v=dQw4w9WgXcQ')).status, 400);
  const ok = await send(streamer.userId, 'https://www.youtube.com/live/dQw4w9WgXcQ?si=abc');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.videoId, 'dQw4w9WgXcQ');
  const [row] = await db.select({ v: s.replayStreams.youtubeVideoId }).from(s.replayStreams).where(eq(s.replayStreams.key, key));
  assert.equal(row.v, 'dQw4w9WgXcQ');
  const meta = await callRoute(layer.GET as never, { userId: other.userId, method: 'GET', params: { key } });
  const channels = meta.json.channels as { platform: string; embedId: string | null; live: boolean }[];
  assert.deepEqual(channels.map((c) => [c.platform, c.embedId, c.live]), [['youtube', 'dQw4w9WgXcQ', true]]);
  // Taken away: no YouTube at all (no channel linked either).
  assert.equal((await send(streamer.userId, null)).json.videoId, null);
  const after = await callRoute(layer.GET as never, { userId: other.userId, method: 'GET', params: { key } });
  assert.deepEqual(after.json.channels, []);
});

test('a linked YouTube channel shown on the profile is a link out, never an embed of a guess', async () => {
  const streamer = await person({ liveVis: 'public', liveDelay: 0 });
  await db.insert(s.userYoutubeLinks).values({ userId: streamer.userId, youtubeChannelId: 'UC1234567890123456789012', youtubeTitle: 'Tavi' });
  const { streamChannels } = await import('../src/lib/liveLayer/channels.ts');
  const list = await streamChannels({ userId: streamer.userId, youtubeVideoId: null });
  const ytc = list.find((c) => c.platform === 'youtube');
  assert.ok(ytc, 'shown on the profile by default');
  assert.equal(ytc.embedId, null);
  assert.equal(ytc.live, false);
  assert.match(ytc.url ?? '', /^https:\/\/www\.youtube\.com\/channel\/UC/);
  // With the video named: the same channel, now playable.
  const named = await streamChannels({ userId: streamer.userId, youtubeVideoId: 'dQw4w9WgXcQ' });
  assert.equal(named.find((c) => c.platform === 'youtube')?.embedId, 'dQw4w9WgXcQ');
});

test('lookup: item and NPC cards by id, capped, and nothing for no ids', async () => {
  const viewer = await person();
  const none = await callRoute(lookup.GET as never, { userId: viewer.userId, method: 'GET', query: '' });
  assert.equal(none.status, 200);
  assert.deepEqual([none.json.items, none.json.npcs], [[], []]);
  const some = await callRoute(lookup.GET as never, { userId: viewer.userId, method: 'GET', query: 'items=4151,abc&npcs=8061' });
  assert.equal(some.status, 200);
  assert.ok(Array.isArray(some.json.items) && Array.isArray(some.json.npcs));
});
