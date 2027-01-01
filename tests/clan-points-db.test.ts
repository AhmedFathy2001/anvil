// Automatic clan points against a real database: stat-only players, co-host clans, and SOTW/BOTW places.
//
// Run: npx tsx --test tests/clan-points-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('clan-points');
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const clan: Record<string, number> = {};
const acc: Record<string, number> = {};
const seat: Record<string, number> = {};

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  for (const slug of ['host', 'rival']) clan[slug] = (await db.insert(s.hosts).values({ slug, name: slug, status: 'active' }).returning())[0].id;
  // Who, which person, and their seats.
  const people: [string, string, [string, 'member' | 'guest'][]][] = [
    ['Xp', 'a', [['host', 'member']]],
    ['Tiny', 'b', [['host', 'member']]],
    ['Riva', 'c', [['rival', 'member'], ['host', 'guest']]],
    ['RivaAlt', 'c', []],
    ['Fill', 'd', [['rival', 'member']]],
  ];
  const player: Record<string, number> = {};
  for (const [rsn, who, seats] of people) {
    player[who] ??= (await db.insert(s.players).values({ displayName: who }).returning())[0].id;
    acc[rsn] = (await db.insert(s.accounts).values({ playerId: player[who], rsn, rsnNormalized: rsn.toLowerCase() }).returning())[0].id;
    for (const [c, kind] of seats) seat[`${rsn}@${c}`] = (await db.insert(s.clanMemberships).values({ clanId: clan[c], accountId: acc[rsn], kind }).returning())[0].id;
  }
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

const sweep = async (c: string, auto: Record<string, number>, min = { xp: 10_000, kills: 3 }) => {
  const P = await import('../src/lib/clanPointsDb.ts');
  const { cleanPointsConfig } = await import('../src/lib/clanPoints.ts');
  await P.sweepAutoPoints(clan[c], cleanPointsConfig({ on: true, min, auto: { event: 0, top3: 0, tile: 0, tileCap: 20, week: 0, weekly: 0, ...auto } }));
};
const got = async (c: string, ref: string) =>
  (await db.select().from(s.clanPoints).where(and(eq(s.clanPoints.clanId, clan[c]), eq(s.clanPoints.ref, ref)))).map((r) => `${Object.keys(seat).find((k) => seat[k] === r.seatId)} ${r.source} ${r.points}`).sort();

test('events: XP-only players count, and each clan’s players are paid in their own clan, once', async () => {
  const [ev] = await db.insert(s.events).values({ clanId: clan.host, name: 'Both', boardSize: 1, startDate: ago(72), endDate: ago(2) }).returning();
  const [A, B] = await db.insert(s.teams).values([{ eventId: ev.id, name: 'A', color: '#c00', clanId: clan.host }, { eventId: ev.id, name: 'B', color: '#00c', clanId: clan.rival }]).returning();
  const [altSeat] = await db.insert(s.clanMemberships).values({ clanId: clan.host, accountId: acc.RivaAlt, kind: 'event', eventId: ev.id }).returning();
  const fact = (rsn: string, clanMemberId: number, teamId: number, over = {}) => ({ eventId: ev.id, personKey: rsn, clanMemberId, rsn, teamId, teamRank: teamId === B.id ? 1 : 2, teamsTotal: 2, tilesContributed: 1, computedAt: ago(1), ...over });
  await db.insert(s.playerEventFacts).values([
    fact('Xp', seat['Xp@host'], A.id, { xpGained: 400_000 }),
    fact('Tiny', seat['Tiny@host'], A.id, { xpGained: 40 }),
    // Signed up with an alt the host seated for this event alone, for the rival team.
    fact('RivaAlt', altSeat.id, B.id, { submissions: 2 }),
    // Filled in on the host's team, and is in the rival clan only.
    fact('Fill', seat['Fill@rival'], A.id, { kcGained: 3 }),
  ]);
  const auto = { event: 10, top3: 25, tile: 2 };
  await sweep('rival', auto);
  assert.deepEqual(await got('rival', `e${ev.id}`), [], 'not before they said yes');
  await db.insert(s.eventCohosts).values({ eventId: ev.id, clanId: clan.rival, status: 'accepted' });
  for (let i = 0; i < 2; i++) for (const c of ['host', 'rival']) await sweep(c, auto);
  assert.deepEqual(await got('host', `e${ev.id}`), ['Xp@host event 10', 'Xp@host tile 2']);
  assert.deepEqual(await got('rival', `e${ev.id}`), ['Fill@rival event 10', 'Fill@rival tile 2', 'Riva@rival event 10', 'Riva@rival tile 2', 'Riva@rival top3 25']);
});

test('SOTW: the smallest gain, staff corrections and opting out hold, a partner clan is paid, and it waits for the results', async () => {
  const [comp] = await db.insert(s.weeklyCompetitions).values({ clanId: clan.host, type: 'skill', metric: 'agility', title: 'SOTW', status: 'completed', mode: 'clans', startDate: ago(48), endDate: ago(1) }).returning();
  await db.insert(s.weeklyCompetitionClans).values({ competitionId: comp.id, clanId: clan.rival, status: 'accepted' });
  const row = (rsn: string, clanMemberId: number, gain: number, over = {}) => ({ competitionId: comp.id, clanMemberId, rsn, rsnNormalized: rsn.toLowerCase(), baselineValue: 100, currentValue: 100 + gain, ...over });
  await db.insert(s.weeklyParticipants).values([
    row('Xp', seat['Xp@host'], 50_000),
    row('Tiny', seat['Tiny@host'], 1),
    row('Riva', seat['Riva@rival'], 20_000, { clanId: clan.rival }),
    row('Fill', seat['Fill@rival'], 90_000, { clanId: clan.rival, optedOut: true }),
  ]);
  for (const c of ['host', 'rival']) await sweep(c, { weekly: 5 });
  assert.deepEqual([await got('host', `w${comp.id}`), await got('rival', `w${comp.id}`)], [[], []], 'the last readings are still coming');
  await db.update(s.weeklyCompetitions).set({ resultsPostedAt: ago(0) }).where(eq(s.weeklyCompetitions.id, comp.id));
  await db.update(s.weeklyParticipants).set({ gainAdjust: -45_000 }).where(and(eq(s.weeklyParticipants.competitionId, comp.id), eq(s.weeklyParticipants.rsn, 'Xp')));
  for (const c of ['host', 'rival']) await sweep(c, { weekly: 5 });
  assert.deepEqual([await got('host', `w${comp.id}`), await got('rival', `w${comp.id}`)], [[], ['Riva@rival weekly 5']], 'corrected to under the smallest gain');
  await sweep('host', { weekly: 5 }, { xp: 5_000, kills: 1 });
  assert.deepEqual(await got('host', `w${comp.id}`), ['Xp@host weekly 5']);
});
