// Starting a weekly competition (lib/weeklyStart), end to end: starting stats first, then the start.
//
// Forge owns the hiscores, as in production, and is played by answering hiscores_fetches rows, so the
// test stays off the network (as tests/starting-stats-capture.test.ts does). Asserted: a competition
// made after its own start time is held, not started, while its players are read; it starts the
// minute they are in, from that moment; a starting line is raised to the plugin's number at the start;
// and a hold gives up after its cap rather than waiting on somebody forever.
//
// Run: npx tsx --test --test-concurrency=1 tests/weekly-start-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('weekly-start');
process.env.STATS_SWEEP_OWNER = 'forge';

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let lib: typeof import('../src/lib/weeklyStart.ts');
let clanId: number;

const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60_000;

function body(attackXp: number) {
  return JSON.stringify({
    skills: [
      { id: 0, name: 'Overall', rank: 5, level: 100, xp: attackXp },
      { id: 1, name: 'Attack', rank: 5, level: 20, xp: attackXp },
    ],
    activities: [],
  });
}

/** Play Forge: answer whatever is pending for this name, once it shows up. */
async function forgeAnswers(rsnKey: string, outcome: 'ok' | 'unranked', raw: string | null) {
  for (let i = 0; i < 60; i++) {
    const r = await pool.query(
      `UPDATE hiscores_fetches SET fetched_at = now(), claimed_at = now(), outcome = $2, body = $3
       WHERE rsn_key = $1 AND mode = 'main' AND fetched_at IS NULL RETURNING id`,
      [rsnKey, outcome, raw],
    );
    if (r.rowCount) return;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error(`nothing was queued for ${rsnKey}`);
}

async function comp(title: string, startMs: number, extra: Record<string, unknown> = {}) {
  const [c] = await db
    .insert(s.weeklyCompetitions)
    .values({ clanId, type: 'skill', metric: 'attack', title, status: 'upcoming', startDate: iso(startMs), endDate: iso(startMs + 7 * 24 * 60 * MIN), ...extra })
    .returning();
  return c;
}

async function entrant(compId: number, name: string, opts: { live?: number; liveAt?: number; baseline?: number; lastRead?: number } = {}) {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const key = name.toLowerCase();
  const [a] = await db
    .insert(s.accounts)
    .values({
      playerId: p.id,
      rsn: name,
      rsnNormalized: key,
      liveStats: opts.live != null ? JSON.stringify({ attack: opts.live }) : null,
      liveStatKeyTimes: opts.live != null ? JSON.stringify({ attack: iso(opts.liveAt ?? Date.now()) }) : null,
    })
    .returning();
  if (opts.lastRead != null) {
    await db.insert(s.accountStatSnapshots).values({ accountId: a.id, snapshot: JSON.stringify({ skills: { attack: { rank: 1, level: 80, xp: opts.lastRead } }, bosses: {} }) });
  }
  const [m] = await db.insert(s.clanMemberships).values({ clanId, accountId: a.id, kind: 'member' }).returning();
  const [wp] = await db
    .insert(s.weeklyParticipants)
    .values({ competitionId: compId, clanMemberId: m.id, rsn: name, rsnNormalized: key, baselineValue: opts.baseline ?? null, currentValue: opts.baseline ?? null })
    .returning();
  return { id: wp.id, key };
}

const compRow = async (id: number) => (await db.select().from(s.weeklyCompetitions).where(eq(s.weeklyCompetitions.id, id)))[0];
const row = async (id: number) => (await db.select().from(s.weeklyParticipants).where(eq(s.weeklyParticipants.id, id)))[0];

async function until(check: () => Promise<boolean>, what: string) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((res) => setTimeout(res, 100));
  }
  throw new Error(`timed out waiting for ${what}`);
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  lib = await import('../src/lib/weeklyStart.ts');
  const [clan] = await db.insert(s.clans).values({ slug: 'wstart', name: 'Weekly Start' }).returning();
  clanId = clan.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('made after its own start: held while everyone is read, then started from that moment', async () => {
  const c = await comp('Late SOTW', Date.now() - 5 * MIN);
  const p = await entrant(c.id, 'Heldplayer', { live: 1300, liveAt: Date.now() - 20 * MIN });

  const t1 = await lib.startDueWeeklies();
  assert.equal(t1.held, 1);
  const held = await compRow(c.id);
  assert.equal(held.status, 'upcoming', 'not started without its starting lines');
  assert.ok(held.startHeldFrom, 'the hold is recorded');
  assert.ok(Date.parse(held.startDate) > Date.now(), 'the start is pushed ahead, so nothing reads it as started');

  await forgeAnswers(p.key, 'ok', body(1200));
  await until(async () => (await row(p.id)).baselineValue != null, 'the starting line');
  assert.equal((await row(p.id)).baselineValue, 1300, 'hiscores or plugin, whichever is higher');

  const before = Date.now();
  const t2 = await lib.startDueWeeklies();
  assert.equal(t2.started, 1);
  const started = await compRow(c.id);
  assert.equal(started.status, 'active');
  assert.equal(started.startHeldFrom, null);
  assert.ok(Date.parse(started.startDate) >= before - 1000, 'gains count from the real start');
});

test('at the start, a line is raised to the plugin number as it stood then', async () => {
  const startMs = Date.now() - 10_000;
  const c = await comp('Raise SOTW', startMs);
  // Logged in all evening: the read (the line) is the last logout, the plugin has the session since.
  const p = await entrant(c.id, 'Chopper', { baseline: 199_136, live: 229_001, liveAt: startMs - 4 * MIN });
  const t = await lib.startDueWeeklies();
  assert.equal(t.started, 1);
  const r = await row(p.id);
  assert.equal(r.baselineValue, 229_001);
  assert.equal(r.currentValue, 229_001, 'no gain before anything is played');
  assert.equal((await compRow(c.id)).startDate, iso(startMs), 'not held: it starts at its own time');
});

test('a plugin number from after the start is not taken as the start', async () => {
  const startMs = Date.now() - 10_000;
  const c = await comp('After SOTW', startMs);
  const p = await entrant(c.id, 'Afterplay', { baseline: 1000, live: 1500, liveAt: Date.now() });
  await lib.startDueWeeklies();
  assert.equal((await row(p.id)).baselineValue, 1000);
});

test('a hold gives up after its cap: started without the straggler', async () => {
  const c = await comp('Capped SOTW', Date.now() + MIN, { startHeldFrom: iso(Date.now() - 6 * MIN) });
  const p = await entrant(c.id, 'Neverread');
  const t = await lib.startDueWeeklies();
  assert.equal(t.started, 1);
  assert.equal((await compRow(c.id)).status, 'active');
  assert.equal((await row(p.id)).baselineValue, null, 'taken after the start, as before');
  // Let the background read it asked for finish.
  await forgeAnswers(p.key, 'unranked', null);
  await until(async () => (await row(p.id)).lastUpdated != null, 'the miss to be recorded');
});

test('no read but a plugin: starts from the plugin only when we hold a reading of our own to floor it', async () => {
  const c = await comp('Plugin SOTW', Date.now() + MIN, { startHeldFrom: iso(Date.now() - 6 * MIN) });
  const floored = await entrant(c.id, 'Lowpush', { live: 900, liveAt: Date.now() - 10 * MIN, lastRead: 1500 });
  const unknown = await entrant(c.id, 'Neverseen', { live: 900, liveAt: Date.now() - 10 * MIN });
  await lib.startDueWeeklies();
  assert.equal((await row(floored.id)).baselineValue, 1500, 'a push below our own reading is held up to it');
  assert.equal((await row(unknown.id)).baselineValue, null, 'never on the client\u2019s word alone');
  await forgeAnswers(floored.key, 'unranked', null).catch(() => {});
  await forgeAnswers(unknown.key, 'unranked', null).catch(() => {});
  await until(async () => (await row(unknown.id)).lastUpdated != null, 'the miss to be recorded');
});
