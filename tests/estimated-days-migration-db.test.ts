// Migration 0409 marks the days already stored that were only shares of a late reading.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/estimated-days-migration-db.test.ts

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('estimated-days');
let L: Awaited<ReturnType<typeof loadDb>>;
after(async () => {
  await L.pool.end();
  await dropDatabase(DB);
});

test('days written after they were over are marked, ordinary and empty ones are not', async () => {
  await resetDatabase(DB);
  L = await loadDb();
  const { db, schema: s } = L;
  const [p] = await db.insert(s.players).values({}).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: 'Late', rsnNormalized: 'late' }).returning();
  const row = (day: string, updatedAt: string, xpGained = 5_000) => ({ accountId: a.id, day, updatedAt, xpGained, overallXp: 1 });
  await db.insert(s.memberDailyStats).values([
    row('2026-11-16', '2026-11-23T22:15:02.037Z'),
    row('2026-11-17', '2026-11-23 22:15:02'),
    row('2026-11-18', '2026-11-23T22:15:02.037Z', 0),
    row('2026-11-23', '2026-11-23T22:15:02.037Z'),
    row('2026-11-24', '2026-11-24 23:59:59'),
  ]);
  const update = readFileSync('drizzle/0409_estimated_days.sql', 'utf8').split('--> statement-breakpoint')[1];
  await db.execute(sql.raw(update));
  const rows = await db.select().from(s.memberDailyStats).orderBy(s.memberDailyStats.day);
  assert.deepEqual(rows.map((r) => r.estimated), [true, true, false, false, false]);
});
