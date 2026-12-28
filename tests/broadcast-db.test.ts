// Event broadcast mode against a real database (lib/broadcast, GET /api/events/<id>/broadcast and its
// moment route, the held leaderboard): each team's tiles held to THAT team's stream delay, a team with no
// stream at the event's own pace, link-only and clan-only streams kept off a public event's page (while
// still holding their team), the standings curtain, the moment of a tile from the live buffer, the
// recording switch closing all of it, and Live now's list of events on now.
//
// Run: npx tsx --test --test-concurrency=1 tests/broadcast-db.test.ts (needs the test Postgres, see helpers/testDb).

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq, inArray } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { addHosts } from './helpers/hosts.ts';
import { callRoute } from './helpers/routeCall.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';

const DB = useTestDatabase('broadcast-db');
// Nothing here talks to the outside (Twitch, Kick, Discord): answered with a 404.
globalThis.fetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let route: typeof import('../src/app/api/events/[eventId]/broadcast/route.ts');
let momentRoute: typeof import('../src/app/api/events/[eventId]/broadcast/moment/route.ts');
let bc: typeof import('../src/lib/broadcast.ts');
let live: typeof import('../src/lib/liveStream.ts');
let sw: typeof import('../src/lib/recordingSwitch.ts');
let ps: typeof import('../src/lib/platformSettings.ts');

const ids = {} as Record<string, number>;
let n = 0;

async function person(clips: Partial<typeof CLIP_DEFAULTS> = {}): Promise<{ userId: number; accountId: number; playerId: number; rsn: string }> {
  n += 1;
  const rsn = `Caster${n}`;
  const [pl] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: rsn, discordId: `4200000000000${String(n).padStart(5, '0')}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, ...clips } }) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn, rsnNormalized: rsn.toLowerCase() }).returning();
  return { userId: user.id, accountId: a.id, playerId: pl.id, rsn };
}

const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], hud, 1];
const gz = (frames: unknown[]) => writeTape({ v: 1, frames: frames as unknown[][], looks: {} });

/** A stream row as the live writer leaves it, running now. */
async function streamRow(who: { userId: number; accountId: number }, opts: { visibility?: 'public' | 'clan' | 'link'; delayS: number; clanId?: number | null }) {
  const now = Date.now();
  const [row] = await db
    .insert(s.replayStreams)
    .values({
      key: `k${String(++n).padStart(21, '0')}`,
      userId: who.userId,
      accountId: who.accountId,
      clanId: opts.clanId ?? null,
      clientKey: now + n,
      visibility: opts.visibility ?? 'public',
      delayMs: opts.delayS * 1000,
      startedAt: new Date(now - 600_000),
      firstMs: now - 600_000,
      lastMs: now - 500,
      lastSeenAt: new Date(now - 1_000),
    })
    .returning();
  return row;
}

/** A completion credited `agoMs` before now, stamped as the table stores it ("YYYY-MM-DD HH:MM:SS", UTC). */
async function complete(teamId: number, tileId: number, agoMs: number, creditPlayerId: number | null = null) {
  const at = new Date(Date.now() - agoMs).toISOString().replace('T', ' ').slice(0, 19);
  const [c] = await db.insert(s.completions).values({ teamId, tileId, completedAt: at, creditPlayerId }).returning();
  return c.id;
}

async function board(userId?: number, eventId = ids.event) {
  return callRoute(route.GET, { userId, slug: 'casters', params: { eventId: String(eventId) } });
}

async function stored(value: 'true' | 'false' | null) {
  await ps.setPlatformSetting('recording_enabled', value);
  sw.forgetRecordingCache();
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  route = await import('../src/app/api/events/[eventId]/broadcast/route.ts');
  momentRoute = await import('../src/app/api/events/[eventId]/broadcast/moment/route.ts');
  bc = await import('../src/lib/broadcast.ts');
  live = await import('../src/lib/liveStream.ts');
  sw = await import('../src/lib/recordingSwitch.ts');
  ps = await import('../src/lib/platformSettings.ts');

  ids.clan = (await addHosts({ slug: 'casters', name: 'The Casters', inGameName: 'Casters' }))[0].id;
  const running = { startDate: '2020-01-01 00:00:00', endDate: '2099-01-01 00:00:00', boardSize: 3, tilesRevealed: 1, startNotified: 1 };
  ids.event = (await db.insert(s.events).values({ clanId: ids.clan, name: 'Winter Bingo', visibility: 'public', ...running }).returning())[0].id;
  ids.ember = (await db.insert(s.teams).values({ eventId: ids.event, name: 'Ember', color: '#e3b38a' }).returning())[0].id;
  ids.tide = (await db.insert(s.teams).values({ eventId: ids.event, name: 'Tide', color: '#9fc6e8' }).returning())[0].id;
  for (let i = 0; i < 4; i++) ids[`t${i}`] = (await db.insert(s.tiles).values({ eventId: ids.event, position: i, label: `Tile ${i}` } as never).returning())[0].id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

beforeEach(async () => {
  await stored(null);
});

test('each team’s tiles are held to its own stream delay; a team with no stream shows at once', async () => {
  const moys = await person({ liveDelay: 60 });
  const kettle = await person();
  ids.moys = moys.accountId;
  ids.moysUser = moys.userId;
  ids.moysSeat = (await db.insert(s.eventParticipants).values({ eventId: ids.event, name: moys.rsn, accountId: moys.accountId, teamId: ids.ember }).returning())[0].id;
  ids.kettleSeat = (await db.insert(s.eventParticipants).values({ eventId: ids.event, name: kettle.rsn, accountId: kettle.accountId, teamId: ids.tide }).returning())[0].id;
  ids.kettle = kettle.accountId;
  ids.kettleUser = kettle.userId;

  // Ember streams at a 60 s delay (real batches, so the moment test below has a live buffer).
  const now = Date.now();
  const start = now - 200_000;
  for (let i = 0; i * 1200 < 199_000; i++) {
    const ms = start + i * 1200;
    const key = i % 25 === 0;
    const r = await live.storeLiveBatch({ startMs: start, seq: i, end: false, key }, moys.userId, moys.accountId, ids.clan, gz([tick(ms, key ? { inv: [1] } : null), tick(ms + 600)]), now);
    assert.ok(r.ok, `batch ${i}`);
  }
  const [stream] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, moys.userId));
  assert.equal(stream.delayMs, 60_000);
  ids.streamKeyHolder = stream.id;

  ids.emberFresh = await complete(ids.ember, ids.t0, 10_000, ids.moysSeat); // inside the delay: held
  ids.emberOld = await complete(ids.ember, ids.t1, 90_000, ids.moysSeat); // past it: shown
  ids.tideFresh = await complete(ids.tide, ids.t0, 3_000); // no stream: shown at once

  const res = await board();
  assert.equal(res.status, 200);
  const st = res.json as unknown as import('../src/lib/broadcast.ts').EventBroadcastState;
  assert.deepEqual(st.done.map((d) => d.id).sort(), [ids.emberOld, ids.tideFresh].sort());
  assert.ok(!st.done.some((d) => d.id === ids.emberFresh), 'the fresh Ember tile is not on the board before Ember’s picture shows it');
  assert.equal(st.teams.find((t) => t.id === ids.ember)!.done, 1);
  assert.equal(st.teams.find((t) => t.id === ids.ember)!.holdS, 60);
  assert.equal(st.teams.find((t) => t.id === ids.tide)!.holdS, 0);
  assert.equal(st.holdNote, 'Board follows the 60 s delay');
  assert.deepEqual(st.streams.map((x) => x.rsn), [moys.rsn]);
  assert.equal(st.streams[0].teamId, ids.ember);
  assert.equal(st.grid?.cols, 3);
  assert.equal(st.done.find((d) => d.id === ids.emberOld)!.by, moys.rsn);
  // Nothing in the answer tells of the held tile: Ember has no mark on it.
  assert.ok(!st.done.some((d) => d.teamId === ids.ember && d.tileId === ids.t0));

  // Once the delay has played out it shows.
  const later = await bc.eventBroadcast((await db.query.events.findFirst({ where: eq(s.events.id, ids.event) }))!, { userId: null, insider: async () => false }, { hidden: false }, Date.now() + 60_000);
  assert.ok(later.done.some((d) => d.id === ids.emberFresh));
});

test('a link-only stream never shows, nor a clan-only one on a public event, yet both hold their team', async () => {
  // Tide's player goes live link-only at 120 s: Tide's fresh tile is held now, the stream not listed.
  await streamRow({ userId: ids.kettleUser, accountId: ids.kettle }, { visibility: 'link', delayS: 120 });
  let st = (await board()).json as unknown as import('../src/lib/broadcast.ts').EventBroadcastState;
  assert.ok(!st.done.some((d) => d.id === ids.tideFresh), 'held to the link stream’s delay');
  assert.equal(st.teams.find((t) => t.id === ids.tide)!.holdS, 0, 'the page says nothing of a stream it does not show');
  assert.ok(!st.streams.some((x) => x.accountId === ids.kettle), 'never a link stream');
  assert.equal(st.holdNote, 'Board follows the 60 s delay', 'the note counts shown streams only');
  // Held at the longest delay there is, not the link stream's own: the wait tells nothing of it.
  const ev0 = (await db.query.events.findFirst({ where: eq(s.events.id, ids.event) }))!;
  const at150 = await bc.eventBroadcast(ev0, { userId: null, insider: async () => false }, { hidden: false }, Date.now() + 150_000);
  assert.ok(!at150.done.some((d) => d.id === ids.tideFresh), 'past the link stream’s 120 s, still held');
  const at310 = await bc.eventBroadcast(ev0, { userId: null, insider: async () => false }, { hidden: false }, Date.now() + 310_000);
  assert.ok(at310.done.some((d) => d.id === ids.tideFresh));

  // A clan-only Ember stream: off this public event's page even for a clan insider.
  const ash = await person();
  await db.insert(s.eventParticipants).values({ eventId: ids.event, name: ash.rsn, accountId: ash.accountId, teamId: ids.ember });
  await db.insert(s.clanMemberships).values({ clanId: ids.clan, accountId: ash.accountId });
  await streamRow(ash, { visibility: 'clan', delayS: 30, clanId: ids.clan });
  st = (await board(ids.kettleUser)).json as unknown as import('../src/lib/broadcast.ts').EventBroadcastState;
  assert.ok(!st.streams.some((x) => x.accountId === ash.accountId));
  // On a clan event, an insider sees it; a stranger does not.
  const ev = (await db.query.events.findFirst({ where: eq(s.events.id, ids.event) }))!;
  const clanEvent = { ...ev, visibility: 'clan' };
  const insider = await bc.eventBroadcast(clanEvent, { userId: ids.kettleUser, insider: async (c) => c === ids.clan }, { hidden: false });
  const stranger = await bc.eventBroadcast(clanEvent, { userId: ids.kettleUser, insider: async () => false }, { hidden: false });
  assert.ok(insider.streams.some((x) => x.accountId === ash.accountId));
  assert.ok(!stranger.streams.some((x) => x.accountId === ash.accountId));
  // A banned streamer's stream is off the page too.
  await db.update(s.players).set({ banned: true }).where(eq(s.players.id, ash.playerId));
  const banned = await bc.eventBroadcast(clanEvent, { userId: ids.kettleUser, insider: async () => true }, { hidden: false });
  assert.ok(!banned.streams.some((x) => x.accountId === ash.accountId));
  // While it plays, Ember (whose clan-only stream nobody here may see) waits the longest delay too.
  const hiddenEmber = await bc.eventBroadcast(ev, { userId: null, insider: async () => false }, { hidden: false });
  assert.ok(!hiddenEmber.done.some((d) => d.id === ids.emberOld), 'held past its shown 60 s');
  assert.equal(hiddenEmber.teams.find((t) => t.id === ids.ember)!.holdS, 60, 'the page still says only the shown 60 s');
  await db.delete(s.replayStreams).where(eq(s.replayStreams.userId, ash.userId));
});

test('the standings curtain: a stranger sees no team’s tiles, a player their own only', async () => {
  const ev = (await db.query.events.findFirst({ where: eq(s.events.id, ids.event) }))!;
  const st = await bc.eventBroadcast(ev, { userId: null, insider: async () => false }, { hidden: true, revealAt: null, mode: 'at-end', ownTeamIds: new Set([ids.ember]) });
  assert.ok(st.curtain);
  assert.ok(st.done.every((d) => d.teamId === ids.ember));
  assert.equal(st.teams.find((t) => t.id === ids.tide)!.done, null, 'the hidden team’s count is not shown as zero');
});

test('a hidden board: no tiles and no results for the public', async () => {
  await db.update(s.events).set({ tilesRevealed: 0 }).where(eq(s.events.id, ids.event));
  const st = (await board()).json as unknown as import('../src/lib/broadcast.ts').EventBroadcastState;
  await db.update(s.events).set({ tilesRevealed: 1 }).where(eq(s.events.id, ids.event));
  assert.equal(st.boardHidden, true);
  assert.deepEqual(st.tiles, []);
  assert.deepEqual(st.done, []);
});

test('a done tile opens its moment from the live buffer; a held one opens nothing', async () => {
  const ok = await callRoute(momentRoute.GET, { slug: 'casters', params: { eventId: String(ids.event) }, query: `c=${ids.emberOld}` });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.kind, 'live');
  const src = String(ok.json.src);
  const m = /^\/api\/live\/([A-Za-z0-9_-]{22})\/replay\?from=(\d+)&to=(\d+)$/.exec(src);
  assert.ok(m, src);
  const to = Number(m![3]);
  assert.ok(to <= Date.now() - 60_000 + 1_000, 'never past what the picture shows');
  const held = await callRoute(momentRoute.GET, { slug: 'casters', params: { eventId: String(ids.event) }, query: `c=${ids.emberFresh}` });
  assert.equal(held.status, 404, 'a held tile says nothing yet');
  const bad = await callRoute(momentRoute.GET, { slug: 'casters', params: { eventId: String(ids.event) }, query: 'c=999999' });
  assert.equal(bad.status, 404);
});

test('an event the viewer may not see is a 404; the recording switch off closes both routes', async () => {
  const hidden = (await db.insert(s.events).values({ clanId: ids.clan, name: 'Invite only', visibility: 'invited', boardSize: 3, startDate: '2020-01-01 00:00:00' }).returning())[0].id;
  assert.equal((await board(undefined, hidden)).status, 404);
  await stored('false');
  const off = await board();
  assert.equal(off.status, 403);
  assert.equal(off.json.error, 'recording_off');
  const offMoment = await callRoute(momentRoute.GET, { slug: 'casters', params: { eventId: String(ids.event) }, query: `c=${ids.emberOld}` });
  assert.equal(offMoment.status, 403);
  // Platform staff keep it while it is off.
  const [staff] = await db.insert(s.users).values({ displayName: 'Staffer', platformRole: 'staff' }).returning();
  assert.equal((await board(staff.id)).status, 200);
  assert.equal(await sw.recordingOn(null), false);
});

test('a held leaderboard: a streamer’s count shows as it stood their delay ago, never the newer one', async () => {
  const who = await person();
  const scope = 'weekly:1';
  const t0 = Date.now();
  // First sight: nothing old enough yet.
  let v = await bc.heldValues(scope, [{ accountId: who.accountId, value: 10, holdMs: 60_000 }], t0);
  assert.equal(v.get(who.accountId), null);
  // 70 s later it is 12: the 10 seen 70 s ago shows, not the 12.
  v = await bc.heldValues(scope, [{ accountId: who.accountId, value: 12, holdMs: 60_000 }], t0 + 70_000);
  assert.equal(v.get(who.accountId), 10);
  // The same value again writes nothing.
  await bc.heldValues(scope, [{ accountId: who.accountId, value: 12, holdMs: 60_000 }], t0 + 75_000);
  const rows = await db.select().from(s.broadcastSamples).where(and(eq(s.broadcastSamples.scope, scope), eq(s.broadcastSamples.accountId, who.accountId)));
  assert.equal(rows.length, 2);
  // 63 s after the 12 was seen it shows.
  v = await bc.heldValues(scope, [{ accountId: who.accountId, value: 12, holdMs: 60_000 }], t0 + 70_000 + 63_000);
  assert.equal(v.get(who.accountId), 12);
  // A player with no stream: the value now, nothing written.
  const other = await person();
  v = await bc.heldValues(scope, [{ accountId: other.accountId, value: 4, holdMs: 0 }], t0);
  assert.equal(v.get(other.accountId), 4);
  assert.equal((await db.select().from(s.broadcastSamples).where(eq(s.broadcastSamples.accountId, other.accountId))).length, 0);
  // Old samples go once a newer old one stands in for them.
  await bc.heldValues(scope, [{ accountId: who.accountId, value: 20, holdMs: 60_000 }], t0 + 20 * 60_000);
  const left = await db.select().from(s.broadcastSamples).where(eq(s.broadcastSamples.accountId, who.accountId));
  assert.deepEqual(left.map((r) => Number(r.value)).sort((a, b) => a - b), [12, 20]);
});

test('Live now lists the event on now for whoever may see it, with its broadcast address', async () => {
  const list = await bc.liveBroadcasts([{ accountId: ids.moys }], { event: async () => true, weekly: async () => true });
  const hit = list.find((b) => b.name === 'Winter Bingo');
  assert.ok(hit);
  assert.equal(hit!.path, `/c/casters/events/${ids.event}/broadcast`);
  assert.equal(hit!.kind, 'event');
  const none = await bc.liveBroadcasts([{ accountId: ids.moys }], { event: async () => false, weekly: async () => false });
  assert.deepEqual(none, []);
  // And the event page's entry counts the streams this viewer would see there.
  const ev = (await db.query.events.findFirst({ where: eq(s.events.id, ids.event) }))!;
  assert.equal(await bc.eventStreamCount(ev, { userId: null, insider: async () => false }), 1);
});

test('a boss of the week’s broadcast: the streamer’s count held, others live, behind the recording switch', async () => {
  const weekly = await import('../src/app/api/weekly/[id]/broadcast/route.ts');
  const caster = await person({ liveDelay: 60 });
  const quiet = await person();
  const seat = async (accountId: number) => (await db.insert(s.clanMemberships).values({ clanId: ids.clan, accountId }).returning())[0].id;
  const [comp] = await db
    .insert(s.weeklyCompetitions)
    .values({ clanId: ids.clan, type: 'boss', metric: 'vorkath', title: 'Vorkath Week', startDate: '2020-01-01T00:00:00Z', endDate: '2099-01-01T00:00:00Z', status: 'active' })
    .returning();
  await db.insert(s.weeklyParticipants).values({ competitionId: comp.id, clanMemberId: await seat(caster.accountId), rsn: caster.rsn, rsnNormalized: caster.rsn.toLowerCase(), baselineValue: 100, currentValue: 140 } as never);
  await db.insert(s.weeklyParticipants).values({ competitionId: comp.id, clanMemberId: await seat(quiet.accountId), rsn: quiet.rsn, rsnNormalized: quiet.rsn.toLowerCase(), baselineValue: 10, currentValue: 30 } as never);
  await streamRow(caster, { visibility: 'public', delayS: 60 });
  const call = () => callRoute(weekly.GET, { slug: 'casters', params: { id: String(comp.id) } });
  const first = await call();
  assert.equal(first.status, 200);
  const rows = first.json.rows as { rsn: string; value: number | null; held: boolean; streamKey: string | null }[];
  const c = rows.find((r) => r.rsn === caster.rsn)!;
  const q = rows.find((r) => r.rsn === quiet.rsn)!;
  assert.equal(c.held, true);
  assert.equal(c.value, null, 'first sight of a held count: nothing yet, never the count now');
  assert.ok(c.streamKey);
  assert.equal(q.value, 20);
  assert.equal(q.held, false);
  await stored('false');
  assert.equal((await call()).status, 403);
});

test('a stream the viewer may not see changes nothing in the answer: the same as if it did not exist, but for a bounded wait', async () => {
  const running = { startDate: '2020-01-01 00:00:00', endDate: '2099-01-01 00:00:00', boardSize: 3, tilesRevealed: 1, startNotified: 1 };
  const [ev] = await db.insert(s.events).values({ clanId: ids.clan, name: 'Quiet Bingo', visibility: 'public', ...running }).returning();
  const [p] = await db.insert(s.teams).values({ eventId: ev.id, name: 'Pine', color: '#a8d6a0' }).returning();
  const [q] = await db.insert(s.teams).values({ eventId: ev.id, name: 'Quill', color: '#c9a7e0' }).returning();
  const tile = (await db.insert(s.tiles).values({ eventId: ev.id, position: 0, label: 'Q0' } as never).returning())[0].id;
  const tile2 = (await db.insert(s.tiles).values({ eventId: ev.id, position: 1, label: 'Q1' } as never).returning())[0].id;
  const pine = await person();
  const quill = await person();
  await db.insert(s.clanMemberships).values({ clanId: ids.clan, accountId: quill.accountId });
  await db.insert(s.eventParticipants).values({ eventId: ev.id, name: pine.rsn, accountId: pine.accountId, teamId: p.id });
  await db.insert(s.eventParticipants).values({ eventId: ev.id, name: quill.rsn, accountId: quill.accountId, teamId: q.id });
  await complete(p.id, tile, 600_000);
  await complete(q.id, tile2, 600_000);
  const outsider = { userId: ids.kettleUser, insider: async () => false };
  const strip = (x: unknown) => JSON.parse(JSON.stringify(x, (k, v) => (k === 'now' ? undefined : v)));
  const without = strip(await bc.eventBroadcast(ev, outsider, { hidden: false }));
  const link = await streamRow(pine, { visibility: 'link', delayS: 30 });
  const clanOnly = await streamRow(quill, { visibility: 'clan', delayS: 120, clanId: ids.clan });
  const withHidden = strip(await bc.eventBroadcast(ev, outsider, { hidden: false }));
  assert.deepEqual(withHidden, without);
  // On a clan event, a stranger to the clan: the same again.
  const clanEv = { ...ev, visibility: 'clan' };
  assert.deepEqual(strip(await bc.eventBroadcast(clanEv, outsider, { hidden: false })), strip({ ...without, streams: [] }));

  // The boss of the week, likewise: no held flag, no stream, a value as if there were no stream.
  const [comp] = await db
    .insert(s.weeklyCompetitions)
    .values({ clanId: ids.clan, type: 'boss', metric: 'zulrah', title: 'Zulrah Week', startDate: '2020-01-01T00:00:00Z', endDate: '2099-01-01T00:00:00Z', status: 'active' })
    .returning();
  const board = [{ rsn: pine.rsn, gained: 30 }, { rsn: quill.rsn, gained: 12 }];
  const parts = [{ rsn: pine.rsn, accountId: pine.accountId }, { rsn: quill.rsn, accountId: quill.accountId }];
  const seen = new Date(Date.now() - 400_000);
  await db.insert(s.broadcastSamples).values([{ scope: `weekly:${comp.id}`, accountId: pine.accountId, value: 30, seenAt: seen }, { scope: `weekly:${comp.id}`, accountId: quill.accountId, value: 12, seenAt: seen }]);
  const wWith = strip(await bc.weeklyBroadcast(comp, board, parts, outsider));
  await db.delete(s.replayStreams).where(inArray(s.replayStreams.id, [link.id, clanOnly.id]));
  const wWithout = strip(await bc.weeklyBroadcast(comp, board, parts, outsider));
  assert.deepEqual(wWith, wWithout);
  // A count not yet old enough under a hidden stream reads like a player not yet updated, never "held".
  await db.insert(s.replayStreams).values({ ...link, id: undefined, key: `k${String(++n).padStart(21, '0')}` } as never);
  const fresh = strip(await bc.weeklyBroadcast(comp, [{ rsn: pine.rsn, gained: 31 }], parts, outsider, Date.now()));
  assert.deepEqual(fresh.rows, [{ rsn: pine.rsn, value: 30, held: false, streamKey: null }]);
});
