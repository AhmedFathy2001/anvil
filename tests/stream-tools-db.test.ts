// A streamer's tools on their own platform against a real database (lib/streamTools, its routes, the
// Twitch bot's internal route, the Twitch panel's backend): every surface closed while the "Recording
// and live (beta)" switch is off for the streamer; the overlay at real time and chat and panel held to
// the stream's delay; only switched-on, proved channels answered.
//
// Run: TEST_DATABASE_URL=… npx tsx --test --test-concurrency=1 tests/stream-tools-db.test.ts

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { callRoute } from './helpers/routeCall.ts';

const DB = useTestDatabase('stream-tools');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let sw: typeof import('../src/lib/recordingSwitch.ts');
let ps: typeof import('../src/lib/platformSettings.ts');
let st: typeof import('../src/lib/streamTools/db.ts');
let wire: typeof import('../src/lib/twitchBot/wire.ts');
let ext: typeof import('../src/lib/streamTools/twitchExt.ts');
let n = 0;

const SECRET = Buffer.from('a-sixteen-byte-secret-for-tests!');
const EXT_ENV = { TWITCH_EXTENSION_CLIENT_ID: 'extid', TWITCH_EXTENSION_SECRET: SECRET.toString('base64') };

async function person(platformRole: 'none' | 'staff' = 'none') {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `P${n}` }).returning();
  const [u] = await db.insert(s.users).values({ displayName: `Streamer${n}`, playerId: pl.id, platformRole }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Moys${n}`, rsnNormalized: `moys${n}`, isPrimary: 1 }).returning();
  return { userId: u.id, accountId: a.id, playerId: pl.id, rsn: a.rsn };
}

async function stored(value: 'true' | 'false' | null) {
  await ps.setPlatformSetting('recording_enabled', value);
  await ps.setPlatformSetting('recording_allow_users', null);
  sw.forgetRecordingCache();
}

async function goLive(p: { userId: number; accountId: number }, delayMs = 30_000) {
  const now = Date.now();
  const [row] = await db
    .insert(s.replayStreams)
    .values({ key: `k${n}${now}`, userId: p.userId, accountId: p.accountId, clientKey: now, visibility: 'public', delayMs, startedAt: new Date(now - 600_000), firstMs: now - 600_000, lastMs: now })
    .returning();
  return row;
}

const killTick = (ms: number, kc: number, time: string) => [ms, 0, [], [], [], { chat: [[0, '', `Fight duration: ${time}`], [0, '', `Your Vorkath kill count is: ${kc}.`]] }];

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  sw = await import('../src/lib/recordingSwitch.ts');
  ps = await import('../src/lib/platformSettings.ts');
  st = await import('../src/lib/streamTools/db.ts');
  wire = await import('../src/lib/twitchBot/wire.ts');
  ext = await import('../src/lib/streamTools/twitchExt.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

beforeEach(() => sw.forgetRecordingCache());

test('settings API: off, 403 recording_off; on, layers, switches and the overlay link', async () => {
  const p = await person();
  const api = await import('../src/app/api/stream-tools/route.ts');
  await stored('false');
  for (const [method, body] of [['GET', undefined], ['PATCH', { twitchBot: true }], ['POST', { action: 'rotate' }]] as const) {
    const r = await callRoute(api[method] as never, { userId: p.userId, method, body });
    assert.equal(r.status, 403, method);
    assert.equal(r.json.error, 'recording_off', method);
  }
  await stored('true');
  const got = await callRoute(api.GET as never, { userId: p.userId, method: 'GET' });
  assert.equal(got.status, 200);
  assert.equal(got.json.overlayKey, null);
  assert.equal(got.json.twitchBot, false);
  const layer = await callRoute(api.PATCH as never, { userId: p.userId, method: 'PATCH', body: { layer: 'board', on: false } });
  assert.equal((layer.json.layers as Record<string, boolean>).board, false);
  assert.equal((await callRoute(api.PATCH as never, { userId: p.userId, method: 'PATCH', body: { layer: 'nope', on: true } })).status, 400);
  assert.equal((await callRoute(api.PATCH as never, { userId: p.userId, method: 'PATCH', body: { twitchBot: 'yes' } })).status, 400);
  const made = await callRoute(api.POST as never, { userId: p.userId, method: 'POST', body: { action: 'rotate' } });
  const key1 = made.json.overlayKey as string;
  assert.match(key1, /^[A-Za-z0-9_-]{32}$/);
  const again = await callRoute(api.POST as never, { userId: p.userId, method: 'POST', body: { action: 'rotate' } });
  assert.notEqual(again.json.overlayKey, key1);
  assert.equal(await st.overlayOwner(key1), null, 'the old link stops at once');
  assert.ok(await st.overlayOwner(again.json.overlayKey as string));
  await callRoute(api.POST as never, { userId: p.userId, method: 'POST', body: { action: 'remove' } });
  assert.equal(await st.overlayOwner(again.json.overlayKey as string), null);
  assert.equal((await callRoute(api.GET as never, { method: 'GET' })).status, 401);
  await stored(null);
});

test('overlay: real time, only switched-on layers; closed when the switch is off, for a banned streamer and to the push lookup', async () => {
  await stored('true');
  const p = await person();
  const key = await st.rotateStreamOverlayKey(p.userId);
  await st.saveStreamTools(p.userId, { layers: { board: false } });
  const live = await goLive(p);
  const now = Date.now();
  await st.foldLiveBatch(p.userId, live.id, [killTick(now - 120_000, 23, '1:30'), killTick(now - 1_000, 24, '1:24')]);

  const data = await import('../src/app/api/overlay/stream/[key]/route.ts');
  const page = await import('../src/app/overlay/stream/[key]/route.ts');
  const internal = await import('../src/app/api/internal/push/stream-overlay/route.ts');
  const r = await callRoute(data.GET as never, { method: 'GET', params: { key } });
  assert.equal(r.status, 200);
  const ticker = r.json.ticker as { kills: number; best: string };
  assert.equal(ticker.kills, 2, 'the overlay is the streamer’s own video: no delay');
  assert.equal(ticker.best, '1:24');
  assert.equal(r.json.board, undefined, 'a switched-off layer sends nothing');
  const narrowed = await callRoute(data.GET as never, { method: 'GET', params: { key }, query: 'layers=splits' });
  assert.equal(narrowed.json.ticker, undefined);
  assert.ok(narrowed.json.splits);
  assert.equal((await callRoute(page.GET as never, { method: 'GET', params: { key } })).status, 200);

  const { internalSecret } = await import('../src/lib/push/ticket.ts');
  const push = (k: string) => callRoute(internal.GET as never, { method: 'GET', query: `key=${k}`, headers: { 'x-push-secret': internalSecret('dev-player-secret') } });
  assert.equal((await push(key)).json.userId, p.userId);
  assert.equal((await callRoute(internal.GET as never, { method: 'GET', query: `key=${key}` })).status, 404, 'no secret, no answer');

  await stored('false');
  assert.equal((await callRoute(data.GET as never, { method: 'GET', params: { key } })).status, 404, 'switch off: no trace');
  assert.equal((await callRoute(page.GET as never, { method: 'GET', params: { key } })).status, 404);
  assert.equal((await push(key)).status, 404);
  await stored('true');
  await db.update(s.users).set({ banned: true }).where((await import('drizzle-orm')).eq(s.users.id, p.userId));
  assert.equal((await callRoute(data.GET as never, { method: 'GET', params: { key } })).status, 404, 'banned: closed');
  await stored(null);
});

test('Twitch chat: only proved, switched-on channels; replies held to the stream delay', async () => {
  await stored('true');
  const { eq } = await import('drizzle-orm');
  const p = await person();
  const stranger = await person();
  await db.insert(s.userTwitchLinks).values({ userId: p.userId, twitchUserId: '555001', twitchLogin: 'moys' });
  await db.insert(s.userTwitchLinks).values({ userId: stranger.userId, twitchUserId: '555002', twitchLogin: 'other' });
  const route = await import('../src/app/api/internal/twitch-bot/route.ts');
  const ask = (q: string) => callRoute(route.GET as never, { method: 'GET', query: q, headers: { 'x-bot-secret': wire.botSecret('dev-player-secret') } });

  const listed = () => ask('op=channels').then((r) => (r.json.channels as { broadcasterId: string }[]).map((c) => c.broadcasterId));
  assert.ok(!(await listed()).includes('555001'), 'not switched on: the bot stays out');
  assert.equal((await ask('op=cmd&broadcaster=555001&cmd=stats')).json.reply, null);
  await st.saveStreamTools(p.userId, { twitchBot: true });
  assert.ok((await listed()).includes('555001'));
  assert.ok(!(await listed()).includes('555002'), 'only those who switched it on');

  const live = await goLive(p, 30_000);
  const now = Date.now();
  await st.foldLiveBatch(p.userId, live.id, [killTick(now - 120_000, 23, '1:30'), killTick(now - 1_000, 24, '1:24')]);
  const stats = await ask('op=cmd&broadcaster=555001&cmd=stats');
  assert.match(String(stats.json.reply), /1 Vorkath kill this stream/, 'the kill a second ago is past the 30 s delay: not said yet');
  assert.match(String((await ask('op=cmd&broadcaster=555001&cmd=anvil')).json.reply), /\/live\//);
  assert.equal((await ask('op=cmd&broadcaster=555001&cmd=nope')).status, 400);
  assert.equal((await ask('op=cmd&broadcaster=555002&cmd=stats')).json.reply, null, 'a channel that did not switch it on');

  await stored('false');
  assert.equal((await ask('op=cmd&broadcaster=555001&cmd=stats')).json.reply, null, 'switch off: quiet');
  assert.ok(!(await listed()).includes('555001'), 'switch off: the bot leaves');
  await stored('true');
  await db.update(s.streamTools).set({ twitchBot: false }).where(eq(s.streamTools.userId, p.userId));
  assert.equal((await ask('op=cmd&broadcaster=555001&cmd=stats')).json.reply, null);
  await stored(null);
});

test('Kick: the channel the streamer connected answers, once they switch it on', async () => {
  await stored('true');
  const p = await person();
  const [space] = await db.insert(s.clans).values({ slug: `kick-space-${n}`, name: 'Space', kind: 'creator', plan: 'creator_free' }).returning();
  const stamp = new Date().toISOString();
  await db.insert(s.clanKickChannels).values({ clanId: space.id, kickUserId: '777', kickSlug: 'moyskick', accessToken: 'enc1:x:y:z', refreshToken: 'enc1:x:y:z', expiresAt: stamp, scope: 'chat:write', linkedByUserId: p.userId, connectedAt: stamp, updatedAt: stamp });
  const chat = await import('../src/lib/streamTools/chat.ts');
  assert.equal(await chat.streamCommandReply('kick', '777', 'anvil'), null, 'not switched on');
  assert.deepEqual(await st.kickChannelFor(p.userId), { clanId: space.id, broadcasterId: '777', slug: 'moyskick' });
  await st.saveStreamTools(p.userId, { kickBot: true });
  assert.match(String(await chat.streamCommandReply('kick', '777', 'anvil')), /on Anvil/);
  assert.equal(await chat.streamCommandReply('kick', '778', 'anvil'), null, 'another channel');
  await stored(null);
});

test('Twitch panel: not configured without env; a verified token for a switched-on channel only', async () => {
  await stored('true');
  const p = await person();
  await db.insert(s.userTwitchLinks).values({ userId: p.userId, twitchUserId: '888001', twitchLogin: 'panelguy' });
  const route = await import('../src/app/api/twitch-ext/panel/route.ts');
  const token = ext.signTwitchExtJwt({ exp: Math.floor(Date.now() / 1000) + 60, channel_id: '888001', role: 'viewer', opaque_user_id: 'A1' }, SECRET);
  const call = (t: string | null, origin = 'https://extid.ext-twitch.tv') =>
    callRoute(route.GET as never, { method: 'GET', headers: { ...(t ? { authorization: `Bearer ${t}` } : {}), origin } });

  const notSet = await call(token);
  assert.equal(notSet.status, 503);
  assert.equal(notSet.json.error, 'not_configured');
  Object.assign(process.env, EXT_ENV);
  try {
    assert.equal((await call(null)).status, 401);
    assert.equal((await call(ext.signTwitchExtJwt({ exp: Math.floor(Date.now() / 1000) + 60, channel_id: '888001' }, Buffer.from('wrong-secret-wrong-secret-12345')))).status, 401);
    assert.equal((await call(token)).json.off, true, 'panel not switched on');
    await st.saveStreamTools(p.userId, { twitchPanel: true });
    const on = await call(token);
    assert.equal(on.status, 200);
    assert.equal((on.json.panel as { name: string }).name, p.rsn);
    await stored('false');
    assert.equal((await call(token)).json.off, true, 'switch off: nothing');
  } finally {
    for (const k of Object.keys(EXT_ENV)) delete process.env[k];
    await stored(null);
  }
});

test('board: the streamer’s own team on a public running event; a completion inside the delay waits for chat, not for the overlay', async () => {
  await stored('true');
  const p = await person();
  const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
  const [c] = await db.insert(s.clans).values({ slug: `board-${n}`, name: 'Board host', kind: 'creator', plan: 'creator_free', visibility: 'public' }).returning();
  const [e] = await db.insert(s.events).values({ clanId: c.id, name: 'Winter Bingo', boardSize: 2, visibility: 'public', startDate: iso(-86_400_000), endDate: iso(86_400_000), tilesRevealed: 1 }).returning();
  const [ember, other] = await db.insert(s.teams).values([{ eventId: e.id, name: 'Team Ember', color: '#e3b38a' }, { eventId: e.id, name: 'Blue', color: '#0000ff' }]).returning();
  const [a, b, d] = await db.insert(s.tiles).values([{ eventId: e.id, position: 0, label: 'Visage' }, { eventId: e.id, position: 1, label: 'Vorkath head' }, { eventId: e.id, position: 2, label: 'Fire cape' }]).returning();
  await db.insert(s.eventParticipants).values({ eventId: e.id, accountId: p.accountId, name: p.rsn, teamId: ember.id });
  await db.insert(s.completions).values([
    { tileId: a.id, teamId: ember.id, completedAt: iso(-3_600_000) },
    // Just now: inside the 30 s delay.
    { tileId: b.id, teamId: ember.id, completedAt: iso(-2_000) },
    // Another team's: never counted for this streamer.
    { tileId: d.id, teamId: other.id, completedAt: iso(-3_600_000) },
  ]);
  await goLive(p, 30_000);
  await st.saveStreamTools(p.userId, { twitchBot: true });
  const overlay = await st.streamStats(p.userId, { delayed: false });
  assert.equal(overlay!.board!.team, 'Team Ember');
  assert.equal(overlay!.board!.done, 2, 'the overlay is real time');
  assert.equal(overlay!.board!.total, 3);
  const chat = await st.streamStats(p.userId, { delayed: true });
  assert.equal(chat!.board!.done, 1, 'chat waits for the delay');

  // A clan-only event is never on a platform's public chat.
  await db.update(s.events).set({ visibility: 'clan' }).where((await import('drizzle-orm')).eq(s.events.id, e.id));
  assert.equal((await st.streamStats(p.userId, { delayed: true }))!.board, null);
  await stored(null);
});
