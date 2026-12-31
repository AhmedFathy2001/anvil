// Replacing a Point Hunt's whole list in one import (tiles/import, `replace: true`), against a real database.
//
// Run: npx tsx --test tests/tile-replace-db.test.ts

import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, asc, eq, isNull } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('tile-replace');
(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let clanId = 0;
let userId = 0;

function session(id: number): string {
  const payload = JSON.stringify({ userId: id, iat: Date.now(), sessionVersion: 0 });
  const sig = crypto.createHmac('sha256', process.env.ADMIN_SESSION_SECRET || 'dev-admin-secret').update(payload).digest('hex');
  return `admin_session=${Buffer.from(payload).toString('base64')}.${sig}`;
}

async function inRequest<T>(req: Request, fn: () => Promise<T>): Promise<T> {
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookiesAdapter } = await import('next/dist/server/web/spec-extension/adapters/request-cookies.js');
  const { HeadersAdapter } = await import('next/dist/server/web/spec-extension/adapters/headers.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const store = {
    type: 'request',
    phase: 'render',
    headers: HeadersAdapter.seal(new Headers(req.headers)),
    cookies: RequestCookiesAdapter.seal(new RequestCookies(new Headers({ cookie: req.headers.get('cookie') ?? '' }))),
  };
  return workAsyncStorage.run({ route: '/test' } as never, () => workUnitAsyncStorage.run(store as never, fn));
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  clanId = (await db.insert(s.hosts).values({ slug: 'alpha', name: 'Alpha' }).returning())[0].id;
  const [player] = await db.insert(s.players).values({ displayName: 'Boss' }).returning();
  userId = (await db.insert(s.users).values({ displayName: 'Boss', playerId: player.id }).returning())[0].id;
  await db.insert(s.clanStaff).values({ clanId, userId, role: 'admin' });
});
after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

const DAY = 86_400_000;
/** Two plain tiles, a combo with a part, one with prize money on it, and a mission. */
async function hunt(over: Partial<typeof s.events.$inferInsert> = {}) {
  const [ev] = await db.insert(s.events).values({ clanId, name: 'Hunt', boardSize: 5, format: 'bingo', scoringMode: 'points', startDate: new Date(Date.now() + DAY).toISOString(), endDate: new Date(Date.now() + 9 * DAY).toISOString(), ...over }).returning();
  const made = await db.insert(s.tiles).values([
    { eventId: ev.id, position: 0, label: 'Old one', points: 5 },
    { eventId: ev.id, position: 1, label: 'Old combo', points: 5, tileType: 'combo' },
    { eventId: ev.id, position: 2, label: 'Paid', points: 5 },
    { eventId: ev.id, position: 3, label: 'A mission', mission: 1 },
    { eventId: ev.id, position: 4, label: 'Old two', points: 5 },
  ]).returning();
  await db.insert(s.tiles).values({ eventId: ev.id, position: 1, label: 'Old part', parentTileId: made[1].id });
  await db.insert(s.cofferEntries).values({ clanId, kind: 'pool', amount: -1_000_000, status: 'reserved', eventId: ev.id, tileId: made[2].id, place: 0 });
  return ev.id;
}
const board = async (eventId: number) => (await db.select().from(s.tiles).where(and(eq(s.tiles.eventId, eventId), isNull(s.tiles.parentTileId))).orderBy(asc(s.tiles.position))).map((t) => [t.position, t.label]);
const parts = async (eventId: number) => (await db.select().from(s.tiles).where(eq(s.tiles.eventId, eventId))).filter((t) => t.parentTileId != null).length;
async function send(eventId: number, body: object) {
  const { POST } = await import('../src/app/api/events/[eventId]/tiles/import/route.ts');
  const req = new Request(`http://localhost/api/events/${eventId}/tiles/import`, { method: 'POST', headers: { ...clanHeaders('alpha'), cookie: session(userId), 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const res = await inRequest(req, () => POST(req, { params: Promise.resolve({ eventId: String(eventId) }) }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
const rows = ['New one', 'New two', 'New three'].map((label) => ({ label, tileType: 'standard', trackedStat: 'zulrah', statType: 'boss', statGoal: 10, points: 7 }));

test('the new list takes the old one\u2019s place; a mission and a tile with prize money stay', async () => {
  const id = await hunt();
  const r = await send(id, { rows, replace: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.created, r.body.replaced, r.body.kept], [3, 3, 1]);
  assert.deepEqual(await board(id), [[0, 'Paid'], [1, 'A mission'], [2, 'New one'], [3, 'New two'], [4, 'New three']]);
  assert.equal(await parts(id), 0, 'the combo took its part with it');
});

test('a prize put on a tile while the new list is being saved stops the swap', async () => {
  const id = await hunt();
  const [old] = (await db.select().from(s.tiles).where(eq(s.tiles.eventId, id))).filter((t) => t.label === 'Old one');
  const other = await pool.connect();
  try {
    // A treasurer's save that has written its entry and not finished: it holds the tile.
    await other.query('begin');
    await other.query("insert into coffer_entries (clan_id, kind, amount, status, event_id, tile_id, place) values ($1, 'pool', -5, 'reserved', $2, $3, 0)", [clanId, id, old.id]);
    const swap = send(id, { rows, replace: true });
    const first = await Promise.race([swap.then(() => 'done'), new Promise((r) => setTimeout(() => r('waiting'), 700))]);
    assert.equal(first, 'waiting');
    await other.query('commit');
    const r = await swap;
    assert.equal(r.status, 409, JSON.stringify(r.body));
  } finally {
    other.release();
  }
  assert.equal((await board(id)).length, 5);
  assert.equal(await parts(id), 1);
});

test('one bad row and nothing goes', async () => {
  const id = await hunt();
  const before = await board(id);
  const r = await send(id, { rows: [...rows, { label: 'Broken', points: -1 }], replace: true });
  assert.equal(r.status, 400);
  assert.deepEqual(await board(id), before);
  assert.equal(await parts(id), 1);
});

test('only a Point Hunt that has not started', async () => {
  for (const over of [{ startDate: new Date(Date.now() - DAY).toISOString() }, { scoringMode: 'tiles' as const }, { format: 'tilerace' as const }]) {
    const id = await hunt(over);
    const before = await board(id);
    const r = await send(id, { rows, replace: true });
    assert.equal(r.status, 400, JSON.stringify(over));
    assert.deepEqual(await board(id), before);
  }
});

test('adding still goes on the end', async () => {
  const id = await hunt();
  const r = await send(id, { rows, append: true });
  assert.equal(r.status, 200);
  assert.equal((await board(id)).length, 8);
});
