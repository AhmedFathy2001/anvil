// The catch-up rule against a real database: how a late reading is written, and the repair of days
// stored before it (lib/statHistory, lib/records, lib/catchUpRepairDb).
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/catch-up-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('catchup');
let L: Awaited<ReturnType<typeof loadDb>>;
let H: typeof import('../src/lib/statHistory.ts');
let R: typeof import('../src/lib/catchUpRepairDb.ts');

const snap = (xp: number, zulrah: number) => ({
  skills: { overall: { rank: 1, level: 1, xp }, slayer: { rank: 1, level: 1, xp } },
  bosses: { zulrah: { rank: 1, score: zulrah } },
});
const at = (s: string) => new Date(s);
const character = async (rsn: string) => {
  const { db, schema: s } = L;
  const [p] = await db.insert(s.players).values({ displayName: rsn }).returning();
  return (await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase() }).returning())[0].id;
};
const daysOf = (id: number) => L.db.select().from(L.schema.memberDailyStats).where(eq(L.schema.memberDailyStats.accountId, id)).orderBy(L.schema.memberDailyStats.day);
const recordsOf = async (id: number) =>
  Object.fromEntries((await L.db.select().from(L.schema.accountRecords).where(eq(L.schema.accountRecords.accountId, id))).map((r) => [`${r.metric}|${r.period}`, r.value]));

before(async () => {
  await resetDatabase(DB);
  L = await loadDb();
  H = await import('../src/lib/statHistory.ts');
  R = await import('../src/lib/catchUpRepairDb.ts');
});
after(async () => {
  await L.pool.end();
  await dropDatabase(DB);
});

test('a reading ten days late is spread, and sets no day or week record', async () => {
  const id = await character('Late');
  await H.recordDailyStats({ accountId: id, previous: snap(1_000_000, 100), snapshot: snap(1_050_000, 110), previousAt: '2026-12-18T09:00:00Z', now: at('2026-12-18T12:00:00Z') });
  await H.recordDailyStats({ accountId: id, previous: snap(1_050_000, 110), snapshot: snap(2_050_000, 210), previousAt: '2026-12-18T12:00:00Z', now: at('2026-12-28T12:00:00Z') });
  const days = await daysOf(id);
  assert.equal(days.length, 11);
  assert.equal(days.reduce((n, d) => n + d.xpGained, 0), 1_050_000);
  assert.equal(days[0].xpGained, 100_000); // its own 50k and half a day's share
  assert.equal(days[5].xpGained, 100_000);
  assert.equal(days.reduce((n, d) => n + (JSON.parse(d.deltas!).bosses?.zulrah ?? 0), 0), 110);
  assert.equal(days[10].overallXp, 2_050_000);
  assert.ok(days.every((d, i) => i === 0 || d.overallXp > days[i - 1].overallXp));
  // The first day was seen played and so was the reading's own; the nine between are shares.
  assert.deepEqual(days.map((d) => d.estimated), [false, ...Array(9).fill(true), false]);
  const rec = await recordsOf(id);
  assert.equal(rec['zulrah|day'], 10);
  assert.equal(rec['zulrah|week'], 10);
  assert.equal(rec['zulrah|month'], 110);
  // Played on from here: counted from this reading, not from before the gap.
  await H.recordDailyStats({ accountId: id, previous: snap(2_050_000, 210), snapshot: snap(2_100_000, 225), previousAt: '2026-12-28T12:00:00Z', now: at('2026-12-28T15:00:00Z') });
  assert.equal((await recordsOf(id))['zulrah|day'], 15);
});

test('a stored backlog is reported, then put right once, and does not come back', async () => {
  const id = await character('Stored');
  const { db, schema: s } = L;
  await H.recordDailyStats({ accountId: id, previous: snap(1_000_000, 100), snapshot: snap(1_050_000, 110), now: at('2026-12-18T12:00:00Z') });
  // As it used to be written: no idea when the last reading was.
  await H.recordDailyStats({ accountId: id, previous: snap(1_050_000, 110), snapshot: snap(9_050_000, 910), now: at('2026-12-28T12:00:00Z') });
  await db.update(s.memberDailyStats).set({ updatedAt: '2026-12-18T12:00:00.000Z' }).where(eq(s.memberDailyStats.day, '2026-12-18'));
  await db.update(s.memberDailyStats).set({ updatedAt: '2026-12-28T12:00:00.000Z' }).where(eq(s.memberDailyStats.day, '2026-12-28'));
  assert.equal((await recordsOf(id))['zulrah|day'], 800);

  const mine = async (apply: boolean) => (await R.repairCatchUps({ apply, afterId: id - 1, limit: 1 })).repaired;
  const before = await daysOf(id);
  const said = await mine(false);
  assert.equal(said[0].days.length, 1);
  assert.deepEqual(await daysOf(id), before);

  assert.deepEqual(await mine(true), said);
  const days = await daysOf(id);
  assert.equal(days.length, 11);
  assert.equal(days.reduce((n, d) => n + d.xpGained, 0), 8_050_000);
  assert.equal(days[10].overallXp, 9_050_000);
  assert.deepEqual(JSON.parse(days[10].deltas!).bosses, { zulrah: 40 });
  const rec = await recordsOf(id);
  assert.equal(rec['zulrah|day'], 10);
  assert.equal(rec['zulrah|week'], 10);
  assert.equal(rec['zulrah|month'], 810);
  assert.deepEqual(await mine(true), []);

  await H.recordDailyStats({ accountId: id, previous: snap(9_050_000, 910), snapshot: snap(9_060_000, 915), previousAt: '2026-12-28T12:00:00Z', now: at('2026-12-28T15:00:00Z') });
  assert.equal((await recordsOf(id))['zulrah|week'], 10);
});
