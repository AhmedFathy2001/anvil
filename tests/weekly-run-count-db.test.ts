// A wave-counted boss of the week against a real database (lib/weeklyRunCredit, lib/weeklyRunCheck):
// a run report adds its waves once, and at the end the waves can't outrun the game's own counter.
//
// Run: TESTS_OK=1 npx tsx --test tests/weekly-run-count-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('weekly-run-count');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let C: typeof import('../src/lib/weeklyRunCredit.ts');
let K: typeof import('../src/lib/weeklyRunCheck.ts');
let P: typeof import('../src/lib/pluginFacts/parse.ts');
let coloKey: string;
let clanId: number;
const acct: Record<string, number> = {};
const seats: Record<string, number> = {};
const HOUR = 3_600_000;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  C = await import('../src/lib/weeklyRunCredit.ts');
  K = await import('../src/lib/weeklyRunCheck.ts');
  P = await import('../src/lib/pluginFacts/parse.ts');
  coloKey = (await import('../src/lib/runKinds.ts')).RUN_KINDS.find((k) => k.id === 'colo')!.key;
  const [clan] = await db.insert(s.hosts).values({ slug: 'waves', name: 'Wave Clan' }).returning();
  clanId = clan.id;
  for (const rsn of ['Honest', 'Fibber', 'Offline']) {
    const [p] = await db.insert(s.players).values({ displayName: rsn }).returning();
    const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase() }).returning();
    const [m] = await db.insert(s.clanMemberships).values({ clanId, accountId: a.id, kind: 'member' }).returning();
    acct[rsn] = a.id;
    seats[rsn] = m.id;
  }
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

const run = (dl: number, id: string) => P.parseFacts([{ k: 'raid', key: coloKey, dl, id }]) as never[];
const counter = (rsn: string, value: number) =>
  db.insert(s.memberProgress).values({ accountId: acct[rsn], key: 'colosseumWaves', value }).onConflictDoUpdate({ target: [s.memberProgress.accountId, s.memberProgress.key], set: { value } });
const row = async (compId: number, rsn: string) =>
  (await db.select().from(s.weeklyParticipants).where(and(eq(s.weeklyParticipants.competitionId, compId), eq(s.weeklyParticipants.rsn, rsn))))[0];

test('runs add their waves once, and the end check cuts only waves the counter never saw', async () => {
  const [comp] = await db
    .insert(s.weeklyCompetitions)
    .values({
      clanId,
      type: 'boss',
      metric: 'solHeredit',
      title: 'Colosseum waves',
      runCount: JSON.stringify({ by: 'waves', upTo: 8 }),
      startDate: new Date(Date.now() - 24 * HOUR).toISOString(),
      endDate: new Date(Date.now() + 24 * HOUR).toISOString(),
      status: 'active',
      includeGuests: 0,
    })
    .returning();
  for (const rsn of ['Honest', 'Fibber', 'Offline']) {
    await db.insert(s.weeklyParticipants).values({ competitionId: comp.id, clanMemberId: seats[rsn], rsn, rsnNormalized: rsn.toLowerCase() });
  }

  // Honest: the counter push lags the run report (100 before the run), then catches up.
  await counter('Honest', 100);
  const got = await C.creditWeeklyRuns({ userId: 1, accountId: acct.Honest }, run(11, 'honest-run-1'), null);
  assert.deepEqual(got.notes, ['Colosseum waves: +8 waves']);
  // The same run sent again adds nothing.
  await C.creditWeeklyRuns({ userId: 1, accountId: acct.Honest }, run(11, 'honest-run-1'), null);
  let h = await row(comp.id, 'Honest');
  assert.deepEqual([h.baselineValue, h.currentValue], [0, 8]);
  assert.deepEqual(h.runCheck, { raw: 11, start: 89 });
  await counter('Honest', 111);

  // Fibber: three wave-12 runs reported, but the counter only moved for the first one.
  await counter('Fibber', 1000);
  await C.creditWeeklyRuns({ userId: 2, accountId: acct.Fibber }, run(12, 'fibber-run-1'), null);
  await C.creditWeeklyRuns({ userId: 2, accountId: acct.Fibber }, [...run(12, 'fibber-run-2'), ...run(12, 'fibber-run-3')], null);
  const f0 = await row(comp.id, 'Fibber');
  assert.equal(f0.currentValue, 24);
  assert.deepEqual(f0.runCheck, { raw: 36, start: 988 });

  // Offline: no counter ever sent, so nothing to check against.
  await C.creditWeeklyRuns({ userId: 3, accountId: acct.Offline }, run(5, 'offline-run'), null);
  assert.deepEqual((await row(comp.id, 'Offline')).runCheck, { raw: 5 });

  // The end: the results wait for the counters, then check.
  const ended = { ...comp, endDate: new Date(Date.now() - 60_000).toISOString() };
  assert.equal(K.runCheckWaiting(ended, Date.now()), true);
  assert.equal(K.runCheckWaiting(ended, Date.now() + K.RUN_CHECK_WAIT_MS), false);
  assert.equal(await K.checkRunCounters(comp), 1);
  h = await row(comp.id, 'Honest');
  assert.deepEqual([h.currentValue, h.flagged], [8, 0]);
  const f = await row(comp.id, 'Fibber');
  assert.deepEqual([f.currentValue, f.flagged], [8, 1]);
  assert.match(f.flagReason ?? '', /reported 36 waves cleared, but the game's own counter only rose 12/);
  assert.equal((await row(comp.id, 'Offline')).currentValue, 5);
});

test('a kills competition and a run on another boss are left alone', async () => {
  const [kills] = await db
    .insert(s.weeklyCompetitions)
    .values({
      clanId,
      type: 'boss',
      metric: 'solHeredit',
      title: 'Colosseum kills',
      startDate: new Date(Date.now() - HOUR).toISOString(),
      endDate: new Date(Date.now() + HOUR).toISOString(),
      status: 'active',
      includeGuests: 0,
    })
    .returning();
  await db.insert(s.weeklyParticipants).values({ competitionId: kills.id, clanMemberId: seats.Honest, rsn: 'Honest', rsnNormalized: 'honest', baselineValue: 40, currentValue: 41 });
  const got = await C.creditWeeklyRuns({ userId: 1, accountId: acct.Honest }, run(12, 'honest-run-9'), null);
  assert.equal(got.notes.some((n) => n.startsWith('Colosseum kills')), false);
  assert.equal((await row(kills.id, 'Honest')).currentValue, 41);
});

test('the bonus goes on the score, and the end check still compares plain waves', async () => {
  const [comp] = await db
    .insert(s.weeklyCompetitions)
    .values({ clanId, type: 'boss', metric: 'solHeredit', title: 'Bonus week', runCount: JSON.stringify({ by: 'waves', bonus: { every: 4, add: 2 } }), startDate: new Date(Date.now() - 24 * HOUR).toISOString(), endDate: new Date(Date.now() + 24 * HOUR).toISOString(), status: 'active', includeGuests: 0 })
    .returning();
  await db.insert(s.weeklyParticipants).values({ competitionId: comp.id, clanMemberId: seats.Honest, rsn: 'Honest', rsnNormalized: 'honest' });
  await counter('Honest', 500);
  await C.creditWeeklyRuns({ userId: 1, accountId: acct.Honest }, run(12, 'bonus-1'), null);
  const p = await row(comp.id, 'Honest');
  assert.equal(p.currentValue, 18);
  assert.equal(p.runCheck?.raw, 12);
});
