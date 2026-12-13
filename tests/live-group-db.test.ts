// Group view against a real database (lib/liveGroup): the "Recording and live (beta)" switch on every group
// route, grouping by asking and accepting, who each viewer sees (a clan-only, link-only or banned member left
// out), the feed held to the group's longest delay, and a left-out member taken out of the others' tapes.
//
// Run: TEST_DATABASE_URL=… npx tsx --test --test-concurrency=1 tests/live-group-db.test.ts

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { callRoute } from './helpers/routeCall.ts';

const DB = useTestDatabase('live-group');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let sw: typeof import('../src/lib/recordingSwitch.ts');
let ps: typeof import('../src/lib/platformSettings.ts');
let lg: typeof import('../src/lib/liveGroup.ts');
let n = 0;

async function stored(value: 'true' | 'false' | null) {
  await ps.setPlatformSetting('recording_enabled', value);
  await ps.setPlatformSetting('recording_allow_users', null);
  sw.forgetRecordingCache();
}

/** A person with a verified character. */
async function player(rsn: string, platformRole: 'none' | 'support' = 'none') {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [u] = await db.insert(s.users).values({ displayName: rsn, playerId: pl.id, platformRole }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn, rsnNormalized: rsn.toLowerCase(), verifiedAt: new Date().toISOString() }).returning();
  return { userId: u.id, accountId: a.id, playerId: pl.id, rsn };
}

/** A raid room: two players (p10, p11) and an NPC wandering, server tick t at `t0 + t * 600`. */
const T0 = Date.now() - 120_000;
const TICKS = 200;
function walk(seed: number): [number, number][] {
  let a = seed;
  const r = () => ((a = (a * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const out: [number, number][] = [[3170, 4420]];
  for (let t = 1; t < TICKS; t++) {
    const [x, y] = out[t - 1];
    out.push(r() < 0.6 ? [x + Math.floor(r() * 3) - 1, y + Math.floor(r() * 3) - 1] : [x, y]);
  }
  return out;
}
const PATHS: Record<string, [number, number][]> = { p10: walk(1), p11: walk(2), n200: walk(3) };
const actor = (key: string, as: string, t: number, npc = -1) => {
  const [x, y] = PATHS[key][t];
  return [as, npc, x * 128 + 64, y * 128 + 64, 0, -1, 808, -1, 30, 30, null, (x << 16) | y];
};

/** Who `me` is in this tape and how far its clock is off: frames from T0, no Player Indicators names (found by tile alone). */
function tape(me: 'p10' | 'p11', clockOff: number) {
  const frames: unknown[][] = [];
  for (let t = 0; t < TICKS; t++) {
    const actors = [actor(me, 'me', t), actor(me === 'p10' ? 'p11' : 'p10', me === 'p10' ? 'p11' : 'p10', t), actor('n200', 'n200', t, 8360)];
    frames.push([T0 + clockOff + t * 600, 0, actors, [], [], t === 0 ? { orbs: [99, 99, 70, 70, 100, 100] } : null, 10_000 + t * 30]);
  }
  return frames;
}

/** A running stream holding `frames`, in batches of 10 ticks. */
async function stream(who: { userId: number; accountId: number }, frames: unknown[][], opts: { visibility?: string; delayMs?: number; clanId?: number | null } = {}) {
  n += 1;
  const now = Date.now();
  const [row] = await db
    .insert(s.replayStreams)
    .values({
      key: `g${String(n).padStart(21, '0')}`,
      userId: who.userId,
      accountId: who.accountId,
      clanId: opts.clanId ?? null,
      clientKey: now + n,
      visibility: opts.visibility ?? 'public',
      delayMs: opts.delayMs ?? 0,
      startedAt: new Date(frames[0][0] as number),
      firstMs: frames[0][0] as number,
      lastMs: frames[frames.length - 1][0] as number,
      lastSeenAt: new Date(now),
    })
    .returning();
  for (let i = 0, seq = 0; i < frames.length; i += 10, seq++) {
    const part = frames.slice(i, i + 10);
    await db.insert(s.replayStreamBatches).values({ streamId: row.id, seq, fromMs: part[0][0] as number, toMs: part[part.length - 1][0] as number, key: seq % 5 === 0, bytes: 100, data: gzipSync(JSON.stringify({ v: 1, frames: part })) });
  }
  return row;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  sw = await import('../src/lib/recordingSwitch.ts');
  ps = await import('../src/lib/platformSettings.ts');
  lg = await import('../src/lib/liveGroup.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

beforeEach(() => sw.forgetRecordingCache());

test('every group route: off, 403 recording_off for players; staff get through', async () => {
  const member = await player('Gate One');
  const staff = await player('Gate Staff', 'support');
  await stored('false');
  const list = await import('../src/app/api/live/group/route.ts');
  const one = await import('../src/app/api/live/group/[key]/route.ts');
  const feed = await import('../src/app/api/live/group/[key]/feed/route.ts');
  const key = { key: 'abcdefghijklmnopqrstuv' };
  for (const [name, call] of [
    ['live/group GET', (u: number) => callRoute(list.GET as never, { userId: u, method: 'GET' })],
    ['live/group POST', (u: number) => callRoute(list.POST as never, { userId: u, body: { title: 'x' } })],
    ['live/group/[key] GET', (u: number) => callRoute(one.GET as never, { userId: u, method: 'GET', params: key })],
    ['live/group/[key] POST', (u: number) => callRoute(one.POST as never, { userId: u, params: key, body: { action: 'accept' } })],
    ['live/group/[key]/feed', (u: number) => callRoute(feed.GET as never, { userId: u, method: 'GET', params: key })],
  ] as const) {
    const off = await call(member.userId);
    assert.equal(off.status, 403, `${name} for a player`);
    assert.equal(off.json.error, 'recording_off', name);
    const ok = await call(staff.userId);
    assert.notEqual(ok.json.error, 'recording_off', `${name} for staff`);
  }
  // The pages: a 404 while off.
  const page = await import('../src/app/live/group/[key]/page.tsx');
  await assert.rejects(() => callPage(() => page.default({ params: Promise.resolve(key) }), member.userId), /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
  await stored(null);
});

/** A server page run as a signed-in person (as callRoute does for routes). */
async function callPage(fn: () => Promise<unknown>, userId: number) {
  let out: unknown;
  let err: unknown;
  await callRoute(
    (async () => {
      try {
        out = await fn();
      } catch (e) {
        err = e;
      }
      return new Response('{}');
    }) as never,
    { userId, method: 'GET' },
  );
  if (err) throw err;
  return out;
}

test('grouping is asked and accepted: invite by character name, accept, decline, the owner leaving ends it', async () => {
  await stored('true');
  const owner = await player('Moys');
  const mate = await player('Iron Tavi');
  const list = await import('../src/app/api/live/group/route.ts');
  const one = await import('../src/app/api/live/group/[key]/route.ts');
  const made = await callRoute(list.POST as never, { userId: owner.userId, body: { title: '  Iron Forge raid team  ', kind: 'raid' } });
  assert.equal(made.status, 200);
  const key = made.json.key as string;
  assert.match(key, /^[A-Za-z0-9_-]{22}$/);
  const bad = await callRoute(one.POST as never, { userId: owner.userId, params: { key }, body: { action: 'invite', name: 'Nobody Here' } });
  assert.equal(bad.status, 404);
  // Only the owner asks.
  const notOwner = await callRoute(one.POST as never, { userId: mate.userId, params: { key }, body: { action: 'invite', name: 'Moys' } });
  assert.equal(notOwner.status, 404);
  assert.equal((await callRoute(one.POST as never, { userId: owner.userId, params: { key }, body: { action: 'invite', name: 'iron tavi' } })).status, 200);
  let mine = (await callRoute(list.GET as never, { userId: mate.userId, method: 'GET' })).json.groups as { pending: boolean; title: string }[];
  assert.equal(mine.length, 1);
  assert.equal(mine[0].pending, true);
  assert.equal(mine[0].title, 'Iron Forge raid team');
  // Not in the group until they accept: not a member of what viewers see.
  const g = (await lg.groupByKey(key))!;
  assert.deepEqual((await lg.groupState(g, null, async () => false)).members.map((m) => m.userId), [owner.userId]);
  assert.equal((await callRoute(one.POST as never, { userId: mate.userId, params: { key }, body: { action: 'accept' } })).status, 200);
  assert.deepEqual((await lg.groupState(g, null, async () => false)).members.map((m) => m.userId).sort(), [owner.userId, mate.userId].sort());
  mine = (await callRoute(list.GET as never, { userId: mate.userId, method: 'GET' })).json.groups as { pending: boolean; title: string }[];
  assert.equal(mine[0].pending, false);
  // The mate leaves; then the owner leaving ends it.
  assert.equal((await callRoute(one.POST as never, { userId: mate.userId, params: { key }, body: { action: 'leave' } })).status, 200);
  assert.deepEqual((await lg.groupState(g, null, async () => false)).members.map((m) => m.userId), [owner.userId]);
  await callRoute(one.POST as never, { userId: owner.userId, params: { key }, body: { action: 'leave' } });
  assert.ok((await lg.groupByKey(key))!.endedAt);
  const feed = await import('../src/app/api/live/group/[key]/feed/route.ts');
  assert.equal((await callRoute(feed.GET as never, { userId: owner.userId, method: 'GET', params: { key } })).status, 404);
});

async function groupOf(owner: { userId: number }, members: { userId: number }[]) {
  const r = await lg.createGroup(owner.userId, { title: 'Raid', kind: 'raid' });
  assert.ok(r.ok);
  const g = (await lg.groupByKey(r.key))!;
  for (const m of members) await db.insert(s.replayStreamGroupMembers).values({ groupId: g.id, userId: m.userId, invitedBy: owner.userId, acceptedAt: new Date() });
  return g;
}

test('who sees whom: a clan-only member left out for outsiders, a link-only one for everyone but themself, a banned one for all; held to the longest delay', async () => {
  await stored('true');
  const [clan] = await db.insert(s.clans).values({ slug: 'group-clan', name: 'Group Clan' }).returning();
  const a = await player('Saltmarsh');
  const b = await player('Kettle');
  const c = await player('Rune Pike');
  const d = await player('Gilded Oak');
  const e = await player('Lynx Ash');
  await stream(a, tape('p10', 0), { delayMs: 0 });
  await stream(b, tape('p11', 0), { visibility: 'clan', clanId: clan.id, delayMs: 30_000 });
  await stream(c, tape('p11', 0), { visibility: 'link', delayMs: 60_000 });
  await stream(d, tape('p11', 0), { delayMs: 0 });
  await db.update(s.players).set({ banned: true }).where((await import('drizzle-orm')).eq(s.players.id, d.playerId));
  const g = await groupOf(a, [b, c, d, e]);
  const outsider = await lg.groupState(g, null, async () => false);
  assert.deepEqual(outsider.members.map((m) => m.name).sort(), ['Lynx Ash', 'Saltmarsh'], 'b (clan), c (link), d (banned) left out; e not streaming shown');
  assert.equal(outsider.members.find((m) => m.name === 'Lynx Ash')!.streamKey, null);
  assert.equal(outsider.holdMs, 60_000, 'held to the longest delay, the left-out ones included');
  const insider = await lg.groupState(g, null, async (id) => id === clan.id);
  assert.deepEqual(insider.members.map((m) => m.name).sort(), ['Kettle', 'Lynx Ash', 'Saltmarsh']);
  const self = await lg.groupState(g, c.userId, async () => false);
  assert.ok(self.members.some((m) => m.name === 'Rune Pike'), 'a link-only streamer sees themself');
});

test('the feed: only streams this viewer may watch, never past the longest delay, a left-out teammate taken out of the others’ tapes', async () => {
  await stored('true');
  const [clan] = await db.insert(s.clans).values({ slug: 'feed-clan', name: 'Feed Clan' }).returning();
  const a = await player('Mossbeard');
  const b = await player('Hollow Fen');
  // b's client clock is 2.4 s ahead: the strip still finds b in a's tape by the game tick.
  const sa = await stream(a, tape('p10', 0), { delayMs: 0 });
  await stream(b, tape('p11', 2_400), { visibility: 'clan', clanId: clan.id, delayMs: 30_000 });
  const g = await groupOf(a, [b]);
  const now = Date.now();
  const out = await lg.groupFeed(g, null, async () => false, new Map(), now);
  assert.equal(out.holdMs, 30_000);
  assert.deepEqual(out.streams.map((x) => x.key), [sa.key], 'only a: b is clan only');
  const frames = (out.streams[0].join?.frames ?? []) as unknown[][];
  assert.ok(frames.length > 0, 'a joined');
  for (const f of frames) {
    assert.ok((f[0] as number) <= now - 30_000, 'never past the group’s longest delay (a has none of its own)');
    assert.ok(!(f[2] as unknown[][]).some((x) => x[0] === 'p11'), 'b is not in a’s tape either');
    assert.ok((f[2] as unknown[][]).some((x) => x[0] === 'n200'), 'everyone else stays');
  }
  // Inside the clan: both streams, b seen in a's tape.
  const ins = await lg.groupFeed(g, null, async (id) => id === clan.id, new Map(), now);
  assert.equal(ins.streams.length, 2);
  const aFrames = (ins.streams.find((x) => x.key === sa.key)!.join?.frames ?? []) as unknown[][];
  assert.ok(aFrames.some((f) => (f[2] as unknown[][]).some((x) => x[0] === 'p11')));
  // Through the route, signed out: the same.
  const feed = await import('../src/app/api/live/group/[key]/feed/route.ts');
  const r = await callRoute(feed.GET as never, { method: 'GET', params: { key: g.key } });
  assert.equal(r.status, 200);
  assert.deepEqual((r.json.streams as { key: string }[]).map((x) => x.key), [sa.key]);
});
