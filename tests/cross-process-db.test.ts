// lib/crossProcess on a real Postgres: the guards several site processes share.
//
//   claimWindow   one upsert on rate_limits: the first caller wins until the window lapses.
//   withAdvisoryLock   callers for the same (scope, id) run one at a time; other ids don't wait.
//
// Two processes are stood in for by two callers in this one: the guards live in Postgres, so where the
// callers run makes no difference to them.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('cross-process');

let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let claimWindow: typeof import('../src/lib/crossProcess')['claimWindow'];
let withAdvisoryLock: typeof import('../src/lib/crossProcess')['withAdvisoryLock'];

before(async () => {
  await resetDatabase(DB);
  ({ pool } = await loadDb());
  ({ claimWindow, withAdvisoryLock } = await import('../src/lib/crossProcess'));
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('claimWindow: the first claim wins, the next is refused until the window lapses', async () => {
  const t0 = Date.parse('2026-12-06T12:00:00.000Z');
  assert.equal(await claimWindow('team-progress', '1:2:Abyssal whip', 20_000, t0), true);
  assert.equal(await claimWindow('team-progress', '1:2:Abyssal whip', 20_000, t0 + 5_000), false, 'inside the window');
  assert.equal(await claimWindow('team-progress', '1:2:Abyssal whip', 20_000, t0 + 20_000), true, 'lapsed: claimable again');
  assert.equal(await claimWindow('team-progress', '1:2:Abyssal whip', 20_000, t0 + 25_000), false, 'and held anew');
});

test('claimWindow: keys and scopes are separate', async () => {
  const t0 = Date.parse('2026-12-06T13:00:00.000Z');
  assert.equal(await claimWindow('notable-drop', '7:9:twisted bow', 120_000, t0), true);
  assert.equal(await claimWindow('notable-drop', '7:9:scythe of vitur', 120_000, t0), true, 'another item');
  assert.equal(await claimWindow('race-step-progress', '7:9:twisted bow', 120_000, t0), true, 'another scope');
});

test('claimWindow: of many simultaneous callers, exactly one wins', async () => {
  const t0 = Date.parse('2026-12-06T14:00:00.000Z');
  const results = await Promise.all(Array.from({ length: 12 }, () => claimWindow('race-step-progress', '3:4:5', 60_000, t0)));
  assert.equal(results.filter(Boolean).length, 1);
});

test('withAdvisoryLock: the same id runs one at a time, and the second sees the first one\'s work', async () => {
  const order: string[] = [];
  let refreshed = 0;
  // The shape of a token refresh: read, maybe refresh, write. Only the first should refresh.
  const refresh = (who: string) =>
    withAdvisoryLock('test-refresh', 42, async () => {
      order.push(`${who}:in`);
      if (refreshed === 0) {
        await new Promise((r) => setTimeout(r, 150));
        refreshed++;
      }
      order.push(`${who}:out`);
      return refreshed;
    });
  const [a, b] = await Promise.all([refresh('a'), refresh('b')]);
  assert.equal(refreshed, 1, 'refreshed once');
  assert.deepEqual([a, b], [1, 1]);
  // No interleaving: whoever went first left before the other entered.
  assert.ok(
    order.join(',') === 'a:in,a:out,b:in,b:out' || order.join(',') === 'b:in,b:out,a:in,a:out',
    order.join(','),
  );
});

test('withAdvisoryLock: different ids do not wait on each other', async () => {
  const started = Date.now();
  await Promise.all([1, 2, 3].map((id) => withAdvisoryLock('test-parallel', id, () => new Promise((r) => setTimeout(r, 200)))));
  assert.ok(Date.now() - started < 550, `took ${Date.now() - started}ms`);
});

test('withAdvisoryLock: many sections at once still finish (no pool self-deadlock)', async () => {
  // More distinct ids than the pool has connections, each section using the pool inside: the per-process
  // cap keeps lock holders from taking every connection.
  const { db } = await loadDb();
  const { sql } = await import('drizzle-orm');
  const done = await Promise.all(
    Array.from({ length: 40 }, (_, i) =>
      withAdvisoryLock('test-many', i, async () => {
        await db.execute(sql`select pg_sleep(0.02)`);
        return i;
      }),
    ),
  );
  assert.equal(done.length, 40);
});
