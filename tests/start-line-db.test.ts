// The start line at the start (lib/startLine), end to end against a real database, with Forge owning
// the hiscores (production, and it keeps the test off the network: Forge is played by writing to
// hiscores_fetches what it writes). Asserted: pre-start reads are queued in the competition lane before
// the start; the freeze builds the line from the pre-start read and the overlay AS AT the start; a push
// after the start is not absorbed; a read after the start is not used, and with no pre-start read the
// player is left to the sweep; late joiners and events already running are untouched.
//
// Run: npx tsx --test --test-concurrency=1 tests/start-line-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('start-line');
process.env.STATS_SWEEP_OWNER = 'forge';

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let lib: typeof import('../src/lib/startLine.ts');
let push: typeof import('../src/lib/accountPush.ts');

let clanId: number;
const iso = (ms: number) => new Date(ms).toISOString();

function body(attackXp: number, zulrah = 40) {
  return JSON.stringify({
    skills: [
      { id: 0, name: 'Overall', rank: 5, level: 100, xp: attackXp },
      { id: 1, name: 'Attack', rank: 5, level: 20, xp: attackXp },
    ],
    activities: [{ id: 0, name: 'Zulrah', rank: 9, score: zulrah }],
  });
}

async function makeEvent(name: string, startMs: number) {
  const [e] = await db
    .insert(s.events)
    .values({ clanId, name, boardSize: 5, startDate: iso(startMs), endDate: iso(startMs + 7 * 86_400_000) })
    .returning();
  const [t] = await db.insert(s.teams).values({ eventId: e.id, name: 'A', color: '#fff' }).returning();
  return { eventId: e.id, teamId: t.id, startMs };
}

let n = 0;
async function member(
  name: string,
  opts: { eventId: number; teamId: number | null; pickedAt: string; live?: Record<string, number>; liveTimes?: Record<string, string> },
) {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const key = name.toLowerCase();
  const [a] = await db
    .insert(s.accounts)
    .values({
      playerId: p.id,
      rsn: name,
      rsnNormalized: key,
      liveStats: opts.live ? JSON.stringify(opts.live) : null,
      liveStatKeyTimes: opts.liveTimes ? JSON.stringify(opts.liveTimes) : null,
    })
    .returning();
  const [m] = await db.insert(s.clanMemberships).values({ clanId, accountId: a.id, kind: 'member' }).returning();
  const [row] = await db
    .insert(s.eventParticipants)
    .values({ eventId: opts.eventId, clanMemberId: m.id, accountId: a.id, name, teamId: opts.teamId, playerToken: `sl-${++n}`, pickedAt: opts.pickedAt })
    .returning();
  return { participantId: row.id, accountId: a.id, key };
}

/** Forge answered a read for this name at `atMs`. */
async function forgeRead(rsn: string, atMs: number, raw: string) {
  await db.insert(s.hiscoresFetches).values({
    rsn,
    rsnKey: rsn.toLowerCase(),
    mode: 'main',
    priority: 0,
    requestedAt: new Date(atMs - 1000),
    claimedAt: new Date(atMs - 500),
    fetchedAt: new Date(atMs),
    consumedAt: new Date(atMs + 1000),
    outcome: 'ok',
    body: raw,
  });
}

async function participant(id: number) {
  const [r] = await db.select().from(s.eventParticipants).where(eq(s.eventParticipants.id, id));
  return r;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  lib = await import('../src/lib/startLine.ts');
  push = await import('../src/lib/accountPush.ts');
  const [clan] = await db.insert(s.clans).values({ slug: 'startline', name: 'Start Line' }).returning();
  clanId = clan.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('before the start: reads are queued in the competition lane, spread, and only for who lacks one', async () => {
  const startMs = Date.now() + 4 * 60_000;
  const ev = await makeEvent('Soon', startMs);
  const picked = iso(Date.now() - 86_400_000);
  const a = await member('Soonone', { ...ev, pickedAt: picked });
  const b = await member('Soontwo', { ...ev, pickedAt: picked });
  const pool1 = await member('Soonpool', { ...ev, teamId: null, pickedAt: picked });
  // b already has a read from inside the window: reused, not asked again.
  await forgeRead('Soontwo', Date.now() - 60_000, body(1000));

  const tally = await lib.takePreStartReads(Date.now(), 'forge');
  assert.equal(tally.due, 1);
  assert.equal(tally.asked, 1);
  const queued = await db.select().from(s.hiscoresFetches).where(eq(s.hiscoresFetches.rsnKey, a.key));
  assert.equal(queued.length, 1);
  assert.equal(queued[0].priority, 0, 'the competition lane');
  assert.equal(queued[0].fetchedAt, null);
  assert.equal((await db.select().from(s.hiscoresFetches).where(eq(s.hiscoresFetches.rsnKey, pool1.key))).length, 0, 'not for the pool');

  // Asked again next minute: already waiting, so nothing new.
  const again = await lib.takePreStartReads(Date.now(), 'forge');
  assert.equal(again.asked, 0);
  void b;
});

test('the freeze: pre-start read + overlay as at the start; a read after the start is not used', async () => {
  const startMs = Date.now() - 20_000;
  const ev = await makeEvent('Started', startMs);
  const picked = iso(startMs - 86_400_000);
  // attack session running at the start (hiscores 1000, plugin 2500 a minute before the start).
  const p = await member('Frozen', { ...ev, pickedAt: picked, live: { attack: 2500 }, liveTimes: { attack: iso(startMs - 60_000) } });
  await forgeRead('Frozen', startMs - 3 * 60_000, body(1000, 40));
  // A read Forge took AFTER the start (it logged out): carries post-start play, never used.
  await forgeRead('Frozen', startMs + 10_000, body(2800, 41));

  const tally = await lib.freezeStartLines(Date.now());
  assert.ok(tally.lines >= 1);
  const row = await participant(p.participantId);
  const line = JSON.parse(row.statsSnapshot!);
  assert.equal(line.skills.attack.xp, 2500, 'the session running at the start is in the line');
  assert.equal(line.bosses.zulrah.score, 40, 'from the pre-start read, not the one after the start');
  assert.equal(Date.parse(row.snapshotAt!), startMs, 'stamped at the start');
  assert.ok(Date.parse(row.lastStatsFetch!) < startMs, 'current stats warmed from the pre-start read');

  // Run again (the next minute, the sweep): nothing is retaken.
  const before = row.statsSnapshot;
  await lib.freezeStartLines(Date.now());
  assert.equal((await participant(p.participantId)).statsSnapshot, before);
});

test('a push after the start is not absorbed: the line is frozen before the push is applied', async () => {
  const startMs = Date.now() - 10_000;
  const ev = await makeEvent('Pushed', startMs);
  const p = await member('Pusher', { ...ev, pickedAt: iso(startMs - 86_400_000), live: { attack: 2000 }, liveTimes: { attack: iso(startMs - 30_000) } });
  await forgeRead('Pusher', startMs - 2 * 60_000, body(1000));

  // The first push after the start, before any freeze tick: attack 2000 -> 2600.
  await push.applyAccountPush(p.accountId, { attack: 2600 }, new Date().toISOString());
  const row = await participant(p.participantId);
  assert.ok(row.statsSnapshot, 'frozen on the push');
  assert.equal(JSON.parse(row.statsSnapshot!).skills.attack.xp, 2000, 'the 600 pushed after the start is not in the line');
  const [acct] = await db.select().from(s.accounts).where(eq(s.accounts.id, p.accountId));
  assert.equal(JSON.parse(acct.liveStats!).attack, 2600, 'and the push itself still lands');
});

test('no pre-start read and no plugin: left to the sweep (no line written), as before', async () => {
  const startMs = Date.now() - 15_000;
  const ev = await makeEvent('NoRead', startMs);
  const p = await member('Noread', { ...ev, pickedAt: iso(startMs - 86_400_000) });
  await forgeRead('Noread', startMs + 5_000, body(1500)); // only a read after the start
  const tally = await lib.freezeStartLines(Date.now());
  assert.ok(tally.fallback >= 1);
  const row = await participant(p.participantId);
  assert.equal(row.statsSnapshot, null);
  assert.equal(row.snapshotAt, null);
});

test('no pre-start read but the plugin has numbers: a partial line from the plugin at the start', async () => {
  const startMs = Date.now() - 15_000;
  const ev = await makeEvent('PluginOnly', startMs);
  const p = await member('Pluginonly', { ...ev, pickedAt: iso(startMs - 86_400_000), live: { attack: 2000 }, liveTimes: { attack: iso(startMs - 1000) } });
  // An earlier reading of ours to hold the client's numbers up to.
  await db.insert(s.accountStatSnapshots).values({ accountId: p.accountId, snapshot: JSON.stringify({ skills: { attack: { rank: 1, level: 80, xp: 1500 } }, bosses: {} }) });
  await lib.freezeStartLines(Date.now());
  const row = await participant(p.participantId);
  const line = JSON.parse(row.statsSnapshot!);
  assert.equal(line.partial, true);
  assert.equal(line.skills.attack.xp, 2000);
  assert.equal(row.snapshotAt, iso(startMs));
});

test('late joiners and events already running are untouched', async () => {
  const startMs = Date.now() - 30_000;
  const ev = await makeEvent('Late', startMs);
  const late = await member('Latecomer', { ...ev, pickedAt: iso(startMs + 10_000) });
  await forgeRead('Latecomer', startMs - 60_000, body(1000));

  const runningStart = Date.now() - 2 * 3_600_000;
  const running = await makeEvent('Running', runningStart);
  const missing = await member('Stillmissing', { ...running, pickedAt: iso(runningStart - 86_400_000) });
  await forgeRead('Stillmissing', runningStart - 60_000, body(1000));

  await lib.freezeStartLines(Date.now());
  assert.equal((await participant(late.participantId)).statsSnapshot, null, 'a late joiner keeps lib/startingStats');
  assert.equal((await participant(missing.participantId)).statsSnapshot, null, 'an event running for hours is never touched');
});
