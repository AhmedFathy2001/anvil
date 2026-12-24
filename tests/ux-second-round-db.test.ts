// Ended events and finished competitions against a real database: results are credited to the LOGIN of
// the person who played (not to whoever's login shares their person id), prizes set as shares of the
// pool turn into payouts at the end, and "Run it again" makes one copy that does not repeat.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/ux-second-round-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('ux-second-round');
const DAY = 86_400_000;
const day = (d: number) => new Date(Date.now() + d * DAY).toISOString();

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let clanId: number;
const made = {} as { event: number; team: number; login: number; person: number; strangers: number[]; noLoginSeat: number };

before(async () => {
  await resetDatabase(DB);
  ({ db, schema: s, pool } = await loadDb());
  clanId = (await db.insert(s.clans).values({ slug: 'alpha', name: 'Alpha', status: 'active' }).returning())[0].id;
  // Logins with nobody behind them, so a person's id and their login's id drift apart as they do live.
  made.strangers = (await db.insert(s.users).values([1, 2, 3, 4, 5].map((n) => ({ displayName: `Stranger ${n}`, discordId: `x-${n}` }))).returning()).map((u) => u.id);
  const [event] = await db.insert(s.events).values({ clanId, name: 'Board', boardSize: 3, startDate: day(-5), endDate: day(-1), tilesRevealed: 1 }).returning();
  made.event = event.id;
  made.team = (await db.insert(s.teams).values({ eventId: event.id, name: 'Reds', color: '#fff' }).returning())[0].id;
  const [tile] = await db.insert(s.tiles).values({ eventId: event.id, position: 0, label: 'Tile', points: 10 } as typeof s.tiles.$inferInsert).returning();
  const seat = async (rsn: string, login: boolean) => {
    const person = (await db.insert(s.players).values({ displayName: rsn }).returning())[0].id;
    const logins = login ? await db.insert(s.users).values([{ displayName: rsn, discordId: `d1-${rsn}`, playerId: person }, { displayName: rsn, discordId: `d2-${rsn}`, playerId: person }]).returning() : [];
    const [acct] = await db.insert(s.accounts).values({ playerId: person, rsn, rsnNormalized: rsn.toLowerCase(), accountHash: `h-${rsn}`, claimedAt: day(-9) }).returning();
    const [m] = await db.insert(s.clanMemberships).values({ clanId, accountId: acct.id, kind: 'member', source: 'roster' }).returning();
    const [p] = await db.insert(s.eventParticipants).values({ eventId: event.id, clanMemberId: m.id, accountId: acct.id, name: rsn, teamId: made.team }).returning();
    return { person, login: logins.map((u) => u.id).sort((a, b) => a - b)[0], seat: m.id, participant: p.id };
  };
  const a = await seat('Played', true);
  const b = await seat('Nologin', false);
  made.login = a.login;
  made.person = a.person;
  made.noLoginSeat = b.seat;
  await db.insert(s.completions).values({ tileId: tile.id, teamId: made.team, creditPlayerId: a.participant } as typeof s.completions.$inferInsert);
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('results are kept on the login of whoever played, not on a stranger with the same number', async () => {
  assert.notEqual(made.login, made.person);
  assert.ok(made.strangers.includes(made.person), 'the person id is also some stranger login id');
  const { writePlayerEventFacts } = await import('../src/lib/playerEventFacts.ts');
  assert.equal(await writePlayerEventFacts(made.event), 2);
  const rows = await db.select().from(s.playerEventFacts).where(eq(s.playerEventFacts.eventId, made.event));
  assert.equal(rows.find((r) => r.rsn === 'Played')?.userId, made.login);
  assert.equal(rows.find((r) => r.rsn === 'Nologin')?.userId, null);
  // Writing them again replaces rather than doubles.
  assert.equal(await writePlayerEventFacts(made.event), 2);
  assert.equal((await db.select().from(s.playerEventFacts)).length, 2);
});

test('migration 0397 moves results already on a stranger to the right login', async () => {
  await db.update(s.playerEventFacts).set({ userId: made.person }).where(eq(s.playerEventFacts.rsn, 'Played'));
  await db.update(s.playerEventFacts).set({ userId: made.strangers[0] }).where(eq(s.playerEventFacts.clanMemberId, made.noLoginSeat));
  await db.execute(sql.raw(readFileSync(new URL('../drizzle/0397_event_result_logins.sql', import.meta.url), 'utf8')));
  const rows = await db.select().from(s.playerEventFacts);
  assert.equal(rows.find((r) => r.rsn === 'Played')?.userId, made.login);
  assert.equal(rows.find((r) => r.rsn === 'Nologin')?.userId, null);
});

test('prizes set as shares of the pool become payouts when the event ends, once', async () => {
  const { autoGeneratePayoutsOnEnd, savePlacementSplit } = await import('../src/lib/payouts.ts');
  assert.equal(await autoGeneratePayoutsOnEnd(made.event), 0, 'no prizes, nothing made');
  await db.update(s.events).set({ addedPrizePool: 10_000_000 }).where(eq(s.events.id, made.event));
  await savePlacementSplit(made.event, [100]);
  assert.ok((await autoGeneratePayoutsOnEnd(made.event)) > 0);
  const rows = await db.select().from(s.payouts).where(eq(s.payouts.eventId, made.event));
  assert.ok(rows.reduce((n, r) => n + r.amount, 0) > 9_000_000);
  assert.equal(await autoGeneratePayoutsOnEnd(made.event), 0, 'never twice');
});

test('run it again copies a finished competition, later and without repeating', async () => {
  const { runWeeklyAgain, getWeeklyRepeat, setWeeklyRepeat } = await import('../src/lib/weeklyRepeat.ts');
  const [old] = await db.insert(s.weeklyCompetitions).values({ clanId, type: 'boss', metric: 'zulrah', title: 'Snake week', startDate: day(-10), endDate: day(-3), status: 'completed', includeGuests: 0 }).returning();
  await setWeeklyRepeat(clanId, old.id, { rotation: null });
  const now = Date.now();
  const next = await runWeeklyAgain(old, { userId: null, now });
  assert.equal(next.title, 'Snake week');
  assert.equal(next.metric, 'zulrah');
  assert.equal(next.status, 'upcoming');
  assert.equal(next.includeGuests, 0);
  assert.ok(Date.parse(next.startDate) >= now + DAY / 2 && Date.parse(next.startDate) <= now + 1.5 * DAY);
  assert.equal(Date.parse(next.endDate) - Date.parse(next.startDate), Date.parse(old.endDate) - Date.parse(old.startDate));
  assert.equal(await getWeeklyRepeat(clanId, next.id), null);
});

test('inviting a clan to co-host tells its owner and admins, naming the event and the host', async () => {
  const { inviteCoHost } = await import('../src/lib/coHost.ts');
  const [guest] = await db.insert(s.clans).values({ slug: 'bravo', name: 'Bravo', status: 'active' }).returning();
  const [owner, mod] = await db.insert(s.users).values([{ displayName: 'Boss', discordId: 'b-1' }, { displayName: 'Mod', discordId: 'b-2' }]).returning();
  await db.insert(s.clanStaff).values([{ clanId: guest.id, userId: owner.id, role: 'owner' }, { clanId: guest.id, userId: mod.id, role: 'moderator' }]);
  await inviteCoHost(made.event, guest.id, null);
  const told = await db.select().from(s.userNotices);
  assert.deepEqual(told.map((n) => [n.userId, n.title]), [[owner.id, 'Alpha invited you to co-host Board']]);
  await inviteCoHost(made.event, guest.id, null);
  assert.equal((await db.select().from(s.userNotices)).length, 1, 'asking again does not tell them twice');
});

test('a competition that was played keeps its standings even when its dates are moved back', async () => {
  const { competitionHasProgress } = await import('../src/lib/weeklyProgress.ts');
  const [comp] = await db.insert(s.weeklyCompetitions).values({ clanId, type: 'skill', metric: 'mining', title: 'Moved', startDate: day(3), endDate: day(9), status: 'upcoming' }).returning();
  const [p] = await db.insert(s.weeklyParticipants).values({ competitionId: comp.id, rsn: 'Miner', rsnNormalized: 'miner', baselineValue: 100, currentValue: 100 }).returning();
  assert.equal(await competitionHasProgress(comp), false, 'starting stats alone are not progress');
  await db.update(s.weeklyParticipants).set({ currentValue: 250 }).where(eq(s.weeklyParticipants.id, p.id));
  assert.equal(await competitionHasProgress(comp), true);
});
